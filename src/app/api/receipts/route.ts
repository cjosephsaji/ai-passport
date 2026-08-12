import { NextResponse } from "next/server";

import { ALICE, ensureActors } from "@/lib/actors";
import { listReceipts, listReceiptsForOwner } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The accountability trail.
 *
 * Without this the system asks the rights holder to trust that checks happened.
 * With it, every detection, denial, request, approval and revocation is a row
 * they can read back.
 */
export async function GET(request: Request) {
  ensureActors();
  const params = new URL(request.url).searchParams;
  const passportId = params.get("passportId");
  const limit = Math.min(200, Number(params.get("limit") || 60));

  const receipts = passportId
    ? listReceipts(passportId, limit)
    : listReceiptsForOwner(params.get("ownerId") || ALICE.id, limit);

  return NextResponse.json({ receipts });
}
