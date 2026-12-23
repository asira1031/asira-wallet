export const runtime = "nodejs";
export async function POST() {
  return Response.json({ ok: false, message: "Email verification is temporarily unavailable." }, { status: 503, headers: { "Cache-Control": "no-store" } });
}
