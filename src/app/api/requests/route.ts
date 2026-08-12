import { NextResponse } from "next/server";

import { ALICE, BOB, ensureActors } from "@/lib/actors";
import {
  createPermissionRequest,
  getPassport,
  getUser,
  listRequestsForOwner,
  listRequestsForRequester,
  recordReceipt,
} from "@/lib/db";
import { OPERATION_META, isOperation, type Operation } from "@/lib/policy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Requests addressed to a rights holder, or raised by a requester. */
export async function GET(request: Request) {
  ensureActors();
  const params = new URL(request.url).searchParams;
  const ownerId = params.get("ownerId");
  const requesterId = params.get("requesterId");

  const requests = ownerId
    ? listRequestsForOwner(ownerId)
    : listRequestsForRequester(requesterId || BOB.id);

  return NextResponse.json({ requests });
}

/**
 * Ask the rights holder.
 *
 * A hard DENY is never routed through here. If the passport says no, the
 * answer has already been given, and re-asking would turn a stated boundary
 * into an opening bid.
 */
export async function POST(request: Request) {
  ensureActors();

  const body = (await request.json()) as {
    passportId?: string;
    requesterId?: string;
    prompt?: string;
    operations?: string[];
    durationSeconds?: number;
  };

  const passportId = body.passportId;
  const prompt = (body.prompt || "").trim();
  if (!passportId || !prompt) {
    return NextResponse.json(
      { error: "passportId and prompt are required." },
      { status: 400 },
    );
  }

  const passport = getPassport(passportId);
  if (!passport) {
    return NextResponse.json({ error: "Unknown passport." }, { status: 404 });
  }

  const operations = (body.operations ?? []).filter(isOperation);
  if (operations.length === 0) {
    return NextResponse.json(
      { error: "No requestable operations supplied." },
      { status: 400 },
    );
  }

  // Re-check server-side. A client that asks for permission on a denied
  // operation is either buggy or probing; either way the answer is no.
  const blocked = operations.filter((op) => passport.policy[op] === "deny");
  if (blocked.length > 0) {
    return NextResponse.json(
      {
        error: `This passport denies ${blocked
          .map((op) => OPERATION_META[op].label.toLowerCase())
          .join(" and ")}. That decision is not open to request.`,
      },
      { status: 403 },
    );
  }

  const requesterId = body.requesterId || BOB.id;
  const requester = getUser(requesterId);
  const durationSeconds = clampDuration(body.durationSeconds ?? 3600);

  const created = createPermissionRequest({
    passportId,
    requesterId,
    requesterLabel: requester?.display_name ?? requesterId,
    prompt,
    operations: operations as Operation[],
    durationSeconds,
  });

  recordReceipt({
    passportId,
    kind: "permission_requested",
    decision: "PENDING",
    summary: `${created.requester_label} requested ${operations
      .map((op) => OPERATION_META[op].label.toLowerCase())
      .join(" and ")}`,
    actor: requesterId,
    detail: {
      request_id: created.id,
      prompt,
      operations,
      duration_seconds: durationSeconds,
    },
  });

  return NextResponse.json({ request: created, notified: ALICE.displayName });
}

/** Between a minute and a day. A permit with no meaningful bound is a licence. */
function clampDuration(seconds: number): number {
  if (!Number.isFinite(seconds)) return 3600;
  return Math.max(60, Math.min(86_400, Math.round(seconds)));
}
