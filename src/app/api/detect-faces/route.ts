import { NextResponse } from "next/server";
import { detectFaces } from "@/lib/face/detect";

export const runtime = "nodejs";

/**
 * Find candidate faces so the creator has something to click.
 *
 * A miss here is not a failure state — the protect flow always allows drawing
 * a box by hand. This just saves the common case a few seconds.
 */
export async function POST(request: Request) {
  const form = await request.formData();
  const file = form.get("image");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "No image supplied." }, { status: 400 });
  }

  const buffer = Buffer.from(await file.arrayBuffer());

  try {
    const result = await detectFaces(buffer);
    return NextResponse.json({
      faces: result.faces,
      width: result.width,
      height: result.height,
      ms: result.ms,
      detector: "Viola-Jones cascade (haarcascade_frontalface_alt), offline",
    });
  } catch (err) {
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : "Face detection failed.",
        faces: [],
      },
      { status: 500 },
    );
  }
}
