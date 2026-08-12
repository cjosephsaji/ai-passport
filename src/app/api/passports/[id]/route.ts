import { NextResponse } from "next/server";

import { ensureActors } from "@/lib/actors";
import { deletePassport, getPassport } from "@/lib/db";

export const runtime = "nodejs";

/**
 * Erase a passport.
 *
 * The counterpart to creating one. A rights holder who can grant consent but
 * never withdraw the record has not really been given control, so this removes
 * the policy history, the assets, the permits, the requests and the receipts,
 * and deletes the image files from disk.
 *
 * Worth being clear about what it does to copies already in circulation:
 * nothing. The locator is still in those pixels. What changes is that the
 * registry no longer resolves it, and a conforming tool that reads an id it
 * cannot look up refuses to act. Deleting therefore tightens the position
 * rather than loosening it.
 */
export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  ensureActors();
  const { id } = await context.params;

  const existing = getPassport(id);
  if (!existing) {
    return NextResponse.json({ error: "Unknown passport." }, { status: 404 });
  }

  const summary = deletePassport(id);
  if (!summary) {
    return NextResponse.json({ error: "Unknown passport." }, { status: 404 });
  }

  return NextResponse.json({
    deleted: true,
    summary,
    note:
      "The registry no longer holds this passport. Copies of the image still " +
      "carry the locator, but it can no longer be resolved — a conforming tool " +
      "treats an unresolvable locator as a refusal.",
  });
}

/** Read one passport as its owner sees it. */
export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  ensureActors();
  const { id } = await context.params;

  const passport = getPassport(id);
  if (!passport) {
    return NextResponse.json({ error: "Unknown passport." }, { status: 404 });
  }

  return NextResponse.json({
    passport: {
      passport_id: passport.passport_id,
      entity_id: passport.entity_id,
      subject_label: passport.subject_label,
      policy: passport.policy,
      policy_version: passport.policy_version,
      created_at: passport.created_at,
      signature_valid: passport.signatureValid,
    },
  });
}
