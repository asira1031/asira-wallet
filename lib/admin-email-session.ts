import "server-only";
import { createHash, createHmac, randomBytes, randomInt, randomUUID } from "node:crypto";
import { Resend } from "resend";
import { walletDatabase } from "@/lib/crypto/treasury/wallet-db";

const email = "asira1031@gmail.com";
const cookie = "paymoney_admin_email_session";
const origins = ["https://paymoney.dev", "https://www.manny-pay.com", "https://manny-pay.com"];
const sha = (v: string) => createHash("sha256").update(v).digest("hex");
const response = (body: unknown, status = 200, extra: Record<string,string> = {}) => Response.json(body, { status, headers: { "Cache-Control": "no-store", ...extra } });
const read = (request: Request) => (request.headers.get("cookie") || "").split(";").map(x => x.trim()).find(x => x.startsWith(cookie + "="))?.slice(cookie.length + 1) || "";
function keyed(value: string) {
  const secret = process.env.PAYMONEY_AUTH_RATE_SECRET;
  if (!secret || secret.length < 32) throw new Error("Auth configuration unavailable");
  return createHmac("sha256", secret).update(value).digest("hex");
}
export async function verifiedAdminEmail(request: Request) {
  const token = read(request);
  if (!/^[a-f0-9]{64}$/.test(token)) return false;
  const result = await walletDatabase().from("paymoney_admin_email_sessions").select("token_hash").eq("token_hash", sha(token)).gt("expires_at", new Date().toISOString()).maybeSingle();
  if (result.error) throw new Error("Admin session unavailable");
  return !!result.data;
}
export async function adminEmailAuth(request: Request) {
  try {
    if (request.method === "GET") return response({ authenticated: await verifiedAdminEmail(request) });
    if (!origins.includes(request.headers.get("origin") || "")) return response({ ok: false, message: "Request denied." }, 403);
    if (request.method === "DELETE") {
      const token = read(request);
      if (/^[a-f0-9]{64}$/.test(token)) await walletDatabase().from("paymoney_admin_email_sessions").delete().eq("token_hash", sha(token));
      return response({ ok: true }, 200, { "Set-Cookie": `${cookie}=; HttpOnly; Secure; SameSite=Strict; Path=/api; Max-Age=0` });
    }
    const raw = await request.text();
    if (Buffer.byteLength(raw) > 2048) return response({ ok: false, message: "Invalid request." }, 400);
    const body = JSON.parse(raw);
    if (body?.action === "send") {
      if (typeof body.email !== "string" || body.email.trim().toLowerCase() !== email) return response({ ok: false, message: "Admin access is not available for this email." }, 403);
      if (!process.env.RESEND_API_KEY) throw new Error("Email unavailable");
      const id = randomUUID(), code = randomInt(0, 1000000).toString().padStart(6, "0");
      const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
      const issued = await walletDatabase().rpc("paymoney_admin_issue_otp", { p_id: id, p_otp_hash: keyed(`admin-otp:${id}:${code}`), p_ip_hash: keyed(`admin-ip:${ip}`) });
      if (issued.error) throw issued.error;
      if (!issued.data) return response({ ok: false, message: "Please wait before requesting another code." }, 429);
      const sent = await new Resend(process.env.RESEND_API_KEY).emails.send({ from: process.env.MANNY_EMAIL_FROM || "Pay Money <noreply@paymoney.dev>", to: email, subject: "Your Pay Money admin sign-in code", text: `Your Pay Money admin sign-in code is ${code}. It expires in 10 minutes. If you did not request it, ignore this message.` });
      if (sent.error) throw new Error("Email could not be sent");
      return response({ ok: true, challengeId: id, message: "Check your email for the code." });
    }
    if (body?.action === "verify") {
      if (typeof body.challengeId !== "string" || !/^[0-9a-f-]{36}$/i.test(body.challengeId) || typeof body.code !== "string" || !/^\d{6}$/.test(body.code)) return response({ ok: false, message: "Enter the six-digit code." }, 400);
      const token = randomBytes(32).toString("hex");
      const verified = await walletDatabase().rpc("paymoney_admin_verify_otp", { p_id: body.challengeId, p_otp_hash: keyed(`admin-otp:${body.challengeId}:${body.code}`), p_token_hash: sha(token) });
      if (verified.error) throw verified.error;
      if (!verified.data) return response({ ok: false, message: "The code is invalid or expired. Request another code." }, 401);
      return response({ ok: true }, 200, { "Set-Cookie": `${cookie}=${token}; HttpOnly; Secure; SameSite=Strict; Path=/api; Max-Age=1800` });
    }
    return response({ ok: false, message: "Invalid request." }, 400);
  } catch { return response({ ok: false, message: "Admin sign-in is unavailable. Please try again later." }, 503); }
}
