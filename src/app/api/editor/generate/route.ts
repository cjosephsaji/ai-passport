import { NextResponse } from "next/server";
import sharp from "sharp";

import { BOB, ensureActors } from "@/lib/actors";
import { findUsablePermit, getPassport, recordReceipt } from "@/lib/db";
import { classifyIntent } from "@/lib/intent";
import { evaluate } from "@/lib/policy";
import { decodePassport, encodePassport } from "@/lib/watermark/codec";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Run the authorised edit.
 *
 * The decision is recomputed here from scratch rather than trusting whatever
 * the client says it was told a moment ago. A client-side gate is a UI
 * affordance; this is the enforcement point. If the permit was revoked in the
 * seconds between the check and the click, this is where that lands.
 *
 * The edit itself is simulated — plainly labelled as such, because inventing a
 * convincing fake generation would undermine the one thing this prototype is
 * actually claiming. What is *not* simulated is everything around it: the
 * re-check, the permit verification, the receipt, and the re-embedding of the
 * passport locator into the output, so the protection survives the edit.
 */
export async function POST(request: Request) {
  ensureActors();

  const form = await request.formData();
  const file = form.get("image");
  const prompt = String(form.get("prompt") || "").trim();
  const requesterId = String(form.get("requesterId") || BOB.id);

  if (!(file instanceof File) || !prompt) {
    return NextResponse.json(
      { error: "An image and a prompt are required." },
      { status: 400 },
    );
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const decoded = await decodePassport(buffer, {
    searchShifts: true,
    searchRotations: true,
  });

  const intent = await classifyIntent(prompt);

  // Unprotected content is not this protocol's business.
  if (!decoded.detected || !decoded.passport_id) {
    const output = await simulateEdit(buffer, prompt, null);
    return NextResponse.json({
      ok: true,
      protected: false,
      decision: "ALLOW",
      output: output.toString("base64"),
      simulated: true,
      note: "No passport present — a Passport-aware tool proceeds as normal.",
    });
  }

  const passport = getPassport(decoded.passport_id);
  if (!passport) {
    return NextResponse.json(
      {
        ok: false,
        decision: "DENY",
        error: `Passport ${decoded.passport_id} could not be resolved. Refusing to edit a protected likeness without its policy.`,
      },
      { status: 403 },
    );
  }

  const permit = findUsablePermit(passport.passport_id, requesterId);
  const evaluation = evaluate({
    passport: { passport_id: passport.passport_id, policy: passport.policy },
    operations: intent.operations,
    permit,
    requesterId,
  });

  if (evaluation.decision !== "ALLOW") {
    recordReceipt({
      passportId: passport.passport_id,
      kind: "generation_blocked",
      decision: evaluation.decision,
      summary: `Generation attempt blocked at the enforcement point — ${evaluation.headline.toLowerCase()}`,
      actor: requesterId,
      detail: {
        prompt,
        operations: intent.operations,
        permit_rejected_reason: evaluation.permitRejectedReason,
      },
    });
    return NextResponse.json(
      { ok: false, decision: evaluation.decision, evaluation },
      { status: 403 },
    );
  }

  const edited = await simulateEdit(buffer, prompt, evaluation.permitUsed);

  // A passport-aware tool should hand back protected output, not launder the
  // likeness free of its consent record.
  let output = edited;
  let reProtected = false;
  try {
    const re = await encodePassport(edited, passport.passport_id);
    output = re.png;
    reProtected = true;
  } catch {
    // Output too small to carry the locator; ship the edit and say so.
  }

  recordReceipt({
    passportId: passport.passport_id,
    kind: "edit_performed",
    decision: "ALLOW",
    summary: evaluation.permitUsed
      ? `Authorised edit performed under permit ${evaluation.permitUsed}`
      : "Edit performed under standing policy",
    actor: requesterId,
    detail: {
      prompt,
      operations: intent.operations,
      permit_id: evaluation.permitUsed,
      output_reprotected: reProtected,
      simulated: true,
    },
  });

  return NextResponse.json({
    ok: true,
    protected: true,
    decision: "ALLOW",
    permit_id: evaluation.permitUsed,
    output: output.toString("base64"),
    simulated: true,
    reprotected: reProtected,
    note: reProtected
      ? "The output carries the same Passport locator, so the protection travels with the edit."
      : "Output was too small to re-embed the locator.",
  });
}

/**
 * Stand in for the image model.
 *
 * Deliberately obvious: a caption bar naming the prompt and the permit. Nobody
 * should mistake this for a generated result, and the demo does not need them
 * to — the decision is the product.
 */
async function simulateEdit(
  input: Buffer,
  prompt: string,
  permitId: string | null,
): Promise<Buffer> {
  const base = sharp(input, { failOn: "none" }).rotate();
  const meta = await base.metadata();
  const width = meta.width ?? 800;
  const height = meta.height ?? 600;

  const barHeight = Math.max(64, Math.round(height * 0.11));
  const pad = Math.round(barHeight * 0.26);
  const titleSize = Math.round(barHeight * 0.26);
  const bodySize = Math.round(barHeight * 0.2);

  const svg = `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
    <rect x="0" y="${height - barHeight}" width="${width}" height="${barHeight}" fill="rgba(8,12,20,0.86)"/>
    <rect x="0" y="${height - barHeight}" width="${width}" height="2" fill="#34d399"/>
    <text x="${pad}" y="${height - barHeight + pad + titleSize * 0.72}"
      font-family="ui-monospace, monospace" font-size="${titleSize}" fill="#34d399" font-weight="700">
      SIMULATED EDIT — AUTHORISED${permitId ? ` · ${escapeXml(permitId)}` : ""}
    </text>
    <text x="${pad}" y="${height - barHeight + pad + titleSize * 0.72 + bodySize * 1.5}"
      font-family="ui-sans-serif, system-ui, sans-serif" font-size="${bodySize}" fill="#cbd5e1">
      ${escapeXml(truncate(prompt, Math.max(28, Math.floor(width / (bodySize * 0.55)))))}
    </text>
  </svg>`;

  return sharp(input, { failOn: "none" })
    .rotate()
    .composite([{ input: Buffer.from(svg), top: 0, left: 0 }])
    .png()
    .toBuffer();
}

function truncate(s: string, n: number) {
  return s.length <= n ? s : s.slice(0, n - 1) + "…";
}

function escapeXml(s: string) {
  return s.replace(
    /[<>&'"]/g,
    (c) =>
      ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]!,
  );
}
