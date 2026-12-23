import { randomUUID } from "node:crypto";
import { db, json, sameOrigin, wallet } from "@/lib/kyc-server";

export const runtime = "nodejs";
const bucket = "manny-pay-kyc";
const maxFile = 2 * 1024 * 1024;

export async function GET(request: Request) {
  try {
    const id = await wallet(request);
    if (!id) return json({ ok: false, message: "Please sign in again." }, 401);
    const result = await db().from("manny_pay_kyc").select("status").eq("wallet_id", id).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (result.error) throw result.error;
    return json({ ok: true, status: result.data?.status || "NOT_SUBMITTED" });
  } catch { return json({ ok: false, message: "KYC status unavailable." }, 503); }
}

export async function POST(request: Request) {
  try {
    if (!sameOrigin(request)) return json({ ok: false, message: "Request origin denied." }, 403);
    const id = await wallet(request);
    if (!id) return json({ ok: false, message: "Please sign in again before submitting." }, 401);
    const bucketState = await db().storage.getBucket(bucket);
    if (bucketState.error || !bucketState.data || bucketState.data.public) return json({ ok: false, message: "KYC storage is not ready. Please contact the administrator." }, 503);
    if (Number(request.headers.get("content-length") || 0) > 4400000) return json({ ok: false, message: "Each file must be 2 MB or smaller." }, 413);
    const form = await request.formData();
    const name = String(form.get("fullName") || "").trim();
    const birth = String(form.get("birthDate") || "");
    const address = String(form.get("address") || "").trim();
    const idFile = form.get("idFile"), selfie = form.get("selfieFile");
    if (!name || name.length > 200 || !/^\d{4}-\d{2}-\d{2}$/.test(birth) || !address || address.length > 1000 || !(idFile instanceof File) || !(selfie instanceof File)) return json({ ok: false, message: "Complete all KYC requirements." }, 400);
    if (!idFile.size || !selfie.size || idFile.size > maxFile || selfie.size > maxFile) return json({ ok: false, message: "Each file must be between 1 byte and 2 MB." }, 400);
    const account = await db().from("wallet_users").select("mobile,email").eq("wallet_id", id).single();
    if (account.error || !account.data) throw new Error("Account unavailable");
    const prefix = randomUUID();
    const suffix = (file: File) => { const match = file.name.match(/\.([a-z0-9]{1,10})$/i); return match ? `.${match[1].toLowerCase()}` : ""; };
    const idPath = `${prefix}/id${suffix(idFile)}`, selfiePath = `${prefix}/selfie${suffix(selfie)}`;
    for (const [path, file] of [[idPath, idFile], [selfiePath, selfie]] as const) {
      const result = await db().storage.from(bucket).upload(path, await file.arrayBuffer(), { contentType: "application/octet-stream", upsert: false });
      if (result.error) throw result.error;
    }
    const result = await db().from("manny_pay_kyc").insert({ wallet_id: id, client_email: account.data.email || "", phone: account.data.mobile || "", full_name: name, birth_date: birth, address, id_front_url: idPath, selfie_url: selfiePath, status: "PENDING" });
    if (result.error) throw result.error;
    return json({ ok: true, status: "PENDING" });
  } catch { return json({ ok: false, message: "Could not submit KYC. Check your connection and try again." }, 503); }
}
