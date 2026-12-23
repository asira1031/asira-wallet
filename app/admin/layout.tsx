"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";

const links = [["/admin", "Overview"], ["/admin/users", "User applications"], ["/admin/kyc", "KYC review"], ["/admin/transactions", "Transactions"], ["/admin/settlement", "Settlement"]];
export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const [authorized, setAuthorized] = useState(false), router = useRouter(), path = usePathname();
  useEffect(() => { let active = true; setAuthorized(false); fetch("/api/manny-pay/admin/session", { cache: "no-store" }).then(r => r.json()).then(d => { if (!active) return; if (!d.authenticated) router.replace("/admin-access"); else setAuthorized(true); }).catch(() => { if (active) router.replace("/admin-access"); }); return () => { active = false; }; }, [path, router]);
  async function logout() { await fetch("/api/manny-pay/admin/session", { method: "DELETE" }).catch(() => null); router.replace("/admin-access"); }
  if (!authorized) return <main className="flex min-h-screen items-center justify-center bg-[#f5f7fb] text-slate-600">Checking admin access...</main>;
  return <div className="min-h-screen bg-[#f5f7fb] text-[#0a1736] md:flex"><aside className="bg-[#091b40] px-5 py-6 text-white md:sticky md:top-0 md:flex md:h-screen md:w-60 md:shrink-0 md:flex-col"><div className="px-2 text-xl font-bold">Pay <span className="text-red-400">Money</span><p className="mt-1 text-xs font-normal text-blue-200">Admin Control Center</p></div><nav className="mt-7 flex gap-1 overflow-x-auto md:flex-col">{links.map(([href, title]) => <Link key={href} href={href} className={`whitespace-nowrap rounded-xl px-3 py-3 text-sm font-medium ${path === href ? "bg-blue-600 text-white" : "text-blue-100 hover:bg-white/10"}`}>{title}</Link>)}</nav><button onClick={logout} className="mt-5 rounded-xl border border-white/20 px-3 py-3 text-left text-sm text-white md:mt-auto">Sign out</button></aside><main className="min-w-0 flex-1"><header className="border-b border-slate-200 bg-white px-6 py-4 text-sm font-semibold md:px-8">Pay Money Admin</header>{children}</main></div>;
}
