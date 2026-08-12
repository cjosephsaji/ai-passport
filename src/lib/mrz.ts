/**
 * The machine-readable zone.
 *
 * A real passport prints a strip a machine can read without understanding the
 * rest of the page. That is precisely what this protocol does to consent, so
 * the interface renders one — and it is not decoration: line 1 is the locator
 * actually embedded in the pixels, line 2 is the live policy.
 */

import { OPERATIONS, type Operation, type Policy, type Stance } from "./policy";

export const MRZ_WIDTH = 44;
export const FILLER = "<";

/** Three-letter codes, in the fixed order line 2 always uses. */
export const MRZ_CODES: Record<Operation, string> = {
  likeness_editing: "LIK",
  face_cloning: "CLO",
  commercial_use: "COM",
  political_endorsement: "POL",
  adult_or_sexual_content: "ADT",
  ai_training: "TRN",
  normal_repost: "RPT",
};

/** A = allow, P = permission required, D = deny. */
export const STANCE_CODES: Record<Stance, string> = {
  allow: "A",
  permission_required: "P",
  deny: "D",
};

const pad = (s: string) => s.slice(0, MRZ_WIDTH).padEnd(MRZ_WIDTH, FILLER);

/**
 * Line 1 — format magic, policy version, and the passport id.
 *
 * `AP1` is the wire-format magic and is fixed; it must not track the policy
 * version, which changes every time the rights holder edits their rules.
 */
export function mrzIdentityLine(passportId: string, policyVersion = 1): string {
  const version = String(policyVersion).padStart(2, "0");
  return pad(`AP1<V${version}<${passportId.replace("-", FILLER)}`);
}

/** Line 2 — the current policy, one code per operation. */
export function mrzPolicyLine(policy: Policy): string {
  const body = OPERATIONS.map(
    (op) => `${MRZ_CODES[op]}${STANCE_CODES[policy[op]] ?? "P"}`,
  ).join(FILLER);
  return pad(body);
}

export function mrzLines(passportId: string, policy: Policy, version = 1): string[] {
  return [mrzIdentityLine(passportId, version), mrzPolicyLine(policy)];
}

/** The legend, so a reader can decode the strip themselves. */
export const MRZ_KEY = OPERATIONS.map((op) => ({
  code: MRZ_CODES[op],
  operation: op,
}));
