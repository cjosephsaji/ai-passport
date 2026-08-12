import { NextResponse } from "next/server";

import { ensureActors } from "@/lib/actors";
import { HONEST_CLAIM, LIMITATIONS, VS_C2PA } from "@/lib/limitations";
import { OPERATIONS, OPERATION_META } from "@/lib/policy";
import { registryPublicKey } from "@/lib/signing";
import {
  MAGIC,
  PAYLOAD_BITS,
  TILE_COLS,
  TILE_ROWS,
  VERSION,
} from "@/lib/watermark/payload";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Everything a third party would need to implement the protocol: the signing
 * key to verify passports and permits, the operation vocabulary, and the wire
 * format of the locator. Plus the limitations, which belong in the spec rather
 * than in the small print.
 */
export async function GET() {
  ensureActors();
  const key = registryPublicKey();

  return NextResponse.json({
    registry: {
      name: "AI Passport Registry (prototype)",
      ...key,
    },
    claim: HONEST_CLAIM,
    vocabulary: OPERATIONS.map((op) => ({
      id: op,
      label: OPERATION_META[op].label,
      description: OPERATION_META[op].description,
    })),
    stances: ["allow", "deny", "permission_required"],
    locator: {
      magic: `0x${MAGIC.toString(16).toUpperCase()}`,
      version: VERSION,
      bits: PAYLOAD_BITS,
      layout: "MAGIC(8) | VERSION(4) | PASSPORT_ID(24) | RESERVED(4) | CRC8(8)",
      transport:
        "DCT coefficient-pair sign, two frequency bands, tiled across " +
        `${TILE_ROWS}x${TILE_COLS} blocks of 8x8 luma, confidence-weighted majority vote`,
      note: "Prototype watermark transport. Production would use object-aligned, learned watermarking.",
    },
    limitations: LIMITATIONS,
    provenance_comparison: VS_C2PA,
  });
}
