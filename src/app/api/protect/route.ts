import { NextResponse } from "next/server";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

import { ALICE, ensureActors } from "@/lib/actors";
import {
  PassportIdTakenError,
  UPLOAD_DIR,
  createAsset,
  createEntity,
  createPassport,
  recordReceipt,
} from "@/lib/db";
import { decodePassport, encodePassport, type Region } from "@/lib/watermark/codec";
import { OPERATION_META } from "@/lib/policy";
import { toPublicView } from "@/lib/publicView";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Create a Passport and produce the protected image.
 *
 * Order matters: the passport is minted first, then its id is embedded. The
 * image carries only that id — the policy set here can be rewritten tomorrow
 * and every copy already in circulation will resolve to the new rules.
 */
export async function POST(request: Request) {
  ensureActors();

  const form = await request.formData();
  const file = form.get("image");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "No image supplied." }, { status: 400 });
  }

  const subjectLabel = String(form.get("subjectLabel") || "Protected person");
  const ownerId = String(form.get("ownerId") || ALICE.id);
  const requestedId = form.get("passportId");

  let policy: Record<string, string> = {};
  try {
    policy = JSON.parse(String(form.get("policy") || "{}"));
  } catch {
    return NextResponse.json({ error: "Policy was not valid JSON." }, { status: 400 });
  }

  let region: Region | null = null;
  const bboxRaw = form.get("bbox");
  if (bboxRaw) {
    try {
      const b = JSON.parse(String(bboxRaw));
      if (
        typeof b?.x === "number" &&
        typeof b?.y === "number" &&
        typeof b?.width === "number" &&
        typeof b?.height === "number"
      ) {
        region = b;
      }
    } catch {
      // A malformed box is not worth failing the whole protect flow over —
      // the watermark is global anyway; the region only adds redundancy.
    }
  }

  const original = Buffer.from(await file.arrayBuffer());

  let passport;
  try {
    passport = createPassport({
      ownerId,
      subjectLabel,
      policy,
      passportId:
        typeof requestedId === "string" && requestedId ? requestedId : undefined,
    });
  } catch (err) {
    if (err instanceof PassportIdTakenError) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    throw err;
  }

  let encoded;
  try {
    encoded = await encodePassport(original, passport.passport_id, { region });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not watermark image." },
      { status: 400 },
    );
  }

  // Read the locator back out of the bytes we are about to hand over. If the
  // round trip does not hold, the creator must not be told they are protected.
  const verification = await decodePassport(encoded.png, { searchShifts: false });
  if (!verification.detected || verification.passport_id !== passport.passport_id) {
    return NextResponse.json(
      {
        error:
          "The watermark did not survive verification, so this image was not marked as protected. Try a larger or more detailed image.",
        verification,
      },
      { status: 422 },
    );
  }

  const asset = createAsset({
    passport_id: passport.passport_id,
    owner_id: ownerId,
    filename: file.name || "image.png",
    width: encoded.width,
    height: encoded.height,
    protected_file: "",
    psnr: encoded.psnr,
    redundancy: encoded.redundancy,
  });

  const protectedFile = path.join(UPLOAD_DIR, `${asset.id}.png`);
  await writeFile(protectedFile, encoded.png);
  // Keep a preview-sized JPEG so the dashboard doesn't ship full PNGs around.
  await sharp(encoded.png)
    .resize(480, null, { withoutEnlargement: true })
    .jpeg({ quality: 82 })
    .toFile(path.join(UPLOAD_DIR, `${asset.id}.preview.jpg`));

  const { db } = await import("@/lib/db");
  db()
    .prepare("UPDATE assets SET protected_file = ? WHERE id = ?")
    .run(protectedFile, asset.id);

  createEntity({
    entityId: passport.entity_id,
    passportId: passport.passport_id,
    assetId: asset.id,
    label: subjectLabel,
    bbox: region,
  });

  const denied = Object.entries(passport.policy)
    .filter(([, v]) => v === "deny")
    .map(([k]) => OPERATION_META[k as keyof typeof OPERATION_META].label);

  recordReceipt({
    passportId: passport.passport_id,
    kind: "passport_created",
    decision: null,
    summary: `Passport ${passport.passport_id} created for ${subjectLabel}`,
    actor: ownerId,
    detail: {
      policy: passport.policy,
      denied,
      redundancy: encoded.redundancy,
      psnr: Number(encoded.psnr.toFixed(2)),
      region: region ?? null,
    },
  });

  recordReceipt({
    passportId: passport.passport_id,
    kind: "image_protected",
    decision: null,
    summary: `Protected image generated — locator verified in ${encoded.redundancy} redundant copies`,
    actor: "registry",
    detail: {
      asset_id: asset.id,
      confidence: verification.confidence,
      psnr: Number(encoded.psnr.toFixed(2)),
    },
  });

  return NextResponse.json({
    passport: {
      ...toPublicView(passport),
      subject_label: subjectLabel,
      signature: passport.signature,
      entity_id: passport.entity_id,
    },
    asset: {
      id: asset.id,
      width: encoded.width,
      height: encoded.height,
      download_url: `/api/asset/${asset.id}`,
      preview_url: `/api/asset/${asset.id}?variant=preview`,
    },
    watermark: {
      redundancy: encoded.redundancy,
      psnr: Number(encoded.psnr.toFixed(2)),
      strength: encoded.strength,
      region_boosted: Boolean(region),
      verified: true,
      confidence: verification.confidence,
    },
  });
}
