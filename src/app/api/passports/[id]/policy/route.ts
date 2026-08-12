import { NextResponse } from "next/server";

import { ensureActors } from "@/lib/actors";
import { getPassport, recordReceipt, updatePolicy } from "@/lib/db";
import { OPERATION_META, normalizePolicy, type Operation } from "@/lib/policy";

export const runtime = "nodejs";

/**
 * Change the rules after the fact.
 *
 * This endpoint is the reason the image carries only an identifier. Nothing
 * about any distributed copy changes; the next tool that checks simply gets a
 * different answer. Old versions are kept, so a past decision stays explicable.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  ensureActors();
  const { id } = await context.params;

  const before = getPassport(id);
  if (!before) {
    return NextResponse.json({ error: "Unknown passport." }, { status: 404 });
  }

  const body = (await request.json()) as { policy?: Record<string, string> };
  if (!body.policy) {
    return NextResponse.json({ error: "No policy supplied." }, { status: 400 });
  }

  const next = normalizePolicy(body.policy);
  const changes = (Object.keys(next) as Operation[])
    .filter((op) => next[op] !== before.policy[op])
    .map((op) => ({
      operation: op,
      label: OPERATION_META[op].label,
      from: before.policy[op],
      to: next[op],
    }));

  if (changes.length === 0) {
    return NextResponse.json({
      passport: publicShape(before),
      changes: [],
      message: "No change — policy already matches.",
    });
  }

  const updated = updatePolicy(id, next);
  if (!updated) {
    return NextResponse.json({ error: "Could not update policy." }, { status: 500 });
  }

  recordReceipt({
    passportId: id,
    kind: "policy_updated",
    decision: null,
    summary: `Policy updated to version ${updated.policy_version} — ${changes
      .map((c) => `${c.label}: ${c.from} → ${c.to}`)
      .join(", ")}`,
    actor: before.owner_id,
    detail: { changes, policy_version: updated.policy_version, resigned: true },
  });

  return NextResponse.json({ passport: publicShape(updated), changes });
}

function publicShape(p: NonNullable<ReturnType<typeof getPassport>>) {
  return {
    passport_id: p.passport_id,
    policy: p.policy,
    policy_version: p.policy_version,
    signature: p.signature,
    signature_valid: p.signatureValid,
  };
}
