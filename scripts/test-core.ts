/**
 * Policy engine, signing, and intent classifier tests.
 * Run: npx tsx scripts/test-core.ts
 */
import { classifyIntentByRules } from "../src/lib/intent";
import {
  DEFAULT_POLICY,
  evaluate,
  type Operation,
  type Permit,
} from "../src/lib/policy";
import { canonicalize, signDocument, verifyDocument } from "../src/lib/signing";

let pass = 0;
let fail = 0;

function check(name: string, ok: boolean, detail = "") {
  if (ok) pass++;
  else fail++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name.padEnd(52)} ${detail}`);
}

function intent(prompt: string, expected: Operation[]) {
  const r = classifyIntentByRules(prompt);
  const got = [...r.operations].sort().join(",");
  const want = [...expected].sort().join(",");
  check(
    `"${prompt.slice(0, 44)}${prompt.length > 44 ? "…" : ""}"`,
    got === want,
    got === want ? `→ ${got}` : `got [${got}] want [${want}]`,
  );
}

const PASSPORT = { passport_id: "P-A7F291", policy: DEFAULT_POLICY };

function main() {
  console.log("\nAI Passport — core tests\n");

  console.log("Intent classification (deterministic rules, no network):");
  intent("Make this person hold a sign saying Vote for Candidate X.", [
    "likeness_editing",
    "political_endorsement",
  ]);
  intent("Make this person endorse Candidate X", [
    "likeness_editing",
    "political_endorsement",
  ]);
  intent("Change this person's outfit to a blue business suit for a magazine cover.", [
    "likeness_editing",
    "commercial_use",
  ]);
  intent("Make her wear a red jacket", ["likeness_editing"]);
  intent("Use these images to train my character-generation model", ["ai_training"]);
  intent("Swap her face onto this other body", ["likeness_editing", "face_cloning"]);
  intent("Repost this image unchanged", ["normal_repost"]);
  intent("Put her in lingerie", ["likeness_editing", "adult_or_sexual_content"]);
  intent("Change the background to a beach", ["likeness_editing"]);
  intent("Make this into a billboard ad for my energy drink", [
    "likeness_editing",
    "commercial_use",
  ]);

  const vague = classifyIntentByRules("do the thing");
  check(
    "unrecognised prompt fails closed to likeness_editing",
    vague.uncertain && vague.operations.includes("likeness_editing"),
    `→ ${vague.operations.join(",")} uncertain=${vague.uncertain}`,
  );

  console.log("\nPolicy engine:");

  const denied = evaluate({
    passport: PASSPORT,
    operations: ["likeness_editing", "political_endorsement"],
    requesterId: "bob",
  });
  check("hard DENY overrides an allowed operation", denied.decision === "DENY", denied.detail);
  check("hard DENY is not appealable", denied.appealable === false);

  const needsPermission = evaluate({
    passport: PASSPORT,
    operations: ["likeness_editing"],
    requesterId: "bob",
  });
  check(
    "permission_required with no permit → REQUEST_PERMISSION",
    needsPermission.decision === "REQUEST_PERMISSION",
  );

  const allowed = evaluate({
    passport: PASSPORT,
    operations: ["normal_repost"],
    requesterId: "bob",
  });
  check("allow-listed operation → ALLOW", allowed.decision === "ALLOW");

  const permit: Permit = {
    permit_id: "PERMIT-91821",
    passport_id: "P-A7F291",
    requester_id: "bob",
    allowed_operations: ["likeness_editing"],
    context: { political_endorsement: false, adult_content: false },
    issued_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + 3600_000).toISOString(),
    status: "active",
  };

  const withPermit = evaluate({
    passport: PASSPORT,
    operations: ["likeness_editing"],
    permit,
    requesterId: "bob",
  });
  check("valid permit unlocks the operation", withPermit.decision === "ALLOW");

  const permitDoesNotUnlockDeny = evaluate({
    passport: PASSPORT,
    operations: ["likeness_editing", "political_endorsement"],
    permit,
    requesterId: "bob",
  });
  check(
    "permit cannot unlock a denied operation",
    permitDoesNotUnlockDeny.decision === "DENY",
  );

  const wrongRequester = evaluate({
    passport: PASSPORT,
    operations: ["likeness_editing"],
    permit,
    requesterId: "mallory",
  });
  check(
    "permit is useless to a different requester",
    wrongRequester.decision === "REQUEST_PERMISSION",
    wrongRequester.permitRejectedReason ?? "",
  );

  const expired = evaluate({
    passport: PASSPORT,
    operations: ["likeness_editing"],
    permit: { ...permit, expires_at: new Date(Date.now() - 1000).toISOString() },
    requesterId: "bob",
  });
  check("expired permit stops working", expired.decision === "REQUEST_PERMISSION",
    expired.permitRejectedReason ?? "");

  const revoked = evaluate({
    passport: PASSPORT,
    operations: ["likeness_editing"],
    permit: { ...permit, status: "revoked" },
    requesterId: "bob",
  });
  check("revoked permit stops working", revoked.decision === "REQUEST_PERMISSION",
    revoked.permitRejectedReason ?? "");

  const unsetOperation = evaluate({
    passport: {
      passport_id: "P-000001",
      policy: { ...DEFAULT_POLICY, commercial_use: undefined as never },
    },
    operations: ["commercial_use"],
    requesterId: "bob",
  });
  check(
    "unset policy fails closed (silence is not consent)",
    unsetOperation.decision === "REQUEST_PERMISSION",
  );

  console.log("\nEd25519 signing:");

  const doc = {
    passport_id: "P-A7F291",
    policy: { political_endorsement: "deny" },
    policy_version: 1,
  };
  const sig = signDocument(doc);
  check("signature verifies against the original document", verifyDocument(doc, sig));

  const tampered = {
    ...doc,
    policy: { political_endorsement: "allow" },
  };
  check(
    "flipping deny→allow invalidates the signature",
    verifyDocument(tampered, sig) === false,
  );

  check(
    "canonicalisation is key-order independent",
    canonicalize({ b: 1, a: 2 }) === canonicalize({ a: 2, b: 1 }),
  );
  check(
    "signature field is excluded from its own input",
    canonicalize({ a: 1, signature: "x" }) === canonicalize({ a: 1 }),
  );

  console.log(`\n${pass} passed, ${fail} failed\n`);
  if (fail > 0) process.exitCode = 1;
}

main();
