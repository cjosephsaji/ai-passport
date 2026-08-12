/**
 * Put the registry into the state the demo starts from.
 *
 * Creates Alice's passport P-A7F291 over a photograph you supply, with the
 * policy from the scenario, and writes the protected file where you can grab
 * it. Run it before presenting so the first thing anyone sees is a working
 * document rather than an empty desk.
 *
 * Usage:
 *   npm run seed -- path/to/photo.jpg
 *
 * Bring your own photograph — one with a clear, front-facing face works best.
 * Nothing is bundled, because shipping a stock face with a consent demo would
 * be a poor joke.
 */
import { writeFile } from "node:fs/promises";
import { readFile } from "node:fs/promises";
import path from "node:path";

const BASE = process.env.BASE_URL || "http://localhost:3000";

const POLICY = {
  likeness_editing: "permission_required",
  commercial_use: "permission_required",
  political_endorsement: "deny",
  adult_or_sexual_content: "deny",
  ai_training: "deny",
  face_cloning: "deny",
  normal_repost: "allow",
};

async function main() {
  const photo = process.argv[2];
  if (!photo) {
    console.error(
      "\nUsage: npm run seed -- path/to/photo.jpg\n\n" +
        "Use a photograph with a clear face. Nothing is bundled with this\n" +
        "prototype — use one you have the right to use.\n",
    );
    process.exit(1);
  }

  const buffer = await readFile(photo);
  console.log(`\nSeeding ${BASE} with ${path.basename(photo)}…\n`);

  // Ask the detector where the faces are, so the watermark can be reinforced
  // around the person rather than only spread across the frame.
  const detectForm = new FormData();
  detectForm.append(
    "image",
    new File([new Uint8Array(buffer)], path.basename(photo), {
      type: "image/jpeg",
    }),
  );
  const detected = (await (
    await fetch(`${BASE}/api/detect-faces`, { method: "POST", body: detectForm })
  ).json()) as {
    faces?: Array<{ x: number; y: number; width: number; height: number }>;
  };
  const face = detected.faces?.[0] ?? null;
  console.log(
    face
      ? `  Face found at ${face.x},${face.y} (${face.width}x${face.height})`
      : "  No face detected — the watermark will be spread evenly instead.",
  );

  const form = new FormData();
  form.append(
    "image",
    new File([new Uint8Array(buffer)], path.basename(photo), {
      type: "image/jpeg",
    }),
  );
  form.append("subjectLabel", "Alice Moreau");
  form.append("ownerId", "alice");
  form.append("passportId", "P-A7F291");
  form.append("policy", JSON.stringify(POLICY));
  if (face) form.append("bbox", JSON.stringify(face));

  const res = await fetch(`${BASE}/api/protect`, { method: "POST", body: form });
  const data = (await res.json()) as {
    error?: string;
    passport?: { passport_id: string };
    asset?: { download_url: string };
    watermark?: { redundancy: number; psnr: number; confidence: number };
  };

  if (!res.ok || !data.passport) {
    console.error(`\n  Failed: ${data.error ?? res.status}\n`);
    console.error(
      "  If the passport id is already taken, reset first: npm run reset\n",
    );
    process.exit(1);
  }

  const out = path.join(process.cwd(), "protected-demo.png");
  const file = Buffer.from(
    await (await fetch(`${BASE}${data.asset!.download_url}`)).arrayBuffer(),
  );
  await writeFile(out, file);

  console.log(`  Passport ${data.passport.passport_id} issued`);
  console.log(
    `  Watermark: ${data.watermark!.redundancy} redundant copies, ` +
      `PSNR ${data.watermark!.psnr.toFixed(1)} dB, verified at ${data.watermark!.confidence}`,
  );
  console.log(`  Protected image written to ${out}\n`);
  console.log("  Next: open /editor and drop that file in.\n");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
