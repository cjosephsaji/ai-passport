import { NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import path from "node:path";

import { UPLOAD_DIR, getAsset } from "@/lib/db";

export const runtime = "nodejs";

/** Serve a protected image, or its preview. */
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const asset = getAsset(id);
  if (!asset) {
    return NextResponse.json({ error: "Unknown asset." }, { status: 404 });
  }

  const variant = new URL(request.url).searchParams.get("variant");
  const preview = variant === "preview";
  // The id came from the database, but it still gets rebuilt from a basename
  // rather than concatenated — a path is a path.
  const file = path.join(
    UPLOAD_DIR,
    path.basename(preview ? `${asset.id}.preview.jpg` : `${asset.id}.png`),
  );

  try {
    const data = await readFile(file);
    return new NextResponse(new Uint8Array(data), {
      headers: {
        "Content-Type": preview ? "image/jpeg" : "image/png",
        "Cache-Control": "private, max-age=3600",
        ...(preview
          ? {}
          : {
              "Content-Disposition": `attachment; filename="protected-${asset.passport_id}.png"`,
            }),
      },
    });
  } catch {
    return NextResponse.json({ error: "Asset file missing." }, { status: 404 });
  }
}
