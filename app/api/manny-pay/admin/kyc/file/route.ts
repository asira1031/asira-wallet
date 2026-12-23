import { admin, db, json } from "@/lib/kyc-server";

export const runtime = "nodejs";
export async function GET(request: Request) {
  try {
    if (!await admin(request)) return json({ ok: false, message: "Admin access required." }, 403);
    const url = new URL(request.url), id = url.searchParams.get("id") || "", kind = url.searchParams.get("file");
    if (!/^[0-9a-f-]{36}$/i.test(id) || !["id", "selfie"].includes(kind || "")) return json({ ok: false }, 400);
    const result = await db().from("manny_pay_kyc").select("id_front_url,selfie_url").eq("id", id).maybeSingle();
    if (result.error || !result.data) return json({ ok: false }, 404);
    let path = kind === "id" ? result.data.id_front_url : result.data.selfie_url;
    if (typeof path !== "string") return json({ ok: false }, 404);
    if (path.startsWith("https://")) {
      const old = new URL(path), prefix = "/storage/v1/object/public/manny-pay-kyc/";
      if (old.host !== "jpagdxzltzofbvlsthjn.supabase.co" || !old.pathname.startsWith(prefix)) return json({ ok: false }, 404);
      path = decodeURIComponent(old.pathname.slice(prefix.length));
    }
    if (!path || path.includes("..") || path.startsWith("/")) return json({ ok: false }, 404);
    const file = await db().storage.from("manny-pay-kyc").download(path);
    if (file.error || !file.data) return json({ ok: false }, 404);
    const ext = path.match(/\.([a-z0-9]{1,10})$/i)?.[0] || "";
    return new Response(file.data, { headers: { "Content-Type": "application/octet-stream", "Content-Disposition": `attachment; filename="kyc-${kind}${ext}"`, "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store" } });
  } catch { return json({ ok: false, message: "Unable to retrieve file." }, 503); }
}
