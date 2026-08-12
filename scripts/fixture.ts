/**
 * A test photograph, generated rather than bundled.
 *
 * The tests need a picture with a face in it, and this project deliberately
 * ships no photographs — a consent demo has no business carrying someone's
 * likeness around in its repository. So the fixture is synthesised: gradients
 * and texture for the watermark to hide in, and face-shaped regions the
 * detector can find.
 *
 * Pass a path to any test script to use a real photograph instead.
 */
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";

const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

/**
 * Draw a face-like oval: a lighter region with shading and two dark eye spots.
 * Crude, but it is the pattern of light and dark a Haar cascade responds to.
 */
function drawFace(
  data: Buffer,
  width: number,
  channels: number,
  cx: number,
  cy: number,
  radius: number,
) {
  const rx = radius;
  const ry = radius * 1.28;
  for (let y = Math.round(cy - ry); y < cy + ry; y++) {
    for (let x = Math.round(cx - rx); x < cx + rx; x++) {
      const nx = (x - cx) / rx;
      const ny = (y - cy) / ry;
      if (nx * nx + ny * ny > 1) continue;
      const p = (y * width + x) * channels;

      // Forehead brighter than chin — the cascade keys on vertical gradient.
      const shade = 214 - ny * 26;
      data[p] = clamp(shade);
      data[p + 1] = clamp(shade - 36);
      data[p + 2] = clamp(shade - 62);

      // Eyes: the single strongest Haar feature is dark eyes over light cheeks.
      for (const ex of [-0.36, 0.36]) {
        const dx = (nx - ex) / 0.17;
        const dy = (ny + 0.22) / 0.1;
        if (dx * dx + dy * dy < 1) {
          data[p] = 54;
          data[p + 1] = 44;
          data[p + 2] = 42;
        }
      }

      // Mouth.
      const mx = nx / 0.34;
      const my = (ny - 0.42) / 0.075;
      if (mx * mx + my * my < 1) {
        data[p] = 132;
        data[p + 1] = 74;
        data[p + 2] = 74;
      }
    }
  }
}

export interface Fixture {
  path: string;
  buffer: Buffer;
  /** Where the largest face sits, for the watermark region-boost tests. */
  face: { x: number; y: number; width: number; height: number };
  synthetic: boolean;
}

/**
 * Return a usable test image. If `supplied` is a path, that file is used as-is;
 * otherwise a synthetic photograph is written to a temporary directory.
 */
export async function testImage(supplied?: string): Promise<Fixture> {
  if (supplied) {
    const buffer = await sharp(supplied).toBuffer();
    const meta = await sharp(buffer).metadata();
    const w = meta.width ?? 900;
    const h = meta.height ?? 700;
    return {
      path: supplied,
      buffer,
      // Centre-ish box: good enough for a region boost on an arbitrary photo.
      face: {
        x: Math.round(w * 0.35),
        y: Math.round(h * 0.25),
        width: Math.round(w * 0.3),
        height: Math.round(h * 0.3),
      },
      synthetic: false,
    };
  }

  const width = 1000;
  const height = 750;
  const channels = 3;
  const data = Buffer.allocUnsafe(width * height * channels);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * channels;
      const sky = y < height * 0.4;
      const grad = 1 - y / height;
      const t = Math.sin(x * 0.045) * Math.cos(y * 0.06);
      const noise = (Math.random() - 0.5) * 7;

      if (sky) {
        data[p] = clamp(118 + 88 * grad + noise);
        data[p + 1] = clamp(148 + 78 * grad + noise);
        data[p + 2] = clamp(196 + 44 * grad + noise);
      } else {
        data[p] = clamp(92 + 40 * t + 28 * Math.sin(x * 0.28) + noise);
        data[p + 1] = clamp(82 + 34 * t + 24 * Math.cos(y * 0.3) + noise);
        data[p + 2] = clamp(72 + 30 * t + noise);
      }
    }
  }

  // Three "people", so face selection has something to choose between.
  const face = { x: 148, y: 214, width: 172, height: 220 };
  drawFace(data, width, channels, 234, 324, 86);
  drawFace(data, width, channels, 520, 352, 66);
  drawFace(data, width, channels, 780, 336, 74);

  const buffer = await sharp(data, { raw: { width, height, channels } })
    .png()
    .toBuffer();

  const dir = await mkdtemp(path.join(tmpdir(), "ai-passport-"));
  const file = path.join(dir, "fixture.png");
  await writeFile(file, buffer);

  return { path: file, buffer, face, synthetic: true };
}

/** A scratch directory for test artefacts, outside the repository. */
export async function scratchDir(name: string): Promise<string> {
  return mkdtemp(path.join(tmpdir(), `ai-passport-${name}-`));
}
