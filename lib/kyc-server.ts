import "server-only";
import { verifiedTradeWallet } from "@/lib/crypto/treasury/session";
import { walletDatabase } from "@/lib/crypto/treasury/wallet-db";
import { verifiedAdminEmail } from "@/lib/admin-email-session";

export const db = () => walletDatabase();
export const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
export const sameOrigin = (request: Request) => ["https://www.manny-pay.com", "https://manny-pay.com", "https://paymoney.dev"].includes(request.headers.get("origin") || "");
export async function wallet(request: Request) { return verifiedTradeWallet(request); }
export async function admin(request: Request) {
  if (await verifiedAdminEmail(request)) return true;
  const id = await wallet(request);
  if (!id) return false;
  const result = await db().from("paymoney_kyc_admins").select("wallet_id").eq("wallet_id", id).maybeSingle();
  if (result.error) throw new Error("Admin lookup unavailable");
  return !!result.data;
}
