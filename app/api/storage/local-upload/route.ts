import { NextRequest, NextResponse } from "next/server";
import fs from "fs/promises";
import path from "path";
import { requireAuth } from "@/lib/auth/session";
import { getErrorResponse } from "@/lib/security/request";
import { localStoragePath } from "@/lib/storage/local-path";

/** Largest file the local development fallback takes. */
const MAX_BYTES = 500 * 1024 * 1024;

// Local development fallback for uploads when no storage keys are set. It is
// off in production, needs a signed-in user, and only writes inside
// public/uploads.
export async function PUT(req: NextRequest) {
  if (process.env.NODE_ENV === "production") {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  try {
    await requireAuth();
  } catch (error) {
    const err = getErrorResponse(error);
    return NextResponse.json({ error: err.message }, { status: err.status });
  }

  const filePath = localStoragePath(path.join(process.cwd(), "public", "uploads"), new URL(req.url).searchParams.get("key"));
  if (!filePath) {
    return NextResponse.json({ error: "Invalid key" }, { status: 400 });
  }

  const size = Number(req.headers.get("content-length") ?? "0");
  if (size > MAX_BYTES) {
    return NextResponse.json({ error: "File too large" }, { status: 413 });
  }

  try {
    const buffer = Buffer.from(await req.arrayBuffer());
    if (buffer.byteLength > MAX_BYTES) {
      return NextResponse.json({ error: "File too large" }, { status: 413 });
    }
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, buffer);
    return NextResponse.json({ success: true });
  } catch (e) {
    console.error("Local upload failed", e);
    return NextResponse.json({ error: "Failed to upload locally" }, { status: 500 });
  }
}
