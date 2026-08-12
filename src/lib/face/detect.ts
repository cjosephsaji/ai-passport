/**
 * Face detection — a Viola–Jones cascade evaluator in TypeScript.
 *
 * The Passport belongs to a *person*, not to `family-photo.jpg`, so the creator
 * has to be able to point at which person in the picture they are claiming.
 * This finds candidate faces so they have something to point at.
 *
 * Runs entirely offline against a bundled OpenCV cascade (`cascade.json`,
 * converted by `scripts/build-cascade.py`). No model download, no CDN, nothing
 * that can be unavailable during a demo.
 *
 * It is a 2001 algorithm and behaves like one: good on front-facing,
 * reasonably lit faces, weaker on profiles, tilted heads, and small faces.
 * That is why manual box selection is always offered alongside it rather than
 * as an error path — the creator has the final say about who they are.
 */

import sharp from "sharp";
import cascadeData from "./cascade.json";

interface Cascade {
  width: number;
  height: number;
  /** features[i] = list of [x, y, w, h, weight] in window coordinates. */
  features: number[][][];
  /** stages[i] = { t: stage threshold, n: [featureIdx, threshold, left, right] }. */
  stages: Array<{ t: number; n: number[][] }>;
}

const CASCADE = cascadeData as Cascade;

export interface FaceBox {
  x: number;
  y: number;
  width: number;
  height: number;
  /** How many overlapping detections agreed. More agreement, more likely real. */
  neighbors: number;
  confidence: number;
}

export interface DetectOptions {
  /** Window growth per octave. Smaller finds more, costs more. */
  scaleFactor?: number;
  /** Detections must be corroborated this many times to survive. */
  minNeighbors?: number;
  /** Ignore faces smaller than this fraction of the image's short side. */
  minSizeRatio?: number;
  /** Analysis width. Detection cost is quadratic in this, so it is capped. */
  workingWidth?: number;
}

/**
 * Detect faces in an image buffer. Boxes are returned in the coordinate space
 * of the *original* image, so they can be handed straight to the watermark
 * encoder's region boost.
 */
export async function detectFaces(
  input: Buffer,
  options: DetectOptions = {},
): Promise<{ faces: FaceBox[]; width: number; height: number; ms: number }> {
  const scaleFactor = options.scaleFactor ?? 1.1;
  const minNeighbors = options.minNeighbors ?? 3;
  const minSizeRatio = options.minSizeRatio ?? 0.06;
  const workingWidth = options.workingWidth ?? 1024;

  const started = Date.now();

  const meta = await sharp(input, { failOn: "none" }).rotate().metadata();
  const fullWidth = meta.width ?? 0;
  const fullHeight = meta.height ?? 0;
  if (!fullWidth || !fullHeight) {
    return { faces: [], width: 0, height: 0, ms: Date.now() - started };
  }

  // Work small. A 4000px photo has no more faces than its 640px version, and
  // the scan is quadratic in dimension.
  const analysisWidth = Math.min(workingWidth, fullWidth);
  const ratio = fullWidth / analysisWidth;

  const { data, info } = await sharp(input, { failOn: "none" })
    .rotate()
    .resize(analysisWidth, null, { withoutEnlargement: true })
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const w = info.width;
  const h = info.height;
  const { sum, sqsum } = integralImages(data, w, h);

  const minSize = Math.max(
    CASCADE.width,
    Math.round(Math.min(w, h) * minSizeRatio),
  );

  const candidates: FaceBox[] = [];
  const startScale = minSize / CASCADE.width;

  for (
    let scale = startScale;
    CASCADE.width * scale <= w && CASCADE.height * scale <= h;
    scale *= scaleFactor
  ) {
    const winW = Math.floor(CASCADE.width * scale);
    const winH = Math.floor(CASCADE.height * scale);
    const step = Math.max(1, Math.floor(scale * 1.5));
    const invArea = 1 / (winW * winH);
    const scaled = scaleFeatures(scale);

    for (let y = 0; y + winH < h; y += step) {
      for (let x = 0; x + winW < w; x += step) {
        if (passesCascade(sum, sqsum, w, x, y, winW, winH, invArea, scaled)) {
          candidates.push({
            x,
            y,
            width: winW,
            height: winH,
            neighbors: 1,
            confidence: 0,
          });
        }
      }
    }
  }

  const grouped = groupRectangles(candidates, minNeighbors);

  const faces = grouped
    .map((f) => ({
      x: Math.round(f.x * ratio),
      y: Math.round(f.y * ratio),
      width: Math.round(f.width * ratio),
      height: Math.round(f.height * ratio),
      neighbors: f.neighbors,
      // Agreement count is the only real evidence we have. Report it as a
      // bounded confidence rather than inventing a probability.
      confidence: Number(Math.min(0.97, 0.45 + f.neighbors * 0.06).toFixed(2)),
    }))
    .sort((a, b) => b.width * b.height - a.width * a.height);

  return { faces, width: fullWidth, height: fullHeight, ms: Date.now() - started };
}

// ---------------------------------------------------------------------------
// Integral images
// ---------------------------------------------------------------------------

function integralImages(gray: Buffer, w: number, h: number) {
  const stride = w + 1;
  const sum = new Float64Array(stride * (h + 1));
  const sqsum = new Float64Array(stride * (h + 1));
  for (let y = 0; y < h; y++) {
    let rowSum = 0;
    let rowSqSum = 0;
    for (let x = 0; x < w; x++) {
      const v = gray[y * w + x];
      rowSum += v;
      rowSqSum += v * v;
      const i = (y + 1) * stride + (x + 1);
      sum[i] = sum[i - stride] + rowSum;
      sqsum[i] = sqsum[i - stride] + rowSqSum;
    }
  }
  return { sum, sqsum };
}

/** Sum of a rectangle, in four lookups — the whole point of the integral image. */
function boxSum(
  ii: Float64Array,
  stride: number,
  x: number,
  y: number,
  w: number,
  h: number,
): number {
  const a = y * stride + x;
  const b = a + w;
  const c = a + h * stride;
  const d = c + w;
  return ii[d] - ii[b] - ii[c] + ii[a];
}

// ---------------------------------------------------------------------------
// Cascade evaluation
// ---------------------------------------------------------------------------

type ScaledFeature = Int32Array[];

/**
 * Scaling the feature rectangles once per scale rather than once per window is
 * the difference between this finishing in a moment and taking a minute.
 */
const scaleCache = new Map<number, ScaledFeature[]>();

function scaleFeatures(scale: number): ScaledFeature[] {
  const key = Math.round(scale * 1000);
  const cached = scaleCache.get(key);
  if (cached) return cached;

  const out: ScaledFeature[] = CASCADE.features.map((rects) =>
    rects.map((r) => {
      const arr = new Int32Array(5);
      arr[0] = Math.round(r[0] * scale);
      arr[1] = Math.round(r[1] * scale);
      arr[2] = Math.round(r[2] * scale);
      arr[3] = Math.round(r[3] * scale);
      arr[4] = Math.round(r[4] * 4096); // fixed point, avoids a float array
      return arr;
    }),
  );

  // Unbounded caching would leak across differently-sized uploads.
  if (scaleCache.size > 200) scaleCache.clear();
  scaleCache.set(key, out);
  return out;
}

function passesCascade(
  sum: Float64Array,
  sqsum: Float64Array,
  w: number,
  x: number,
  y: number,
  winW: number,
  winH: number,
  invArea: number,
  scaled: ScaledFeature[],
): boolean {
  const stride = w + 1;

  // Contrast normalisation: the cascade was trained on variance-normalised
  // windows, so a face in shadow and a face in sunlight look the same to it.
  const total = boxSum(sum, stride, x, y, winW, winH);
  const totalSq = boxSum(sqsum, stride, x, y, winW, winH);
  const mean = total * invArea;
  const variance = totalSq * invArea - mean * mean;
  const stdDev = variance > 1 ? Math.sqrt(variance) : 1;

  for (const stage of CASCADE.stages) {
    let stageSum = 0;
    for (const node of stage.n) {
      const rects = scaled[node[0]];
      let rectSum = 0;
      for (let i = 0; i < rects.length; i++) {
        const r = rects[i];
        if (r[2] === 0 || r[3] === 0) continue;
        rectSum += boxSum(sum, stride, x + r[0], y + r[1], r[2], r[3]) * (r[4] / 4096);
      }
      stageSum += rectSum * invArea < node[1] * stdDev ? node[2] : node[3];
    }
    // Early rejection is what makes this tractable: the vast majority of
    // windows are discarded by the first two stages.
    if (stageSum < stage.t) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Grouping
// ---------------------------------------------------------------------------

/**
 * A real face fires the detector at several nearby positions and scales; a
 * false positive usually fires once. Cluster the overlapping hits, then throw
 * away clusters too small to be believed.
 */
function groupRectangles(rects: FaceBox[], minNeighbors: number): FaceBox[] {
  if (rects.length === 0) return [];

  const clusters: FaceBox[][] = [];

  for (const r of rects) {
    let placed = false;
    for (const cluster of clusters) {
      if (similar(r, cluster[0])) {
        cluster.push(r);
        placed = true;
        break;
      }
    }
    if (!placed) clusters.push([r]);
  }

  return clusters
    .filter((c) => c.length >= minNeighbors)
    .map((c) => {
      const n = c.length;
      const avg = c.reduce(
        (acc, r) => ({
          x: acc.x + r.x,
          y: acc.y + r.y,
          width: acc.width + r.width,
          height: acc.height + r.height,
        }),
        { x: 0, y: 0, width: 0, height: 0 },
      );
      return {
        x: Math.round(avg.x / n),
        y: Math.round(avg.y / n),
        width: Math.round(avg.width / n),
        height: Math.round(avg.height / n),
        neighbors: n,
        confidence: 0,
      };
    })
    .filter((face, i, all) =>
      // Drop a box wholly contained in a larger surviving box — that is the
      // same face detected twice, not two people.
      all.every((other, j) => j === i || !contains(other, face)),
    );
}

function similar(a: FaceBox, b: FaceBox): boolean {
  const tolerance = (a.width + b.width) * 0.2;
  return (
    Math.abs(a.x - b.x) <= tolerance &&
    Math.abs(a.y - b.y) <= tolerance &&
    Math.abs(a.x + a.width - (b.x + b.width)) <= tolerance &&
    Math.abs(a.y + a.height - (b.y + b.height)) <= tolerance
  );
}

function contains(outer: FaceBox, inner: FaceBox): boolean {
  if (outer.width * outer.height <= inner.width * inner.height) return false;
  const cx = inner.x + inner.width / 2;
  const cy = inner.y + inner.height / 2;
  return (
    cx > outer.x &&
    cx < outer.x + outer.width &&
    cy > outer.y &&
    cy < outer.y + outer.height
  );
}
