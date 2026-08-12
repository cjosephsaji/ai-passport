import { NextResponse } from "next/server";

import { ensureActors } from "@/lib/actors";
import { visualizeWatermark, type VisualizeMode } from "@/lib/watermark/codec";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Render what the decoder sees.
 *
 * The claim "the data is in the pixels" is the one people are most entitled to
 * disbelieve, and reading a confidence score back to them does not settle it.
 * This paints the per-block reading over the image so the tiling is visible on
 * a protected file and visibly absent on an unprotected one.
 */
export async function POST(request: Request) {
  ensureActors();

  const form = await request.formData();
  const file = form.get("image");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "No image supplied." }, { status: 400 });
  }

  const requested = String(form.get("mode") || "agreement");
  const mode: VisualizeMode = requested === "bits" ? "bits" : "agreement";
  const buffer = Buffer.from(await file.arrayBuffer());

  try {
    const result = await visualizeWatermark(buffer, mode);
    return NextResponse.json({
      image: result.png.toString("base64"),
      detected: result.detected,
      passport_id: result.passportId,
      blocks: result.blocks,
      agreeing: result.agreeing,
      agreement:
        result.blocks > 0
          ? Number((result.agreeing / result.blocks).toFixed(3))
          : 0,
      mean_strength: result.meanStrength,
      mode,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not render the map." },
      { status: 500 },
    );
  }
}
