/**
 * AI Passport — invisible pixel transport.
 *
 * This carries the passport locator in the *visual content*, not in EXIF.
 * Strip the metadata, re-save the file, screenshot it into a new PNG — the
 * locator is still in the luminance channel.
 *
 * Method: a frequency-domain (DCT) watermark in the spirit of Koch & Zhang.
 * The luma plane is cut into 8x8 blocks. Each block carries one bit, encoded
 * as the *sign of the difference* between two mid-frequency DCT coefficients,
 * (3,4) and (4,3). Those two sit at nearly identical positions in the JPEG
 * luminance quantisation table, so JPEG compression tends to damage both
 * equally and the sign of their difference survives.
 *
 * Redundancy: the 48-bit payload is tiled across the image in 6x8 block
 * superblocks, so a 1024x768 image carries ~256 independent copies. Decoding
 * is a confidence-weighted majority vote, and a CRC decides whether the
 * result is real. Nothing here ever reports a detection it cannot check.
 *
 * Two useful consequences of tiling rather than concatenating:
 *   - losing a region of the image costs votes, not the identifier;
 *   - a *crop* only shifts the tile phase, and there are just 48 phases,
 *     so the decoder can search them all and let the CRC pick the winner.
 *
 * Geometry is handled by search rather than by invariance: crop shifts the
 * grid, rescale changes its pitch, rotation turns it. Each is undone by trying
 * candidates and letting the checksum plus a vote-agreement floor decide. That
 * covers crops, right angles, mirrors, moderate rescales and hand tilts.
 *
 * Honest scope: this is a prototype watermark transport. Heavy blur, large
 * rotations combined with heavy compression, and generative reconstruction all
 * destroy it, and anyone who knows the scheme can strip it. A production system
 * would embed in a rotation- and scale-invariant domain instead of searching.
 * See `LIMITATIONS` in src/lib/limitations.ts.
 */

import sharp from "sharp";
import {
  PAYLOAD_BITS,
  PAYLOAD_BYTES,
  TILE_COLS,
  TILE_ROWS,
  bitsToBytes,
  encodeBits,
  unpackPayload,
} from "./payload";

/**
 * The bit is written twice, into two coefficient pairs in different frequency
 * bands. Each pair is chosen so its two coefficients sit at near-identical
 * positions in the JPEG luminance quantisation table — compression then damages
 * both members of a pair equally and the *sign of their difference* survives.
 *
 *   pair A — (2,3)/(3,2), q-steps 24/22: coarse, survives aggressive JPEG
 *   pair B — (3,4)/(4,3), q-steps 51/56: finer, less visible, dies sooner
 *
 * At high quality both bands vote. At low quality the high band quantises to
 * zero, which contributes zero weight rather than noise, so the low band simply
 * carries the payload alone. Two bands for the cost of ~1.5 dB of PSNR.
 */
const PAIRS: ReadonlyArray<readonly [number, number, number, number]> = [
  [2, 3, 3, 2],
  [3, 4, 4, 3],
];

/** Baseline coefficient separation to force, in DCT units. */
const DEFAULT_STRENGTH = 22;

/** Extra strength inside the protected person's region. */
const REGION_BOOST = 1.45;

const BLOCK = 8;

// ---------------------------------------------------------------------------
// DCT basis
// ---------------------------------------------------------------------------

/** cosTable[u][x] = cos((2x+1) u pi / 16) */
const COS: number[][] = Array.from({ length: BLOCK }, (_, u) =>
  Array.from({ length: BLOCK }, (_, x) =>
    Math.cos(((2 * x + 1) * u * Math.PI) / (2 * BLOCK)),
  ),
);

const C = (u: number) => (u === 0 ? Math.SQRT1_2 : 1);

/**
 * We only ever touch two coefficients, so there is no reason to run a full
 * 8x8 DCT. Project the block onto a single basis function instead.
 */
function coefficient(
  plane: Float32Array,
  stride: number,
  bx: number,
  by: number,
  u: number,
  v: number,
): number {
  let sum = 0;
  const cu = COS[u];
  const cv = COS[v];
  for (let y = 0; y < BLOCK; y++) {
    const row = (by + y) * stride + bx;
    const cvy = cv[y];
    let inner = 0;
    for (let x = 0; x < BLOCK; x++) {
      inner += plane[row + x] * cu[x];
    }
    sum += inner * cvy;
  }
  return 0.25 * C(u) * C(v) * sum;
}

/**
 * Add `delta` to one DCT coefficient by adding its basis function back into
 * the pixels. The DCT is orthonormal, so this is exact — no inverse transform
 * of the whole block required.
 */
function addBasis(
  plane: Float32Array,
  stride: number,
  bx: number,
  by: number,
  u: number,
  v: number,
  delta: number,
) {
  const scale = 0.25 * C(u) * C(v) * delta;
  const cu = COS[u];
  const cv = COS[v];
  for (let y = 0; y < BLOCK; y++) {
    const row = (by + y) * stride + bx;
    const cy = cv[y] * scale;
    for (let x = 0; x < BLOCK; x++) {
      plane[row + x] += cu[x] * cy;
    }
  }
}

function blockStdDev(
  plane: Float32Array,
  stride: number,
  bx: number,
  by: number,
): number {
  let sum = 0;
  let sumSq = 0;
  for (let y = 0; y < BLOCK; y++) {
    const row = (by + y) * stride + bx;
    for (let x = 0; x < BLOCK; x++) {
      const v = plane[row + x];
      sum += v;
      sumSq += v * v;
    }
  }
  const n = BLOCK * BLOCK;
  const mean = sum / n;
  return Math.sqrt(Math.max(0, sumSq / n - mean * mean));
}

// ---------------------------------------------------------------------------
// Colour
// ---------------------------------------------------------------------------

interface Planes {
  width: number;
  height: number;
  y: Float32Array;
  cb: Float32Array;
  cr: Float32Array;
  alpha: Uint8Array | null;
}

function rgbToYcc(
  data: Buffer,
  width: number,
  height: number,
  channels: number,
): Planes {
  const n = width * height;
  const y = new Float32Array(n);
  const cb = new Float32Array(n);
  const cr = new Float32Array(n);
  const alpha = channels === 4 ? new Uint8Array(n) : null;
  for (let i = 0; i < n; i++) {
    const p = i * channels;
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    y[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    cb[i] = -0.168736 * r - 0.331264 * g + 0.5 * b + 128;
    cr[i] = 0.5 * r - 0.418688 * g - 0.081312 * b + 128;
    if (alpha) alpha[i] = data[p + 3];
  }
  return { width, height, y, cb, cr, alpha };
}

const clamp8 = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));

function yccToRgb(planes: Planes): { buffer: Buffer; channels: number } {
  const { width, height, y, cb, cr, alpha } = planes;
  const n = width * height;
  const channels = alpha ? 4 : 3;
  const out = Buffer.allocUnsafe(n * channels);
  for (let i = 0; i < n; i++) {
    const Y = y[i];
    const Cb = cb[i] - 128;
    const Cr = cr[i] - 128;
    const p = i * channels;
    out[p] = clamp8(Y + 1.402 * Cr);
    out[p + 1] = clamp8(Y - 0.344136 * Cb - 0.714136 * Cr);
    out[p + 2] = clamp8(Y + 1.772 * Cb);
    if (alpha) out[p + 3] = alpha[i];
  }
  return { buffer: out, channels };
}

// ---------------------------------------------------------------------------
// Encode
// ---------------------------------------------------------------------------

/** Region of interest, in pixels, that deserves extra watermark redundancy. */
export interface Region {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface EncodeOptions {
  /** Coefficient separation. Higher = more robust, more visible. */
  strength?: number;
  /** The protected person's box — watermark harder in and around it. */
  region?: Region | null;
}

export interface EncodeResult {
  png: Buffer;
  width: number;
  height: number;
  /** Independent copies of the payload written into the image. */
  redundancy: number;
  /** Peak signal-to-noise ratio vs the original, dB. Higher = less visible. */
  psnr: number;
  strength: number;
}

/**
 * `encode_passport(image, passport_id)`
 *
 * Returns a PNG. PNG on purpose: the protected file the creator hands out
 * should not have already spent its error budget on lossy compression.
 */
export async function encodePassport(
  input: Buffer,
  passportId: string,
  options: EncodeOptions = {},
): Promise<EncodeResult> {
  const strength = options.strength ?? DEFAULT_STRENGTH;
  const image = sharp(input, { failOn: "none" }).rotate();
  const { data, info } = await image
    .toColorspace("srgb")
    .raw()
    .toBuffer({ resolveWithObject: true });

  const planes = rgbToYcc(data, info.width, info.height, info.channels);
  const original = Float32Array.from(planes.y);

  const bits = encodeBits(passportId);
  const rows = Math.floor(info.height / BLOCK);
  const cols = Math.floor(info.width / BLOCK);
  if (rows < TILE_ROWS || cols < TILE_COLS) {
    throw new Error(
      `Image too small to carry a passport (needs at least ${TILE_COLS * BLOCK}x${TILE_ROWS * BLOCK}px, got ${info.width}x${info.height}).`,
    );
  }

  const region = options.region ? inflateRegion(options.region, info) : null;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const bx = c * BLOCK;
      const by = r * BLOCK;
      const bit = bits[(r % TILE_ROWS) * TILE_COLS + (c % TILE_COLS)];

      // Perceptual masking: push harder where texture hides it, gentler in
      // flat areas where an 8x8 pattern would be visible. The decoder only
      // reads a sign, so it never needs to know what strength we used.
      const std = blockStdDev(planes.y, info.width, bx, by);
      let k = strength * clamp(0.55 + std / 22, 0.55, 1.7);
      if (region && blockInRegion(bx, by, region)) k *= REGION_BOOST;

      const target = bit ? k : -k;
      for (const [u1, v1, u2, v2] of PAIRS) {
        const c1 = coefficient(planes.y, info.width, bx, by, u1, v1);
        const c2 = coefficient(planes.y, info.width, bx, by, u2, v2);
        const diff = c1 - c2;

        // Already on the right side with enough margin? Leave the pixels alone.
        if ((bit && diff >= k) || (!bit && diff <= -k)) continue;

        const adjust = (target - diff) / 2;
        addBasis(planes.y, info.width, bx, by, u1, v1, adjust);
        addBasis(planes.y, info.width, bx, by, u2, v2, -adjust);
      }
    }
  }

  for (let i = 0; i < planes.y.length; i++) {
    planes.y[i] = Math.max(0, Math.min(255, planes.y[i]));
  }

  const psnr = computePsnr(original, planes.y);
  const { buffer, channels } = yccToRgb(planes);
  const png = await sharp(buffer, {
    raw: { width: info.width, height: info.height, channels: channels as 3 | 4 },
  })
    .png({ compressionLevel: 9 })
    .toBuffer();

  return {
    png,
    width: info.width,
    height: info.height,
    redundancy: Math.floor(rows / TILE_ROWS) * Math.floor(cols / TILE_COLS),
    psnr,
    strength,
  };
}

function clamp(v: number, lo: number, hi: number) {
  return v < lo ? lo : v > hi ? hi : v;
}

function inflateRegion(
  region: Region,
  info: { width: number; height: number },
): Region {
  // Reach a little past the face box: a crop "containing that person" usually
  // includes shoulders and some background.
  const padX = region.width * 0.45;
  const padY = region.height * 0.45;
  const x = Math.max(0, region.x - padX);
  const y = Math.max(0, region.y - padY);
  return {
    x,
    y,
    width: Math.min(info.width - x, region.width + padX * 2),
    height: Math.min(info.height - y, region.height + padY * 2),
  };
}

function blockInRegion(bx: number, by: number, r: Region): boolean {
  return (
    bx + BLOCK > r.x &&
    bx < r.x + r.width &&
    by + BLOCK > r.y &&
    by < r.y + r.height
  );
}

function computePsnr(a: Float32Array, b: Float32Array): number {
  let mse = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    mse += d * d;
  }
  mse /= a.length;
  if (mse <= 1e-9) return 99;
  return 10 * Math.log10((255 * 255) / mse);
}

// ---------------------------------------------------------------------------
// Decode
// ---------------------------------------------------------------------------

export interface DecodeResult {
  detected: boolean;
  passport_id: string | null;
  confidence: number;
  /** How the payload was recovered — useful to show honestly in the UI. */
  detail: {
    blocksAnalyzed: number;
    /** Block-grid phase the payload was found at. Non-zero means cropped. */
    tilePhase: { row: number; col: number } | null;
    /** Pixel offset the grid was found at. Non-zero means cropped. */
    pixelOffset: { x: number; y: number } | null;
    crcOk: boolean;
    magicOk: boolean;
    version: number | null;
    /** True if we had to search offsets, i.e. the image was likely altered. */
    recoveredFromShift: boolean;
    /** Rescale factor we had to undo. 1 means the image was never resized. */
    recoveredFromScale: number;
    /** Degrees of rotation undone. 0 means the image was never rotated. */
    recoveredFromRotation: number;
    /** True if the image had to be un-mirrored to read. */
    recoveredFromMirror: boolean;
    reason?: string;
  };
}

export interface DecodeOptions {
  /** Search pixel offsets when the aligned read fails. Costs time, buys crops. */
  searchShifts?: boolean;
  /**
   * Deep scan: also try undoing a rescale. Rescaling destroys the 8x8 grid,
   * but if we guess the original size and resample back, the grid can come
   * home. Costs a second or two, so it is opt-in (the Inspector uses it, the
   * editor's first-pass check does not).
   */
  searchScales?: boolean;
  /**
   * Try undoing rotation and mirroring.
   *
   * The right-angle cases are the ones that actually happen — a phone writing
   * an orientation tag, an editor flipping a photo — and undoing them is a
   * lossless resample, so they cost almost nothing and recover perfectly.
   * A fine sweep for small tilts is only run under a deep scan.
   */
  searchRotations?: boolean;
  /** Widen the fine-angle sweep for tilted copies. Implies searchRotations. */
  deepRotation?: boolean;
}

/** Guessed rescale factors, commonest first. 1.0 is handled by the fast path. */
const SCALE_CANDIDATES = [0.5, 0.75, 0.8, 0.6, 0.9, 0.25, 1.5, 2.0, 0.4, 0.3];

/**
 * The eight ways an image can be re-oriented without resampling loss. These
 * are exactly the transforms an EXIF orientation tag can encode, which is why
 * they are worth trying before anything expensive.
 */
const ORIENTATIONS: Array<{ rotate: number; flop: boolean }> = [
  { rotate: 90, flop: false },
  { rotate: 180, flop: false },
  { rotate: 270, flop: false },
  { rotate: 0, flop: true },
  { rotate: 90, flop: true },
  { rotate: 180, flop: true },
  { rotate: 270, flop: true },
];

/** Fine tilt sweep, nearest-first — a hand-straightened photo is usually close. */
const TILT_ANGLES = (() => {
  const out: number[] = [];
  for (let a = 0.5; a <= 10.0001; a += 0.5) out.push(a, -a);
  return out;
})();

interface Transform {
  scale: number;
  rotate: number;
  flop: boolean;
}

const IDENTITY: Transform = { scale: 1, rotate: 0, flop: false };

const NOT_DETECTED = (reason: string, blocks = 0): DecodeResult => ({
  detected: false,
  passport_id: null,
  confidence: 0,
  detail: {
    blocksAnalyzed: blocks,
    tilePhase: null,
    pixelOffset: null,
    crcOk: false,
    magicOk: false,
    version: null,
    recoveredFromShift: false,
    recoveredFromScale: 1,
    recoveredFromRotation: 0,
    recoveredFromMirror: false,
    reason,
  },
});

/**
 * `decode_passport(image)`
 *
 * Never claims a detection the CRC did not agree with. A wrong passport id is
 * far worse than "no passport found" — it would point an AI system at some
 * unrelated person's consent rules.
 */
export async function decodePassport(
  input: Buffer,
  options: DecodeOptions = {},
): Promise<DecodeResult> {
  const searchShifts = options.searchShifts ?? true;
  const searchScales = options.searchScales ?? false;
  const deepRotation = options.deepRotation ?? false;
  const searchRotations = options.searchRotations ?? deepRotation;

  let width: number;
  let height: number;
  try {
    const meta = await sharp(input, { failOn: "none" }).rotate().metadata();
    width = meta.width ?? 0;
    height = meta.height ?? 0;
  } catch {
    return NOT_DETECTED("Unreadable image data.");
  }

  if (width < TILE_COLS * BLOCK || height < TILE_ROWS * BLOCK) {
    return NOT_DETECTED("Image is smaller than one watermark tile.");
  }

  const attempt = async (t: Transform): Promise<DecodeResult | null> => {
    let pipeline = sharp(input, { failOn: "none" }).rotate();
    if (t.flop) pipeline = pipeline.flop();
    if (t.rotate !== 0) {
      // A right-angle rotation just relabels pixels; an arbitrary angle
      // resamples, and the black fill it introduces is simply more area the
      // majority vote will find no signal in.
      pipeline = pipeline.rotate(t.rotate, { background: "#000000" });
    }
    if (t.scale !== 1) {
      const w = Math.round(width / t.scale);
      const h = Math.round(height / t.scale);
      if (w < TILE_COLS * BLOCK || h < TILE_ROWS * BLOCK || w > 6000) return null;
      pipeline = pipeline.resize(w, h, { kernel: "lanczos3" });
    }
    const { data, info } = await pipeline
      .toColorspace("srgb")
      .raw()
      .toBuffer({ resolveWithObject: true });
    if (info.width < TILE_COLS * BLOCK || info.height < TILE_ROWS * BLOCK) return null;
    const { y } = rgbToYcc(data, info.width, info.height, info.channels);
    return scanPlane(y, info.width, info.height, searchShifts, t);
  };

  const direct = await attempt(IDENTITY);
  if (direct) return direct;

  // Right angles and mirrors first: cheap, lossless, and by far the likeliest
  // way an image arrives re-oriented.
  if (searchRotations) {
    for (const o of ORIENTATIONS) {
      const hit = await attempt({ scale: 1, ...o }).catch(() => null);
      if (hit) return hit;
    }
  }

  if (searchScales) {
    // Undo a guessed rescale and try again. Every hit still has to satisfy the
    // CRC, so a wrong guess produces nothing rather than a wrong answer.
    for (const scale of SCALE_CANDIDATES) {
      const hit = await attempt({ ...IDENTITY, scale }).catch(() => null);
      if (hit) return hit;
    }
  }

  // Last and most expensive: a hand-tilted copy. Each angle is a full resample,
  // so this only runs when the caller asked for a deep scan.
  if (deepRotation) {
    for (const angle of TILT_ANGLES) {
      const hit = await attempt({ scale: 1, rotate: angle, flop: false }).catch(
        () => null,
      );
      if (hit) return hit;
    }
  }

  return NOT_DETECTED("No valid passport locator found in this image.");
}

/** One resolution's worth of searching: aligned first, then pixel offsets. */
function scanPlane(
  y: Float32Array,
  width: number,
  height: number,
  searchShifts: boolean,
  transform: Transform,
): DecodeResult | null {
  // Fast path: the file has not been shifted, so the 8x8 grid is where we
  // left it. This is the overwhelmingly common case.
  const aligned = readAtOffset(y, width, height, 0, 0);
  if (aligned) {
    const best = votePhases(aligned);
    if (best) return toResult(best, aligned, 0, 0, false, transform);
  }
  if (!searchShifts) return null;

  // Slow path: a crop moved the grid. Only 64 possible pixel alignments, and
  // 48 tile phases inside each — brute force is entirely affordable, and it
  // is what makes "cropped to just this person" still resolve.
  for (let dy = 0; dy < BLOCK; dy++) {
    for (let dx = 0; dx < BLOCK; dx++) {
      if (dx === 0 && dy === 0) continue;
      const grid = readAtOffset(y, width, height, dx, dy);
      if (!grid) continue;
      const best = votePhases(grid);
      if (best) return toResult(best, grid, dx, dy, true, transform);
    }
  }
  return null;
}

interface BitGrid {
  rows: number;
  cols: number;
  blocks: number;
  /** Signed difference per block; sign is the bit, magnitude is confidence. */
  diff: Float32Array;
}

function readAtOffset(
  y: Float32Array,
  width: number,
  height: number,
  dx: number,
  dy: number,
): BitGrid | null {
  const rows = Math.floor((height - dy) / BLOCK);
  const cols = Math.floor((width - dx) / BLOCK);
  if (rows < TILE_ROWS || cols < TILE_COLS) return null;
  const diff = new Float32Array(rows * cols);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const bx = dx + c * BLOCK;
      const by = dy + r * BLOCK;
      // Sum both frequency bands. A band that compression flattened to zero
      // contributes zero, so it abstains rather than voting noise.
      let d = 0;
      for (const [u1, v1, u2, v2] of PAIRS) {
        d +=
          coefficient(y, width, bx, by, u1, v1) -
          coefficient(y, width, bx, by, u2, v2);
      }
      diff[r * cols + c] = d;
    }
  }
  return { rows, cols, blocks: rows * cols, diff };
}

interface PhaseResult {
  bytes: Uint8Array;
  agreement: number;
  phaseRow: number;
  phaseCol: number;
  unpacked: ReturnType<typeof unpackPayload>;
}

/**
 * Try every tile phase and return the one whose CRC checks out. A crop shifts
 * which superblock cell each block belongs to, but there are only 6x8 of them.
 */
/**
 * A CRC is not enough on its own once the search is large.
 *
 * MAGIC plus CRC-8 is only 16 check bits, so roughly one in 65,536 random
 * candidates passes. The offset and phase search alone tries a few thousand;
 * adding rotation and scale pushes it past a hundred thousand, at which point
 * a passing candidate is *expected* by chance — and a fabricated passport id
 * would send an AI to some unrelated person's consent rules.
 *
 * The structural defence is that a genuine payload is also *agreed on*. Real
 * detections come back at ~99% agreement across hundreds of tiles; a chance
 * collision sits at ~51%, which is a coin flip, because there is no signal
 * underneath it. Requiring both closes the gap the CRC leaves open.
 */
const MIN_AGREEMENT = 0.7;

function votePhases(grid: BitGrid): PhaseResult | null {
  let best: PhaseResult | null = null;
  for (let pr = 0; pr < TILE_ROWS; pr++) {
    for (let pc = 0; pc < TILE_COLS; pc++) {
      const res = voteAtPhase(grid, pr, pc);
      if (!res.unpacked.valid) continue;
      if (res.agreement < MIN_AGREEMENT) continue;
      if (!best || res.agreement > best.agreement) best = res;
    }
  }
  return best;
}

function voteAtPhase(grid: BitGrid, phaseRow: number, phaseCol: number): PhaseResult {
  const forOne = new Float64Array(PAYLOAD_BITS);
  const forZero = new Float64Array(PAYLOAD_BITS);
  const { rows, cols, diff } = grid;

  for (let r = 0; r < rows; r++) {
    const tr = (r + phaseRow) % TILE_ROWS;
    for (let c = 0; c < cols; c++) {
      const d = diff[r * cols + c];
      const idx = tr * TILE_COLS + ((c + phaseCol) % TILE_COLS);
      // Weight by margin, capped: a block that barely leans one way should
      // not outvote a block that is unambiguous, and a single wild outlier
      // should not outvote the crowd.
      const w = Math.min(Math.abs(d), 60);
      if (d >= 0) forOne[idx] += w;
      else forZero[idx] += w;
    }
  }

  const bits = new Uint8Array(PAYLOAD_BITS);
  let agreementSum = 0;
  for (let i = 0; i < PAYLOAD_BITS; i++) {
    const one = forOne[i];
    const zero = forZero[i];
    bits[i] = one >= zero ? 1 : 0;
    const total = one + zero;
    agreementSum += total > 0 ? Math.max(one, zero) / total : 0.5;
  }

  const bytes = bitsToBytes(bits).subarray(0, PAYLOAD_BYTES);
  return {
    bytes,
    agreement: agreementSum / PAYLOAD_BITS,
    phaseRow,
    phaseCol,
    unpacked: unpackPayload(bytes),
  };
}

// ---------------------------------------------------------------------------
// Visualisation
// ---------------------------------------------------------------------------

export interface VisualizeResult {
  png: Buffer;
  detected: boolean;
  passportId: string | null;
  blocks: number;
  /** Blocks whose read bit matches the recovered payload. */
  agreeing: number;
  /** Mean |coefficient difference| — how loudly the signal is written. */
  meanStrength: number;
}

/**
 * Render the watermark so it can be looked at.
 *
 * Each 8x8 block is painted by what the decoder reads out of it. On a
 * protected image the 6x8 tile repeats across the frame and you can see the
 * pattern; on an unprotected one the same rendering is visual static, because
 * the coefficient differences it is measuring are just whatever the photograph
 * happened to contain.
 *
 * This is a debugging view promoted to evidence: it shows there is structure in
 * the pixels without asking anyone to take the decoder's word for it.
 */
export type VisualizeMode = "agreement" | "bits";

export async function visualizeWatermark(
  input: Buffer,
  mode: VisualizeMode = "agreement",
): Promise<VisualizeResult> {
  // Use the same recovery the scanner uses, then render the image in the
  // orientation the payload was actually found in. Showing a rotated copy as
  // noise, when the scanner had already resolved it, would make the picture
  // contradict the verdict beside it.
  const decoded = await decodePassport(input, {
    searchShifts: true,
    searchRotations: true,
  });

  let corrected = sharp(input, { failOn: "none" }).rotate();
  if (decoded.detail.recoveredFromMirror) corrected = corrected.flop();
  if (decoded.detail.recoveredFromRotation !== 0) {
    corrected = corrected.rotate(decoded.detail.recoveredFromRotation, {
      background: "#000000",
    });
  }
  const source = await corrected.png().toBuffer();

  const { data, info } = await sharp(source, { failOn: "none" })
    .toColorspace("srgb")
    .raw()
    .toBuffer({ resolveWithObject: true });

  const { y } = rgbToYcc(data, info.width, info.height, info.channels);
  const dx = decoded.detail.pixelOffset?.x ?? 0;
  const dy = decoded.detail.pixelOffset?.y ?? 0;
  const grid = readAtOffset(y, info.width, info.height, dx, dy);

  if (!grid) {
    return {
      png: await sharp(source).png().toBuffer(),
      detected: false,
      passportId: null,
      blocks: 0,
      agreeing: 0,
      meanStrength: 0,
    };
  }

  const bits = decoded.detected && decoded.passport_id
    ? encodeBits(decoded.passport_id)
    : null;
  const phaseRow = decoded.detail.tilePhase?.row ?? 0;
  const phaseCol = decoded.detail.tilePhase?.col ?? 0;

  // One pixel per block, then blown up with nearest-neighbour so every block
  // stays a crisp square rather than a smear.
  const overlay = Buffer.alloc(grid.cols * grid.rows * 4);
  let agreeing = 0;
  let strengthSum = 0;

  for (let r = 0; r < grid.rows; r++) {
    for (let c = 0; c < grid.cols; c++) {
      const d = grid.diff[r * grid.cols + c];
      const observed = d >= 0 ? 1 : 0;
      const magnitude = Math.min(Math.abs(d) / 45, 1);
      strengthSum += Math.abs(d);

      const p = (r * grid.cols + c) * 4;
      if (bits) {
        const idx =
          ((r + phaseRow) % TILE_ROWS) * TILE_COLS + ((c + phaseCol) % TILE_COLS);
        const agrees = bits[idx] === observed;
        if (agrees) agreeing++;

        if (mode === "bits") {
          // Paint the payload itself. Because the 48-bit tile repeats across
          // the frame, the pattern that appears IS the structure — a viewer can
          // see the period without being told it is there.
          overlay[p] = observed ? 232 : 24;
          overlay[p + 1] = observed ? 206 : 40;
          overlay[p + 2] = observed ? 138 : 72;
        } else {
          // Agreement in the document's own foil green, dissent in stamp red.
          overlay[p] = agrees ? 40 : 205;
          overlay[p + 1] = agrees ? 200 : 60;
          overlay[p + 2] = agrees ? 130 : 55;
        }
      } else {
        // Nothing recovered: paint the raw sign so the absence of structure is
        // the thing on screen.
        overlay[p] = observed ? 210 : 70;
        overlay[p + 1] = observed ? 170 : 110;
        overlay[p + 2] = observed ? 90 : 190;
      }
      // In bit mode the payload should read cleanly, so the fill is near-opaque
      // and only lightly modulated by how strongly the block was written.
      overlay[p + 3] =
        mode === "bits" && bits
          ? Math.round(180 + magnitude * 60)
          : Math.round(70 + magnitude * 165);
    }
  }

  const overlayFull = await sharp(overlay, {
    raw: { width: grid.cols, height: grid.rows, channels: 4 },
  })
    .resize(grid.cols * BLOCK, grid.rows * BLOCK, { kernel: "nearest" })
    .png()
    .toBuffer();

  const base = await sharp(source, { failOn: "none" })
    .extract({
      left: dx,
      top: dy,
      width: grid.cols * BLOCK,
      height: grid.rows * BLOCK,
    })
    .greyscale()
    .modulate({ brightness: 0.72 })
    .toColorspace("srgb")
    .png()
    .toBuffer();

  const png = await sharp(base)
    .composite([{ input: overlayFull, blend: "over" }])
    .png()
    .toBuffer();

  return {
    png,
    detected: decoded.detected,
    passportId: decoded.passport_id,
    blocks: grid.blocks,
    agreeing,
    meanStrength: Number((strengthSum / grid.blocks).toFixed(1)),
  };
}

function toResult(
  best: PhaseResult,
  grid: BitGrid,
  dx: number,
  dy: number,
  shifted: boolean,
  transform: Transform,
): DecodeResult {
  // Agreement runs 0.5 (coin flip) to 1.0 (unanimous). Stretch that onto a
  // readable 0..1 confidence, then let redundancy temper it: eight surviving
  // copies is not the same evidence as three hundred.
  const spread = Math.max(0, (best.agreement - 0.5) * 2);
  const copies = Math.floor(grid.rows / TILE_ROWS) * Math.floor(grid.cols / TILE_COLS);
  const redundancyFactor = Math.min(1, 0.55 + Math.log10(1 + copies) / 3);
  const confidence = Math.min(0.995, spread * redundancyFactor + 0.35 * redundancyFactor);

  return {
    detected: true,
    passport_id: best.unpacked.passportId,
    confidence: Number(confidence.toFixed(3)),
    detail: {
      blocksAnalyzed: grid.blocks,
      tilePhase: { row: best.phaseRow, col: best.phaseCol },
      pixelOffset: { x: dx, y: dy },
      crcOk: best.unpacked.crcOk,
      magicOk: best.unpacked.magicOk,
      version: best.unpacked.version,
      recoveredFromShift:
        shifted || best.phaseRow !== 0 || best.phaseCol !== 0,
      recoveredFromScale: transform.scale,
      recoveredFromRotation: transform.rotate,
      recoveredFromMirror: transform.flop,
    },
  };
}
