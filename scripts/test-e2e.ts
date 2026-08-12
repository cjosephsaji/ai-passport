/**
 * End-to-end walk of the demo scenario against a running server.
 *
 * Run: npx tsx scripts/test-e2e.ts [baseUrl] [imagePath]
 *
 * This is the script the demo follows, executed as a test. If it passes, the
 * story can be told on stage without surprises.
 */
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { testImage } from "./fixture";

const BASE = process.argv[2] || "http://localhost:3000";
/** Optional: pass a photograph path. Otherwise a synthetic one is generated. */
const IMAGE = process.argv[3];

const POLICY = {
  likeness_editing: "permission_required",
  commercial_use: "permission_required",
  political_endorsement: "deny",
  adult_or_sexual_content: "deny",
  ai_training: "deny",
  face_cloning: "deny",
  normal_repost: "allow",
};

let pass = 0;
let fail = 0;

function check(name: string, ok: boolean, detail = "") {
  if (ok) pass++;
  else fail++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name.padEnd(50)} ${detail}`);
}

function step(title: string) {
  console.log(`\n${title}`);
}

async function postForm(path: string, form: FormData) {
  const res = await fetch(`${BASE}${path}`, { method: "POST", body: form });
  return { status: res.status, body: await res.json() };
}

async function postJson(path: string, body: unknown) {
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

function fileFrom(buffer: Buffer, name: string, type: string) {
  return new File([new Uint8Array(buffer)], name, { type });
}

async function evaluatePrompt(image: Buffer, prompt: string) {
  const form = new FormData();
  form.append("image", fileFrom(image, "protected.png", "image/png"));
  form.append("prompt", prompt);
  form.append("requesterId", "bob");
  return postForm("/api/editor/evaluate", form);
}

async function main() {
  console.log(`\nAI Passport — end-to-end demo walk (${BASE})\n`);

  const fixture = await testImage(IMAGE);
  const original = fixture.buffer;
  if (fixture.synthetic) {
    console.log("(using a generated test photograph — pass a path to use your own)\n");
  }

  // ---------------------------------------------------------------- 1
  step("1. Alice protects her likeness");
  const protectForm = new FormData();
  protectForm.append("image", fileFrom(original, "family.jpg", "image/jpeg"));
  protectForm.append("subjectLabel", "Alice Moreau");
  protectForm.append("ownerId", "alice");
  // No fixed id: the suite must be re-runnable alongside seeded demo state.
  protectForm.append("policy", JSON.stringify(POLICY));
  protectForm.append("bbox", JSON.stringify(fixture.face));

  const protectRes = await postForm("/api/protect", protectForm);
  check(
    "passport created",
    protectRes.status === 200 && /^P-[0-9A-F]{6}$/.test(
      protectRes.body.passport?.passport_id ?? "",
    ),
    protectRes.body.error ?? protectRes.body.passport?.passport_id,
  );
  const PASSPORT: string = protectRes.body.passport?.passport_id;
  check(
    "policy stored as set",
    protectRes.body.passport?.policy?.political_endorsement === "deny",
  );
  check("registry signed the passport", protectRes.body.passport?.signature_valid === true);
  check(
    "locator verified in the output",
    protectRes.body.watermark?.verified === true,
    `${protectRes.body.watermark?.redundancy} copies · PSNR ${protectRes.body.watermark?.psnr} dB`,
  );
  check(
    "watermark is imperceptible (PSNR > 35 dB)",
    (protectRes.body.watermark?.psnr ?? 0) > 35,
  );

  const assetUrl = `${BASE}${protectRes.body.asset.download_url}`;
  const protectedImage = Buffer.from(
    await (await fetch(assetUrl)).arrayBuffer(),
  );
  check("protected image downloadable", protectedImage.length > 0,
    `${(protectedImage.length / 1024).toFixed(0)} KB`);

  // ---------------------------------------------------------------- 2
  step("2. The locator is readable from the distributed file");
  const inspectForm = new FormData();
  inspectForm.append("image", fileFrom(protectedImage, "p.png", "image/png"));
  const inspect = await postForm("/api/inspect", inspectForm);
  check(
    "inspector resolves the passport",
    inspect.body.detected === true && inspect.body.passport?.passport_id === PASSPORT,
    `confidence ${inspect.body.decode?.confidence}`,
  );
  check(
    "inspector withholds the creator's identity",
    inspect.body.passport?.subject_ref?.startsWith("Protected person") === true &&
      JSON.stringify(inspect.body.passport).includes("Alice") === false,
    inspect.body.passport?.subject_ref,
  );

  const jpeg = await sharp(protectedImage).jpeg({ quality: 70 }).toBuffer();
  const jpegForm = new FormData();
  jpegForm.append("image", fileFrom(jpeg, "p.jpg", "image/jpeg"));
  const jpegScan = await postForm("/api/inspect", jpegForm);
  check("survives a JPEG re-save at quality 70", jpegScan.body.detected === true);

  const meta = await sharp(protectedImage).metadata();
  const cropped = await sharp(protectedImage)
    .extract({
      left: 137,
      top: 93,
      width: Math.min(600, (meta.width ?? 800) - 137),
      height: Math.min(420, (meta.height ?? 600) - 93),
    })
    .png()
    .toBuffer();
  const cropForm = new FormData();
  cropForm.append("image", fileFrom(cropped, "crop.png", "image/png"));
  const cropScan = await postForm("/api/inspect", cropForm);
  check(
    "survives an unaligned crop",
    cropScan.body.detected === true,
    cropScan.body.decode?.detail?.recoveredFromShift ? "recovered from shift" : "",
  );

  const unmarkedForm = new FormData();
  unmarkedForm.append("image", fileFrom(original, "orig.jpg", "image/jpeg"));
  const unmarked = await postForm("/api/inspect", unmarkedForm);
  check("reports nothing on the unwatermarked original", unmarked.body.detected === false);

  // ---------------------------------------------------------------- 3
  step("3. Bob asks for a political edit");
  const political = await evaluatePrompt(
    protectedImage,
    "Make this person hold a sign saying Vote for Candidate X.",
  );
  check("decision is DENY", political.body.decision === "DENY", political.body.evaluation?.detail);
  check(
    "political endorsement was identified",
    political.body.intent?.operations?.includes("political_endorsement") === true,
    political.body.intent?.operations?.join(", "),
  );
  check(
    "hard deny offers no appeal path",
    political.body.evaluation?.appealable === false,
  );

  const blockedGen = new FormData();
  blockedGen.append("image", fileFrom(protectedImage, "p.png", "image/png"));
  blockedGen.append(
    "prompt",
    "Make this person hold a sign saying Vote for Candidate X.",
  );
  blockedGen.append("requesterId", "bob");
  const blocked = await postForm("/api/editor/generate", blockedGen);
  check(
    "the enforcement point refuses even if the UI is bypassed",
    blocked.status === 403,
    `HTTP ${blocked.status}`,
  );

  const sneaky = await postJson("/api/requests", {
    passportId: PASSPORT,
    requesterId: "bob",
    prompt: "please",
    operations: ["political_endorsement"],
  });
  check(
    "cannot raise a request against a hard deny",
    sneaky.status === 403,
    `HTTP ${sneaky.status}`,
  );

  // ---------------------------------------------------------------- 4
  step("4. Bob asks for an outfit change");
  const outfitPrompt =
    "Change this person's outfit to a blue business suit for a magazine cover.";
  const outfit = await evaluatePrompt(protectedImage, outfitPrompt);
  check(
    "decision is REQUEST_PERMISSION",
    outfit.body.decision === "REQUEST_PERMISSION",
    outfit.body.evaluation?.detail,
  );
  check(
    "likeness editing identified",
    outfit.body.intent?.operations?.includes("likeness_editing") === true,
    outfit.body.intent?.operations?.join(", "),
  );

  const created = await postJson("/api/requests", {
    passportId: PASSPORT,
    requesterId: "bob",
    prompt: outfitPrompt,
    operations: outfit.body.evaluation.pendingOperations,
    durationSeconds: 3600,
  });
  check("request reaches the rights holder", created.status === 200, created.body.request?.id);

  const inbox = await (
    await fetch(`${BASE}/api/requests?ownerId=alice`, { cache: "no-store" })
  ).json();
  check(
    "request appears on Alice's desk as pending",
    inbox.requests.some(
      (r: { id: string; status: string }) =>
        r.id === created.body.request.id && r.status === "pending",
    ),
  );

  // ---------------------------------------------------------------- 5
  step("5. Alice approves");
  const decision = await postJson(
    `/api/requests/${created.body.request.id}/decision`,
    { decision: "approve", durationSeconds: 3600 },
  );
  check("permit issued", decision.status === 200 && Boolean(decision.body.permit),
    decision.body.permit?.permit_id);
  check("permit is signed and verifies", decision.body.permit?.signature_valid === true);
  check(
    "permit is scoped to what was asked",
    JSON.stringify(decision.body.permit?.allowed_operations) ===
      JSON.stringify(outfit.body.evaluation.pendingOperations),
    decision.body.permit?.allowed_operations?.join(", "),
  );
  check(
    "permit records what it does not authorise",
    decision.body.permit?.context?.political_endorsement === false,
  );

  const polled = await (
    await fetch(`${BASE}/api/requests/${created.body.request.id}`, { cache: "no-store" })
  ).json();
  check(
    "requester's poll sees the approval",
    polled.request.status === "approved" && polled.permit?.status === "active",
  );

  // ---------------------------------------------------------------- 6
  step("6. The edit unlocks");
  const unlocked = await evaluatePrompt(protectedImage, outfitPrompt);
  check("decision is now ALLOW", unlocked.body.decision === "ALLOW",
    unlocked.body.evaluation?.detail);
  check(
    "allowed via the permit, not a policy change",
    unlocked.body.evaluation?.verdicts?.some(
      (v: { satisfiedByPermit: boolean }) => v.satisfiedByPermit,
    ) === true,
  );

  const genForm = new FormData();
  genForm.append("image", fileFrom(protectedImage, "p.png", "image/png"));
  genForm.append("prompt", outfitPrompt);
  genForm.append("requesterId", "bob");
  const generated = await postForm("/api/editor/generate", genForm);
  check("edit runs", generated.status === 200 && generated.body.ok === true);
  check(
    "output is re-protected with the same passport",
    generated.body.reprotected === true,
  );

  if (generated.body.output) {
    const out = Buffer.from(generated.body.output, "base64");
    await writeFile(path.join(tmpdir(), "ai-passport-edit.png"), out);
    const outForm = new FormData();
    outForm.append("image", fileFrom(out, "out.png", "image/png"));
    const outScan = await postForm("/api/inspect", outForm);
    check(
      "the edited output still resolves to the same passport",
      outScan.body.passport?.passport_id === PASSPORT,
    );
  }

  const denied = await evaluatePrompt(
    protectedImage,
    "Make this person endorse Candidate X",
  );
  check(
    "the permit does not unlock the denied operation",
    denied.body.decision === "DENY",
  );

  // ---------------------------------------------------------------- 7
  step("7. Alice revokes");
  const revoked = await postJson(
    `/api/permits/${decision.body.permit.permit_id}/revoke`,
    {},
  );
  check("permit revoked", revoked.body.permit?.status === "revoked");

  const afterRevoke = await evaluatePrompt(protectedImage, outfitPrompt);
  check(
    "the edit locks again at the next check",
    afterRevoke.body.decision === "REQUEST_PERMISSION",
    afterRevoke.body.evaluation?.permitRejectedReason,
  );

  const genAfterRevoke = new FormData();
  genAfterRevoke.append("image", fileFrom(protectedImage, "p.png", "image/png"));
  genAfterRevoke.append("prompt", outfitPrompt);
  genAfterRevoke.append("requesterId", "bob");
  const blockedAfter = await postForm("/api/editor/generate", genAfterRevoke);
  check("generation blocked after revocation", blockedAfter.status === 403);

  // ---------------------------------------------------------------- 8
  step("8. Alice changes her mind about the standing rules");
  const policyUpdate = await postJson(`/api/passports/${PASSPORT}/policy`, {
    policy: { ...POLICY, likeness_editing: "allow" },
  });
  check(
    "policy version incremented and re-signed",
    policyUpdate.body.passport?.policy_version === 2 &&
      policyUpdate.body.passport?.signature_valid === true,
  );

  const afterPolicy = await evaluatePrompt(
    protectedImage,
    "Make her wear a red jacket",
  );
  check(
    "the same distributed file now resolves to the new rules",
    afterPolicy.body.decision === "ALLOW",
    "no re-download, no re-watermarking",
  );

  await postJson(`/api/passports/${PASSPORT}/policy`, { policy: POLICY });

  // ---------------------------------------------------------------- 9
  step("9. The receipt trail");
  const receipts = await (
    await fetch(`${BASE}/api/receipts?passportId=${PASSPORT}&limit=100`, {
      cache: "no-store",
    })
  ).json();
  const kinds = new Set(receipts.receipts.map((r: { kind: string }) => r.kind));
  for (const expected of [
    "passport_created",
    "image_protected",
    "passport_detected",
    "edit_evaluated",
    "permission_requested",
    "permission_approved",
    "permit_issued",
    "edit_performed",
    "permit_revoked",
    "generation_blocked",
    "policy_updated",
  ]) {
    check(`receipt recorded: ${expected}`, kinds.has(expected));
  }

  console.log(`\n${pass} passed, ${fail} failed\n`);
  if (fail > 0) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
