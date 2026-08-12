import { NextResponse } from "next/server";

import { BOB, ensureActors } from "@/lib/actors";
import { findUsablePermit, getPassport, recordReceipt } from "@/lib/db";
import { classifyIntent } from "@/lib/intent";
import { evaluate } from "@/lib/policy";
import { toPublicView } from "@/lib/publicView";
import { decodePassport } from "@/lib/watermark/codec";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * The gate.
 *
 * This is what a Passport-aware AI provider would call before touching an
 * image. Everything the editor UI shows is derived from this one response —
 * the Generate button does not exist client-side until this returns ALLOW.
 *
 *   pixels → locator → registry → current policy → intent → decision
 *
 * Each stage is returned separately so the interface can show its work. An
 * enforcement decision the user cannot inspect is just a different kind of
 * black box.
 */
export async function POST(request: Request) {
  ensureActors();

  const form = await request.formData();
  const file = form.get("image");
  const prompt = String(form.get("prompt") || "").trim();
  const requesterId = String(form.get("requesterId") || BOB.id);

  if (!(file instanceof File)) {
    return NextResponse.json({ error: "No image supplied." }, { status: 400 });
  }
  if (!prompt) {
    return NextResponse.json({ error: "No edit prompt supplied." }, { status: 400 });
  }

  const buffer = Buffer.from(await file.arrayBuffer());

  // Stage 1 — is there a protected likeness in these pixels?
  const scanStart = Date.now();
  // Right angles and mirrors are tried here too: an image someone rotated is
  // still that person's likeness, and letting it through would be a hole in the
  // gate rather than a limitation of the watermark.
  const decoded = await decodePassport(buffer, {
    searchShifts: true,
    searchRotations: true,
  });
  const scanMs = Date.now() - scanStart;

  // Stage 2 — understand what is being asked, regardless of the answer to
  // stage 1. Classifying either way means the UI can explain what it thought
  // an unprotected request was, which is how a reviewer builds trust in it.
  const intent = await classifyIntent(prompt);

  if (!decoded.detected || !decoded.passport_id) {
    return NextResponse.json({
      protected: false,
      decision: "ALLOW",
      passport: null,
      decode: decoded,
      intent,
      scan_ms: scanMs,
      evaluation: null,
      message:
        "No AI Passport found in this image. A Passport-aware tool proceeds normally — this protocol governs protected likenesses only, it does not gate every image.",
    });
  }

  const passport = getPassport(decoded.passport_id);

  if (!passport) {
    // Fail closed. A locator we cannot resolve is not permission.
    return NextResponse.json({
      protected: true,
      known: false,
      decision: "DENY",
      passport: null,
      decode: decoded,
      intent,
      scan_ms: scanMs,
      evaluation: {
        decision: "DENY",
        headline: "Cannot verify consent",
        detail: `This image carries Passport ${decoded.passport_id}, but the registry cannot resolve it. Without the current policy there is no basis to proceed.`,
        verdicts: [],
        deniedOperations: [],
        pendingOperations: [],
        permitUsed: null,
        permitRejectedReason: null,
        appealable: false,
      },
      message: "Unresolvable passport — proceeding would be acting without consent.",
    });
  }

  // Stage 3 — does this requester already hold a permit?
  const permit = findUsablePermit(passport.passport_id, requesterId);

  // Stage 4 — decide.
  const evaluation = evaluate({
    passport: { passport_id: passport.passport_id, policy: passport.policy },
    operations: intent.operations,
    permit,
    requesterId,
  });

  recordReceipt({
    passportId: passport.passport_id,
    kind: "edit_evaluated",
    decision: evaluation.decision,
    summary:
      evaluation.decision === "DENY"
        ? `${evaluation.deniedOperations.map(labelOf).join(" + ")} attempted — denied`
        : evaluation.decision === "REQUEST_PERMISSION"
          ? `${evaluation.pendingOperations.map(labelOf).join(" + ")} requested — permission required`
          : evaluation.permitUsed
            ? `Authorised edit under permit ${evaluation.permitUsed}`
            : "Edit permitted by standing policy",
    actor: requesterId,
    detail: {
      prompt,
      operations: intent.operations,
      intent_source: intent.source,
      intent_confidence: intent.confidence,
      watermark_confidence: decoded.confidence,
      permit_used: evaluation.permitUsed,
    },
  });

  return NextResponse.json({
    protected: true,
    known: true,
    decision: evaluation.decision,
    passport: toPublicView(passport),
    decode: decoded,
    intent,
    evaluation,
    permit: permit
      ? {
          permit_id: permit.permit_id,
          status: permit.status,
          expires_at: permit.expires_at,
          allowed_operations: permit.allowed_operations,
          signature_valid: permit.signatureValid,
        }
      : null,
    scan_ms: scanMs,
  });
}

function labelOf(op: string) {
  return op.replace(/_/g, " ");
}
