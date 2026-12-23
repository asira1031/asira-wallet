import { admin, db, json, sameOrigin } from "@/lib/kyc-server";

export const runtime = "nodejs";
export async function POST(request: Request) {
  try {
    if (!sameOrigin(request) || !await admin(request)) return json({ ok: false, message: "Admin access required." }, 403);
    const bucket = "manny-pay-kyc";
    const current = await db().storage.getBucket(bucket);
    if (current.error || !current.data) throw new Error("Storage unavailable");
    if (current.data.public) {
      const updated = await db().storage.updateBucket(bucket, { public: false, fileSizeLimit: current.data.file_size_limit || undefined, allowedMimeTypes: current.data.allowed_mime_types || undefined });
      if (updated.error) throw updated.error;
    }
    const checked = await db().storage.getBucket(bucket);
    if (checked.error || !checked.data || checked.data.public) throw new Error("Storage not private");
    return json({ ok: true });
  } catch { return json({ ok: false, message: "Could not make KYC storage private." }, 503); }
}
