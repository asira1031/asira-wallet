import { admin, db, json, sameOrigin } from "@/lib/kyc-server";

export const runtime = "nodejs";
export async function GET(request: Request) {
  try {
    if (!await admin(request)) return json({ ok: false, message: "Admin access required. Sign in with the authorized account." }, 403);
    const result = await db().from("manny_pay_kyc").select("id,client_email,full_name,phone,address,status,created_at").order("created_at", { ascending: false });
    if (result.error) throw result.error;
    return json({ ok: true, records: result.data || [] });
  } catch { return json({ ok: false, message: "Unable to load KYC records." }, 503); }
}
export async function PATCH(request: Request) {
  try {
    if (!sameOrigin(request) || !await admin(request)) return json({ ok: false, message: "Admin access required." }, 403);
    const { id, status } = await request.json();
    if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id) || !["APPROVED", "REJECTED"].includes(status)) return json({ ok: false, message: "Invalid request." }, 400);
    const result = await db().from("manny_pay_kyc").update({ status }).eq("id", id).select("id,status").maybeSingle();
    if (result.error) throw result.error;
    if (!result.data) return json({ ok: false, message: "Submission not found." }, 404);
    return json({ ok: true });
  } catch { return json({ ok: false, message: "Unable to update KYC." }, 503); }
}
