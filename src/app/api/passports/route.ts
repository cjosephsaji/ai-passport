import { NextResponse } from "next/server";

import { ALICE, ensureActors } from "@/lib/actors";
import {
  getAssetForPassport,
  getEntityForPassport,
  listPassports,
  listPermitsForPassport,
} from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The rights holder's own view. Unlike the public view, this includes the
 * subject label and asset — it is their data.
 */
export async function GET(request: Request) {
  ensureActors();
  const ownerId = new URL(request.url).searchParams.get("ownerId") || ALICE.id;

  const passports = listPassports(ownerId).map((p) => {
    const asset = getAssetForPassport(p.passport_id);
    const entity = getEntityForPassport(p.passport_id);
    const permits = listPermitsForPassport(p.passport_id);
    return {
      passport_id: p.passport_id,
      entity_id: p.entity_id,
      subject_label: p.subject_label,
      policy: p.policy,
      policy_version: p.policy_version,
      created_at: p.created_at,
      signature: p.signature,
      signature_valid: p.signatureValid,
      bbox: entity?.bbox ?? null,
      asset: asset
        ? {
            id: asset.id,
            width: asset.width,
            height: asset.height,
            psnr: asset.psnr,
            redundancy: asset.redundancy,
            filename: asset.filename,
            preview_url: `/api/asset/${asset.id}?variant=preview`,
            download_url: `/api/asset/${asset.id}`,
          }
        : null,
      permits: permits.map((permit) => ({
        permit_id: permit.permit_id,
        requester_id: permit.requester_id,
        allowed_operations: permit.allowed_operations,
        issued_at: permit.issued_at,
        expires_at: permit.expires_at,
        status: permit.status,
        signature_valid: permit.signatureValid,
      })),
    };
  });

  return NextResponse.json({ passports });
}
