"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import { createAccount } from "@/lib/signup-flow";

const inputClass = "mt-2 w-full rounded-xl border border-white/10 bg-black/40 px-4 py-3 text-white outline-none focus:border-blue-400";

export default function MannyPaySignupPage() {
  const router = useRouter();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [mobile, setMobile] = useState("");
  const [birthday, setBirthday] = useState("");
  const [birthPlace, setBirthPlace] = useState("");
  const [pin, setPin] = useState("");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [created, setCreated] = useState(false);
  const [uncertain, setUncertain] = useState(false);

  async function handleCreateAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading || created || uncertain) return;
    const name = fullName.trim();
    const normalizedEmail = email.trim().toLowerCase();
    const phone = mobile.trim();
    if (name.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail) || !/^\+?[0-9]{10,15}$/.test(phone) || !birthday || !birthPlace.trim() || !/^\d{6}$/.test(pin)) {
      setMessage("Please complete all fields with a valid email, phone number and six-digit PIN.");
      return;
    }

    setLoading(true);
    setMessage("");
    try {
      const result = await createAccount({ fullName: name, email: normalizedEmail, mobile: phone, birthday, birthPlace: birthPlace.trim(), pin });
      if (result.status === "rejected") {
        setMessage(result.message);
        return;
      }
      if (result.status === "uncertain") {
        setUncertain(true);
        setMessage("Could not confirm account creation. Please try signing in before submitting again.");
        return;
      }
      setCreated(true);
      if (result.status === "created") {
        setMessage("Your account was created. Please sign in with your phone number and PIN.");
        return;
      }
      try {
        localStorage.setItem("manny_pay_logged_in", "yes");
        localStorage.setItem("manny_pay_phone", result.mobile);
        localStorage.setItem("manny_pay_full_name", result.fullName);
      } catch {
        // The server session remains authoritative when browser storage is unavailable.
      }
      setPin("");
      router.push("/manny-pay/dashboard");
    } catch {
      setUncertain(true);
      setMessage("Could not confirm account creation. Please try signing in before submitting again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen bg-black px-6 py-10 text-white">
      <div className="mx-auto max-w-md rounded-3xl border border-white/10 bg-white/5 p-8">
        <div className="mb-6 flex flex-col items-center">
          <Image src="/pay-money-logo.png" alt="Pay Money Wallet" width={90} height={90} priority className="rounded-3xl bg-white p-2 shadow-lg" />
          <h1 className="mt-4 text-3xl font-bold">PAY MONEY</h1>
          <p className="mt-2 text-center text-white/50">Create your wallet account</p>
        </div>
        <form onSubmit={handleCreateAccount} className="space-y-5">
          <label className="block text-sm text-white/60">Full Name<input required autoComplete="name" value={fullName} onChange={(event) => setFullName(event.target.value)} className={inputClass} /></label>
          <label className="block text-sm text-white/60">Email<input required type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} className={inputClass} /></label>
          <label className="block text-sm text-white/60">Phone Number<input required type="tel" autoComplete="tel" value={mobile} onChange={(event) => setMobile(event.target.value)} className={inputClass} /></label>
          <label className="block text-sm text-white/60">Birthday<input required type="date" value={birthday} onChange={(event) => setBirthday(event.target.value)} className={inputClass} /></label>
          <label className="block text-sm text-white/60">Birth Place<input required value={birthPlace} onChange={(event) => setBirthPlace(event.target.value)} className={inputClass} /></label>
          <label className="block text-sm text-white/60">6-Digit PIN<input required type="password" inputMode="numeric" autoComplete="new-password" maxLength={6} value={pin} onChange={(event) => setPin(event.target.value.replace(/\D/g, ""))} className={inputClass} /></label>
          {message && <p role="status" className="rounded-xl border border-white/10 bg-black/30 p-3 text-sm text-white/80">{message}</p>}
          <button type="submit" disabled={loading || created || uncertain} className="w-full rounded-xl bg-[#245BFF] py-3 font-semibold text-white transition hover:bg-[#1E3A8A] disabled:opacity-60">{loading ? "Creating account..." : created ? "Account created" : uncertain ? "Check sign in" : "Create Account"}</button>
        </form>
        <button type="button" onClick={() => router.push("/manny-pay/login")} className="mt-5 w-full text-sm text-[#60A5FA] transition hover:text-[#93C5FD]">Already have an account? Login</button>
      </div>
    </main>
  );
}
