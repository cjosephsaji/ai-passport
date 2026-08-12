import { NextResponse } from "next/server";

import { ensureActors } from "@/lib/actors";
import { getPermit, recordReceipt, revokePermit } from "@/lib/db";
import { getPermitSafe } from "@/lib/requestHelpers";

export const runtime = "nodejs";

/**
 * Withdraw an approval before it expires.
 *
 * Revocation takes effect at the next check, which is the honest limit of this
 * design: a tool that is offline, or that already generated its output, cannot
 * be reached. Consent that can only be granted and never taken back is not
 * consent, so the mechanism matters even with that caveat.
 */
export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  ensureActors();
  const { id } = await context.params;

  const permit = getPermit(id);
  if (!permit) {
    return NextResponse.json({ error: "Unknown permit." }, { status: 404 });
  }
  if (permit.status !== "active") {
    return NextResponse.json(
      { error: `Permit is already ${permit.status}.`, permit: getPermitSafe(id) },
      { status: 409 },
    );
  }

  revokePermit(id);

  recordReceipt({
    passportId: permit.passport_id,
    kind: "permit_revoked",
    decision: "REVOKED",
    summary: `Permit ${permit.permit_id} revoked by the rights holder`,
    actor: "rights_holder",
    detail: {
      permit_id: permit.permit_id,
      requester_id: permit.requester_id,
      revoked_early: true,
      note: "Takes effect at the next policy check. Offline copies cannot be recalled.",
    },
  });

  return NextResponse.json({ permit: getPermitSafe(id) });
}
