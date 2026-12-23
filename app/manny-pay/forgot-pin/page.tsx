import Link from "next/link";

export default function ForgotPin() {
  return <main className="flex min-h-screen items-center justify-center bg-black px-6 text-white"><section className="w-full max-w-md rounded-3xl border border-white/10 bg-white/5 p-8"><h1 className="text-3xl font-bold">Forgot PIN?</h1><p className="mt-5 text-sm leading-6 text-white/70">PIN recovery is being prepared. A reset link will only be sent after the account owner and recovery email have been verified.</p><p className="mt-4 text-sm leading-6 text-white/70">If you cannot access your account, please contact Pay Money support. Do not share your PIN or verification code.</p><Link href="/manny-pay/login" className="mt-7 block rounded-xl bg-blue-600 py-3 text-center font-semibold">Back to login</Link></section></main>;
}
