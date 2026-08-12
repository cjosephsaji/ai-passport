import { NextResponse } from "next/server";

import { ensureActors } from "@/lib/actors";
import { getPassport, recordReceipt } from "@/lib/db";
import { toPublicView } from "@/lib/publicView";
import { decodePassport } from "@/lib/watermark/codec";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Scan any image for a Passport locator.
 *
 * Three distinct outcomes, and they are kept distinct on purpose:
 *   - no locator found
 *   - a locator found, but the registry has never heard of it
 *   - a locator found and resolved
 *
 * The middle case is the interesting one. It means the pixels are carrying a
 * well-formed, checksum-valid identifier that this registry cannot resolve —
 * worth saying plainly rather than collapsing into "not protected".
 */
export async function POST(request: Request) {
  ensureActors();

  const form = await request.formData();
  const file = form.get("image");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "No image supplied." }, { status: 400 });
  }

  const deep = String(form.get("deep") || "") === "true";
  const buffer = Buffer.from(await file.arrayBuffer());

  const started = Date.now();
  const decoded = await decodePassport(buffer, {
    searchShifts: true,
    searchScales: deep,
    // Right angles and mirrors are cheap and extremely common, so they are
    // always tried. The fine tilt sweep is expensive and waits for a deep scan.
    searchRotations: true,
    deepRotation: deep,
  });
  const scanMs = Date.now() - started;

  if (!decoded.detected || !decoded.passport_id) {
    return NextResponse.json({
      detected: false,
      passport: null,
      decode: decoded,
      scan_ms: scanMs,
      deep_scan: deep,
      message:
        "No AI Passport locator found in this image. It may be unprotected, or the watermark may have been destroyed — most often by regenerating the image through another model.",
    });
  }

  const passport = getPassport(decoded.passport_id);
  if (!passport) {
    return NextResponse.json({
      detected: true,
      known: false,
      passport: null,
      decode: decoded,
      scan_ms: scanMs,
      deep_scan: deep,
      message: `A valid Passport locator (${decoded.passport_id}) is present in the pixels, but this registry has no record of it. A conforming AI should treat the content as protected and decline to proceed until it can resolve the passport.`,
    });
  }

  recordReceipt({
    passportId: passport.passport_id,
    kind: "passport_detected",
    decision: null,
    summary: `Passport detected by Inspector (confidence ${decoded.confidence})`,
    actor: "inspector",
    detail: {
      confidence: decoded.confidence,
      recovered_from_shift: decoded.detail.recoveredFromShift,
      recovered_from_scale: decoded.detail.recoveredFromScale,
      recovered_from_rotation: decoded.detail.recoveredFromRotation,
      recovered_from_mirror: decoded.detail.recoveredFromMirror,
      blocks_analyzed: decoded.detail.blocksAnalyzed,
    },
  });

  return NextResponse.json({
    detected: true,
    known: true,
    passport: toPublicView(passport),
    decode: decoded,
    scan_ms: scanMs,
    deep_scan: deep,
    message: `Protected likeness found. Passport ${passport.passport_id} resolved against the registry.`,
  });
}
