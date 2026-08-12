import { NextResponse } from "next/server";

import { ensureActors, getPermitSafe } from "@/lib/requestHelpers";
import { getRequest } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Status of one request. This is what the requester's editor polls while it
 * shows "waiting for the rights holder" — cheap, and it cannot get stuck the
 * way a dropped socket can.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  ensureActors();
  const { id } = await context.params;

  const record = getRequest(id);
  if (!record) {
    return NextResponse.json({ error: "Unknown request." }, { status: 404 });
  }

  return NextResponse.json({
    request: record,
    permit: record.permit_id ? getPermitSafe(record.permit_id) : null,
  });
}
