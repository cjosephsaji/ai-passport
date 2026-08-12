/**
 * What a requester's AI tool is allowed to learn.
 *
 * A Passport-aware editor needs enough to make a decision and nothing more.
 * It needs to know the passport exists, that it is authentic, and what the
 * rules are. It does not need to know who the person is.
 *
 * If checking someone's consent required unmasking them, the protocol would
 * make people less safe every time it was used — which is why the disclosure
 * boundary is a real function with a real signature rather than a note in a
 * design document.
 */

import type { PassportRecord } from "./db";
import type { Policy } from "./policy";

export interface PublicPassportView {
  passport_id: string;
  /** A pseudonymous handle for the protected person. Never their name. */
  subject_ref: string;
  policy_version: number;
  policy: Policy;
  created_at: string;
  /** Whether the registry's signature over this policy still verifies. */
  signature_valid: boolean;
  revoked: boolean;
  /** Spelled out so the UI can show the requester what was withheld. */
  withheld: string[];
}

const WITHHELD = [
  "Legal name of the protected person",
  "Contact details",
  "Account or owner identity",
  "Other images covered by this passport",
  "Location or any other personal data",
];

export function toPublicView(passport: PassportRecord): PublicPassportView {
  return {
    passport_id: passport.passport_id,
    subject_ref: `Protected person ${passport.entity_id}`,
    policy_version: passport.policy_version,
    policy: passport.policy,
    created_at: passport.created_at,
    signature_valid: passport.signatureValid,
    revoked: passport.revoked,
    withheld: WITHHELD,
  };
}
