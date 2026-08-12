import { NextResponse } from "next/server";

import { ensureActors } from "@/lib/actors";
import {
  denyRequest,
  getPassport,
  getRequest,
  issuePermit,
  recordReceipt,
} from "@/lib/db";
import { OPERATION_META } from "@/lib/policy";
import { getPermitSafe } from "@/lib/requestHelpers";

export const runtime = "nodejs";

/**
 * The rights holder answers.
 *
 * Approving does not touch the Passport. The Passport is the standing answer;
 * this issues a separate, signed, expiring Permit scoped to one requester and
 * the operations they actually asked for. Nothing about the creator's default
 * rules changes because they said yes once.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  ensureActors();
  const { id } = await context.params;

  const body = (await request.json()) as {
    decision?: "approve" | "deny";
    durationSeconds?: number;
    scope?: string[];
    reason?: string;
  };

  const record = getRequest(id);
  if (!record) {
    return NextResponse.json({ error: "Unknown request." }, { status: 404 });
  }
  if (record.status !== "pending") {
    return NextResponse.json(
      { error: `This request was already ${record.status}.` },
      { status: 409 },
    );
  }

  const passport = getPassport(record.passport_id);
  if (!passport) {
    return NextResponse.json({ error: "Unknown passport." }, { status: 404 });
  }

  if (body.decision === "deny") {
    denyRequest(record.id, body.reason);
    recordReceipt({
      passportId: record.passport_id,
      kind: "permission_denied",
      decision: "DENIED",
      summary: `Request from ${record.requester_label} denied`,
      actor: passport.owner_id,
      detail: { request_id: record.id, reason: body.reason ?? null },
    });
    return NextResponse.json({ request: getRequest(record.id), permit: null });
  }

  // The rights holder can narrow the grant, never widen it: the scope is
  // intersected with what was asked for, and anything the passport denies
  // outright is dropped even if it somehow arrived here.
  const requested = new Set(record.operations);
  const scope = (body.scope ?? record.operations).filter(
    (op) =>
      requested.has(op as never) &&
      passport.policy[op as keyof typeof passport.policy] !== "deny",
  );

  if (scope.length === 0) {
    return NextResponse.json(
      { error: "An approval must grant at least one requested operation." },
      { status: 400 },
    );
  }

  const durationSeconds = Math.max(
    60,
    Math.min(86_400, Math.round(body.durationSeconds ?? record.duration_seconds)),
  );

  const permit = issuePermit({
    request: record,
    allowedOperations: scope as typeof record.operations,
    durationSeconds,
  });

  recordReceipt({
    passportId: record.passport_id,
    kind: "permission_approved",
    decision: "APPROVED",
    summary: `Approved ${scope
      .map((op) => OPERATION_META[op as keyof typeof OPERATION_META].label.toLowerCase())
      .join(" and ")} for ${record.requester_label}`,
    actor: passport.owner_id,
    detail: { request_id: record.id, permit_id: permit.permit_id },
  });

  recordReceipt({
    passportId: record.passport_id,
    kind: "permit_issued",
    decision: null,
    summary: `Permit ${permit.permit_id} issued — expires ${new Date(
      permit.expires_at,
    ).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`,
    actor: "registry",
    detail: {
      permit_id: permit.permit_id,
      allowed_operations: permit.allowed_operations,
      expires_at: permit.expires_at,
      signed: true,
    },
  });

  return NextResponse.json({
    request: getRequest(record.id),
    permit: getPermitSafe(permit.permit_id),
  });
}
