/**
 * AI Passport — locator payload.
 *
 * What travels inside the pixels is deliberately tiny: a MAGIC marker, a
 * format VERSION, the PASSPORT_ID, and a CRC. The policy itself never gets
 * embedded, because the rights holder must be able to change their mind
 * after the image is already out in the world.
 *
 *   AP1 | P-A7F291 | crc
 *
 * Wire format, 48 bits / 6 bytes:
 *   byte 0      MAGIC          0xA9
 *   byte 1      VERSION(4) | ID bits 23..20
 *   byte 2      ID bits 19..12
 *   byte 3      ID bits 11..4
 *   byte 4      ID bits 3..0 | RESERVED(4)
 *   byte 5      CRC-8 over bytes 0..4
 *
 * 48 bits is not an accident: it tiles exactly into a 6x8 block superblock,
 * which is what lets the decoder recover the payload from a crop.
 */

export const PAYLOAD_BITS = 48;
export const PAYLOAD_BYTES = 6;
export const MAGIC = 0xa9;
export const VERSION = 1;

/** Number of 8x8 blocks per superblock row / column. 6 * 8 === PAYLOAD_BITS. */
export const TILE_ROWS = 6;
export const TILE_COLS = 8;

const PASSPORT_RE = /^P-([0-9A-F]{6})$/;

/** CRC-8, polynomial 0x07 (ATM/ITU-T I.432.1). */
export function crc8(bytes: Uint8Array | number[]): number {
  let crc = 0x00;
  for (const b of bytes) {
    crc ^= b & 0xff;
    for (let i = 0; i < 8; i++) {
      crc = crc & 0x80 ? ((crc << 1) ^ 0x07) & 0xff : (crc << 1) & 0xff;
    }
  }
  return crc;
}

export function isPassportId(value: string): boolean {
  return PASSPORT_RE.test(value);
}

/** Mint a fresh, human-quotable passport id: `P-A7F291`. */
export function generatePassportId(): string {
  const n = Math.floor(Math.random() * 0x1000000);
  return "P-" + n.toString(16).toUpperCase().padStart(6, "0");
}

function idToNumber(passportId: string): number {
  const m = PASSPORT_RE.exec(passportId.trim().toUpperCase());
  if (!m) {
    throw new Error(
      `Invalid passport id "${passportId}" — expected P- followed by 6 hex chars.`,
    );
  }
  return parseInt(m[1], 16);
}

function numberToId(n: number): string {
  return "P-" + (n & 0xffffff).toString(16).toUpperCase().padStart(6, "0");
}

/** Pack a passport id into the 6-byte locator. */
export function packPayload(passportId: string, version = VERSION): Uint8Array {
  const id = idToNumber(passportId);
  const bytes = new Uint8Array(PAYLOAD_BYTES);
  bytes[0] = MAGIC;
  bytes[1] = ((version & 0x0f) << 4) | ((id >> 20) & 0x0f);
  bytes[2] = (id >> 12) & 0xff;
  bytes[3] = (id >> 4) & 0xff;
  bytes[4] = (id & 0x0f) << 4;
  bytes[5] = crc8(bytes.subarray(0, 5));
  return bytes;
}

export interface UnpackedPayload {
  valid: boolean;
  magicOk: boolean;
  crcOk: boolean;
  version: number;
  passportId: string;
}

/** Unpack 6 bytes back into a passport id, reporting exactly why it failed. */
export function unpackPayload(bytes: Uint8Array): UnpackedPayload {
  const magicOk = bytes[0] === MAGIC;
  const crcOk = crc8(bytes.subarray(0, 5)) === bytes[5];
  const version = (bytes[1] >> 4) & 0x0f;
  const id =
    ((bytes[1] & 0x0f) << 20) | (bytes[2] << 12) | (bytes[3] << 4) | (bytes[4] >> 4);
  return {
    valid: magicOk && crcOk,
    magicOk,
    crcOk,
    version,
    passportId: numberToId(id),
  };
}

/** MSB-first bit expansion — the order blocks are written in. */
export function bytesToBits(bytes: Uint8Array): Uint8Array {
  const bits = new Uint8Array(bytes.length * 8);
  for (let i = 0; i < bytes.length; i++) {
    for (let b = 0; b < 8; b++) {
      bits[i * 8 + b] = (bytes[i] >> (7 - b)) & 1;
    }
  }
  return bits;
}

export function bitsToBytes(bits: Uint8Array): Uint8Array {
  const bytes = new Uint8Array(Math.ceil(bits.length / 8));
  for (let i = 0; i < bits.length; i++) {
    if (bits[i]) bytes[i >> 3] |= 1 << (7 - (i & 7));
  }
  return bytes;
}

export function encodeBits(passportId: string): Uint8Array {
  return bytesToBits(packPayload(passportId));
}
