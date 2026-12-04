/**
 * Admin image upload → Cloudinary. The only Next.js route that talks to a backend other
 * than Express. Authorisation is an explicit permission check (events.update) against
 * Express; the file is validated by size and by its actual bytes, not its claimed type.
 */
import { NextRequest, NextResponse } from "next/server";
import { v2 as cloudinary } from "cloudinary";
import { apiUrl, STAFF_COOKIE } from "../../_lib/backend";

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;

/** Detects the image format from magic bytes. Returns null for anything else (incl. SVG). */
function sniffImage(b: Buffer): "jpg" | "png" | "webp" | "gif" | "avif" | null {
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") return "webp";
  if (b.toString("ascii", 0, 6) === "GIF87a" || b.toString("ascii", 0, 6) === "GIF89a") return "gif";
  if (b.toString("ascii", 4, 8) === "ftyp" && ["avif", "avis"].includes(b.toString("ascii", 8, 12))) return "avif";
  return null;
}

export async function POST(req: NextRequest) {
  const token = req.cookies.get(STAFF_COOKIE)?.value;
  if (!token) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const missing = ["CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"].filter((k) => !process.env[k]);
  if (missing.length) {
    return NextResponse.json({ error: `Image uploads aren't set up on this server (missing ${missing.join(", ")})` }, { status: 503 });
  }

  const authz = await fetch(`${apiUrl()}/admin/authz?permission=events.update`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  if (authz.status !== 204) {
    return NextResponse.json({ error: authz.status === 401 ? "Unauthorized" : "Forbidden" }, { status: authz.status === 401 ? 401 : 403 });
  }

  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > MAX_UPLOAD_BYTES + 64 * 1024) {
    return NextResponse.json({ error: "File too large (max 8 MB)" }, { status: 413 });
  }

  const formData = await req.formData().catch(() => null);
  const file = formData?.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "No file provided" }, { status: 400 });
  if (file.size > MAX_UPLOAD_BYTES) return NextResponse.json({ error: "File too large (max 8 MB)" }, { status: 413 });

  const buffer = Buffer.from(await file.arrayBuffer());
  const format = sniffImage(buffer);
  if (!format) {
    return NextResponse.json({ error: "Only JPEG, PNG, WebP, GIF or AVIF images are allowed" }, { status: 415 });
  }

  try {
    const result = await new Promise<{ secure_url: string }>((resolve, reject) => {
      cloudinary.uploader
        .upload_stream(
          { folder: "hmo-events", resource_type: "image", allowed_formats: ["jpg", "png", "webp", "gif", "avif"] },
          (error, res) => (error || !res ? reject(error ?? new Error("Upload failed")) : resolve(res as { secure_url: string }))
        )
        .end(buffer);
    });
    return NextResponse.json({ url: result.secure_url });
  } catch (err) {
    console.error("[upload] Cloudinary error", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Upload failed" }, { status: 502 });
  }
}
