import { admin, db, json } from "@/lib/kyc-server";
export const runtime = "nodejs";
export async function GET(request: Request) {
  try {
    if (!await admin(request)) return json({ ok: false, message: "Admin access required." }, 403);
    const view = new URL(request.url).searchParams.get("view");
    if (view === "users") {
      const result = await db().from("wallet_users").select("wallet_id,full_name,mobile,email,created_at").order("created_at", { ascending: false }).limit(100);
      if (result.error) throw result.error;
      return json({ ok: true, records: result.data });
    }
    if (view === "transactions") {
      const result = await db().from("wallet_transactions").select("id,wallet_id,type,amount,reference,status,created_at,title").order("created_at", { ascending: false }).limit(100);
      if (result.error) throw result.error;
      return json({ ok: true, records: result.data });
    }
    return json({ ok: false }, 400);
  } catch { return json({ ok: false, message: "Records are unavailable." }, 503); }
}
