/**
 * The two sides of the demo.
 *
 * A real deployment has accounts and sessions. This prototype has Alice and
 * Bob, because the thing being demonstrated is the consent protocol, not
 * authentication — and a login screen between the audience and the moment that
 * matters is a cost with no payoff.
 */

import { upsertUser } from "./db";

export const ALICE = {
  id: "alice",
  displayName: "Alice Moreau",
  role: "creator",
} as const;

export const BOB = {
  id: "bob",
  displayName: "Bob Renner",
  role: "requester",
} as const;

let seeded = false;

export function ensureActors() {
  if (seeded) return;
  upsertUser(ALICE.id, ALICE.displayName, ALICE.role);
  upsertUser(BOB.id, BOB.displayName, BOB.role);
  seeded = true;
}
