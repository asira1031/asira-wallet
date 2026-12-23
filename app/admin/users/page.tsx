"use client";
import { useEffect, useState } from "react";
type User = { wallet_id: string; full_name: string; mobile: string; email: string | null; created_at: string };
export default function Users() {
 const [records,setRecords]=useState<User[]>([]),[message,setMessage]=useState("Loading accounts...");
 useEffect(()=>{fetch("/api/manny-pay/admin/records?view=users",{cache:"no-store"}).then(r=>r.json()).then(d=>{if(!d.ok)throw Error();setRecords(d.records||[]);setMessage(d.records?.length?"":"No registered accounts found.");}).catch(()=>setMessage("Unable to load accounts."));},[]);
 return <div className="mx-auto max-w-7xl px-6 py-9 md:px-8"><h1 className="text-3xl font-bold">User applications</h1><p className="mt-2 text-sm text-slate-600">Registered wallet accounts. Review identity documents in KYC review.</p><div className="mt-7 overflow-x-auto rounded-2xl border border-slate-200 bg-white"><table className="w-full min-w-[650px] text-left text-sm"><thead className="bg-slate-50 text-slate-600"><tr><th className="p-4">Name</th><th className="p-4">Phone</th><th className="p-4">Email</th><th className="p-4">Registered</th></tr></thead><tbody>{records.map(u=><tr key={u.wallet_id} className="border-t border-slate-100"><td className="p-4 font-semibold">{u.full_name}</td><td className="p-4">{u.mobile}</td><td className="p-4">{u.email || "—"}</td><td className="p-4">{new Date(u.created_at).toLocaleDateString()}</td></tr>)}</tbody></table>{!records.length && <p className="p-6 text-sm text-slate-500">{message}</p>}</div></div>;
}
