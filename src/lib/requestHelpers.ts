/**
 * Shared shaping for permit data crossing the API boundary.
 */

import { getPermit } from "./db";

export { ensureActors } from "./actors";

export interface PermitView {
  permit_id: string;
  passport_id: string;
  requester_id: string;
  allowed_operations: string[];
  context: Record<string, boolean>;
  issued_at: string;
  expires_at: string;
  status: string;
  signature: string;
  signature_valid: boolean;
}

/**
 * The permit as a requester should see it. The signature is included — a
 * requester ought to be able to verify for themselves that the registry issued
 * what it claims to have issued.
 */
export function getPermitSafe(permitId: string): PermitView | null {
  const permit = getPermit(permitId);
  if (!permit) return null;
  return {
    permit_id: permit.permit_id,
    passport_id: permit.passport_id,
    requester_id: permit.requester_id,
    allowed_operations: permit.allowed_operations,
    context: permit.context,
    issued_at: permit.issued_at,
    expires_at: permit.expires_at,
    status: permit.status,
    signature: permit.signature ?? "",
    signature_valid: permit.signatureValid,
  };
}
