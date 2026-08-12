/**
 * Watermark transport test harness.
 *
 * Run: npx tsx scripts/test-watermark.ts
 *
 * The point of this file is to keep us honest. Every robustness claim the UI
 * makes has to be a line of output here, and the false-positive test matters
 * more than any of the survival tests.
 */
import sharp from "sharp";
import { encodePassport, decodePassport } from "../src/lib/watermark/codec";

const PASSPORT = "P-A7F291";

async function syntheticPhoto(width = 1024, height = 768): Promise<Buffer> {
  // Something with real structure: smooth gradients (where a watermark is
  // hardest to hide), flat blocks, and fine texture.
  const channels = 3;
  const data = Buffer.allocUnsafe(width * height * channels);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * channels;
      const sky = y < height * 0.45;
      const grad = 1 - y / height;
      let r: number, g: number, b: number;
      if (sky) {
        r = 120 + 90 * grad;
        g = 150 + 80 * grad;
        b = 200 + 45 * grad;
      } else {
        const t = Math.sin(x * 0.05) * Math.cos(y * 0.07);
        r = 90 + 40 * t + 30 * Math.sin(x * 0.3);
        g = 80 + 35 * t + 25 * Math.cos(y * 0.31);
        b = 70 + 30 * t;
      }
      // A face-ish oval so the region-boost path has something to aim at.
      const dx = (x - width * 0.42) / (width * 0.09);
      const dy = (y - height * 0.4) / (height * 0.14);
      if (dx * dx + dy * dy < 1) {
        r = 215 + 12 * Math.sin(x * 0.4);
        g = 178 + 10 * Math.cos(y * 0.4);
        b = 150;
      }
      const n = (Math.random() - 0.5) * 6;
      data[p] = clamp(r + n);
      data[p + 1] = clamp(g + n);
      data[p + 2] = clamp(b + n);
    }
  }
  return sharp(data, { raw: { width, height, channels } }).png().toBuffer();
}

const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

let passed = 0;
let failed = 0;

async function check(
  name: string,
  buffer: Buffer,
  expect: "detect" | "miss",
  options: Parameters<typeof decodePassport>[1] = { searchRotations: true },
) {
  const t0 = Date.now();
  const res = await decodePassport(buffer, options);
  const ms = Date.now() - t0;
  const ok =
    expect === "detect"
      ? res.detected && res.passport_id === PASSPORT
      : !res.detected;
  if (ok) passed++;
  else failed++;
  const id = res.passport_id ?? "—";
  const shift = res.detail.recoveredFromShift ? " (recovered from shift)" : "";
  console.log(
    `  ${ok ? "PASS" : "FAIL"}  ${name.padEnd(34)} ${
      res.detected ? `${id} conf=${res.confidence}` : "no passport"
    }${shift}  [${ms}ms]`,
  );
  return res;
}

async function main() {
  console.log("\nAI Passport — watermark transport tests\n");

  const original = await syntheticPhoto();
  const t0 = Date.now();
  const enc = await encodePassport(original, PASSPORT, {
    region: { x: 330, y: 200, width: 190, height: 220 },
  });
  console.log(
    `Encoded in ${Date.now() - t0}ms — ${enc.width}x${enc.height}, ` +
      `${enc.redundancy} redundant copies, PSNR ${enc.psnr.toFixed(2)} dB\n`,
  );

  console.log("Survival:");
  await check("PNG round trip", enc.png, "detect");

  for (const q of [95, 90, 80, 70, 60, 50]) {
    const jpg = await sharp(enc.png).jpeg({ quality: q }).toBuffer();
    await check(`JPEG quality ${q}`, jpg, "detect");
  }

  const webp = await sharp(enc.png).webp({ quality: 85 }).toBuffer();
  await check("WebP quality 85", webp, "detect");

  const stripped = await sharp(enc.png).png().toBuffer();
  await check("metadata stripped / re-saved", stripped, "detect");

  // Unaligned crop — the whole reason for the phase search.
  const cropped = await sharp(enc.png)
    .extract({ left: 137, top: 93, width: 640, height: 480 })
    .png()
    .toBuffer();
  await check("crop 640x480 @ (137,93)", cropped, "detect");

  const tightCrop = await sharp(enc.png)
    .extract({ left: 291, top: 155, width: 320, height: 320 })
    .png()
    .toBuffer();
  await check("tight crop on face 320x320", tightCrop, "detect");

  const bright = await sharp(enc.png).modulate({ brightness: 1.12 }).png().toBuffer();
  await check("brightness +12%", bright, "detect");

  const noisy = await sharp(enc.png).blur(0.4).png().toBuffer();
  await check("slight blur (sigma 0.4)", noisy, "detect");

  console.log("\nMust NOT detect (false positives are the dangerous failure):");
  await check("unwatermarked original", original, "miss");
  const otherPhoto = await syntheticPhoto(800, 600);
  await check("different unwatermarked photo", otherPhoto, "miss");
  const solid = await sharp({
    create: { width: 640, height: 480, channels: 3, background: "#8899aa" },
  })
    .png()
    .toBuffer();
  await check("flat colour image", solid, "miss");

  console.log("\nRe-orientation (right angles and mirrors are lossless, so exact):");
  for (const angle of [90, 180, 270] as const) {
    const rot = await sharp(enc.png).rotate(angle).png().toBuffer();
    const r = await decodePassport(rot, { searchRotations: true });
    check(`rotated ${angle} degrees`, rot, "detect");
    void r;
  }
  const mirrored = await sharp(enc.png).flop().png().toBuffer();
  await check("mirrored", mirrored, "detect");
  const mirroredRot = await sharp(enc.png).flop().rotate(90).png().toBuffer();
  await check("mirrored and rotated 90 degrees", mirroredRot, "detect");

  console.log("\nHand tilts (deep rotation scan):");
  for (const angle of [1, -3, 5]) {
    const tilted = await sharp(enc.png)
      .rotate(angle, { background: "#000" })
      .png()
      .toBuffer();
    const t = Date.now();
    const res = await decodePassport(tilted, { deepRotation: true });
    const ok = res.detected && res.passport_id === PASSPORT;
    if (ok) passed++;
    else failed++;
    console.log(
      `  ${ok ? "PASS" : "FAIL"}  ${`tilted ${angle} degrees`.padEnd(34)} ` +
        `${res.detected ? `${res.passport_id} conf=${res.confidence}` : "no passport"}` +
        `  [${Date.now() - t}ms]`,
    );
  }

  console.log("\nDeep scan (opt-in, undoes a guessed rescale):");
  for (const w of [512, 819, 768]) {
    const resized = await sharp(enc.png).resize(w).png().toBuffer();
    const shallow = await decodePassport(resized);
    const t = Date.now();
    const deep = await decodePassport(resized, { searchScales: true });
    console.log(
      `  rescale to ${w}px wide: fast=${shallow.detected ? "hit" : "miss"} ` +
        `deep=${deep.detected ? `${deep.passport_id} (undid x${deep.detail.recoveredFromScale})` : "miss"} [${Date.now() - t}ms]`,
    );
  }

  console.log("\nAdversarial — every search enabled, must still find nothing:");
  await check(
    "random noise, all searches on",
    await sharp(
      Buffer.from(
        Array.from({ length: 800 * 600 * 3 }, () => Math.floor(Math.random() * 256)),
      ),
      { raw: { width: 800, height: 600, channels: 3 } },
    )
      .png()
      .toBuffer(),
    "miss",
    { deepRotation: true, searchScales: true },
  );

  console.log(`\n${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
