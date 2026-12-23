"use client";
import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

export default function AdminAccess() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [challenge, setChallenge] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault(); if (busy) return; setBusy(true); setMessage("");
    try {
      const res = await fetch("/api/manny-pay/admin/session", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(challenge ? { action: "verify", challengeId: challenge, code } : { action: "send", email }) });
      const data = await res.json();
      if (!res.ok || !data.ok) { setMessage(data.message || "Unable to sign in."); return; }
      if (challenge) { setCode(""); router.replace("/admin"); } else { setChallenge(data.challengeId); setMessage("Check your email for the six-digit code."); }
    } catch { setMessage("Service unavailable. Please try again."); } finally { setBusy(false); }
  }
  return <main className="flex min-h-screen items-center justify-center bg-[#061532] px-5 py-10 text-white"><section className="w-full max-w-md rounded-3xl border border-white/10 bg-[#0c1d3d] p-8 shadow-xl"><p className="text-sm font-semibold text-blue-300">PAY MONEY</p><h1 className="mt-3 text-3xl font-bold">Admin login</h1><p className="mt-2 text-sm text-slate-300">Sign in with your authorized email and a one-time code.</p><form onSubmit={submit} className="mt-7 space-y-5">{!challenge ? <label className="block text-sm text-slate-300">Admin email<input required type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} className="mt-2 w-full rounded-xl border border-white/20 bg-[#07152c] px-4 py-3 text-white" /></label> : <label className="block text-sm text-slate-300">Email verification code<input required autoComplete="one-time-code" inputMode="numeric" maxLength={6} value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ""))} className="mt-2 w-full rounded-xl border border-white/20 bg-[#07152c] px-4 py-3 text-white" /></label>}{message && <p role="status" className="text-sm text-slate-200">{message}</p>}<button disabled={busy} className="w-full rounded-xl bg-blue-600 px-4 py-3 font-semibold disabled:opacity-50">{busy ? "Please wait..." : challenge ? "Sign in" : "Send code"}</button>{challenge && <button type="button" onClick={() => { setChallenge(""); setCode(""); setMessage(""); }} className="w-full text-sm text-blue-300">Use another email or request a new code</button>}</form><Link href="/manny-pay/login" className="mt-6 block text-center text-sm text-blue-300">Back to wallet login</Link></section></main>;
}
