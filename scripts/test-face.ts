/**
 * Face detector test. Draws boxes so the result can be eyeballed, not just
 * counted.
 *
 * Run: npx tsx scripts/test-face.ts <image.jpg> [more.jpg ...]
 */
import sharp from "sharp";
import path from "node:path";
import { detectFaces, type FaceBox } from "../src/lib/face/detect";

async function annotate(input: Buffer, faces: FaceBox[], out: string) {
  const { width, height } = await sharp(input).metadata();
  const boxes = faces
    .map(
      (f) =>
        `<rect x="${f.x}" y="${f.y}" width="${f.width}" height="${f.height}" ` +
        `fill="none" stroke="#22d3ee" stroke-width="3"/>` +
        `<text x="${f.x}" y="${Math.max(14, f.y - 6)}" fill="#22d3ee" ` +
        `font-family="monospace" font-size="14">${f.confidence} (${f.neighbors})</text>`,
    )
    .join("");
  const svg = `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">${boxes}</svg>`;
  await sharp(input)
    .composite([{ input: Buffer.from(svg), top: 0, left: 0 }])
    .png()
    .toFile(out);
}

async function main() {
  const files = process.argv.slice(2);
  if (files.length === 0) {
    console.error("usage: tsx scripts/test-face.ts <image> [image ...]");
    process.exit(1);
  }

  console.log("\nAI Passport — face detection\n");

  for (const file of files) {
    const buf = await sharp(file).toBuffer();
    const { faces, width, height, ms } = await detectFaces(buf);
    console.log(
      `${path.basename(file).padEnd(26)} ${String(width).padStart(4)}x${String(height).padEnd(4)}  ` +
        `${faces.length} face(s)  [${ms}ms]`,
    );
    for (const f of faces) {
      console.log(
        `    box ${String(f.x).padStart(4)},${String(f.y).padStart(4)} ` +
          `${f.width}x${f.height}  agreement=${f.neighbors} confidence=${f.confidence}`,
      );
    }
    const out = path.join(
      path.dirname(file),
      path.basename(file, path.extname(file)) + ".detected.png",
    );
    await annotate(buf, faces, out);
    console.log(`    annotated → ${out}\n`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
