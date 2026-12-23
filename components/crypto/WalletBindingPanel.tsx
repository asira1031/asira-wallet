"use client";
import {useEffect,useRef,useState} from "react";
const cryptoOrigin="https://www.metawalletapp.app";
type Challenge={id:string;walletId:string;address:string;message:string;expiresAt:string};
export default function WalletBindingPanel({apiBase,accountWalletId}:{apiBase?:string;accountWalletId?:string}={}){
 const bindingPath=(action:string)=>apiBase?apiBase+"/binding-"+action:"/api/crypto/wallet-binding/"+action;
 const [mobile,setMobile]=useState(""),[pin,setPin]=useState(""),[walletId,setWalletId]=useState(accountWalletId||""),[address,setAddress]=useState(""),[message,setMessage]=useState(""),[busy,setBusy]=useState(false);
 const popup=useRef<Window|null>(null),challenge=useRef<Challenge|null>(null),processing=useRef(false);
 async function request(path:string,body?:unknown){const r=await fetch(path,{method:body===undefined?"GET":"POST",credentials:"same-origin",cache:"no-store",headers:{"content-type":"application/json"},body:body===undefined?undefined:JSON.stringify(body)});const data=await r.json();if(!r.ok)throw Error(data.error||"Wallet verification unavailable");return data;}
 useEffect(()=>{if(accountWalletId){setWalletId(accountWalletId);return;}void request("/api/crypto/trade-session").then(data=>{if(data.authenticated)setWalletId(data.walletId);}).catch(()=>{});},[]);
 useEffect(()=>{if(walletId)void request(bindingPath("status")).then(data=>{if(data.binding?.status==="VERIFIED"){setAddress(data.binding.address);setMessage("CryptoWallet ownership verified.");}}).catch(e=>setMessage(e instanceof Error?e.message:"Wallet link unavailable"));},[walletId]);
 useEffect(()=>{
  const receive=async(event:MessageEvent)=>{
   if(event.origin!==cryptoOrigin||event.source!==popup.current||!event.data||typeof event.data!=="object")return;
   if(event.data.type==="CW_BINDING_READY"&&!processing.current){
    processing.current=true;setBusy(true);try{const result=await request(bindingPath("challenge"),{address:event.data.address});challenge.current=result.challenge;popup.current?.postMessage({type:"PAYMONEY_BINDING_CHALLENGE",challenge:result.challenge},cryptoOrigin);setMessage("Review and sign the wallet-link message in CryptoWallet. No funds will move.");}catch(e){processing.current=false;setBusy(false);setMessage(e instanceof Error?e.message:"Binding unavailable");}
   }
   if(event.data.type==="CW_BINDING_SIGNED"&&challenge.current&&event.data.challengeId===challenge.current.id){
    try{const result=await request(bindingPath("verify"),{challengeId:challenge.current.id,signature:event.data.signature});setAddress(result.binding.address);setMessage("CryptoWallet ownership verified.");popup.current?.postMessage({type:"PAYMONEY_BINDING_ACCEPTED",challengeId:challenge.current.id},cryptoOrigin);challenge.current=null;}catch(e){setMessage(e instanceof Error?e.message:"Binding proof rejected");}finally{processing.current=false;setBusy(false);}
   }
  };window.addEventListener("message",receive);return()=>window.removeEventListener("message",receive);
 },[]);
 async function signIn(e:React.FormEvent){e.preventDefault();if(busy)return;setBusy(true);const submittedPin=pin;setPin("");try{const data=await request("/api/crypto/trade-session",{mobile,pin:submittedPin});setWalletId(data.walletId);setMessage("Trading session verified. Link your CryptoWallet next.");}catch(e){setMessage(e instanceof Error?e.message:"Verification failed");}finally{setBusy(false);}}
 function openWallet(){processing.current=false;challenge.current=null;popup.current=window.open(cryptoOrigin+"/partner/paymoney/link?origin="+encodeURIComponent(window.location.origin)+"&wallet="+encodeURIComponent(walletId)+"&expected="+encodeURIComponent(address),"paymoney-cryptowallet-binding","popup,width=500,height=720");if(!popup.current)setMessage("Allow the CryptoWallet popup to link your wallet.");}
 return <section className="mb-6 rounded-[28px] border border-white/10 bg-[#0c1b31] p-5 sm:p-6"><h2 className="text-xl font-bold">Connect your trading wallet</h2><p className="mt-2 text-sm text-white/60">Verify your Pay Money account, then approve a wallet-link signature inside CryptoWallet.</p>
  {!walletId?<form onSubmit={signIn} className="mt-4 grid gap-3 sm:grid-cols-3"><label className="text-sm">Mobile number<input autoComplete="tel" value={mobile} onChange={e=>setMobile(e.target.value)} required className="mt-2 block w-full rounded-xl bg-[#071326] p-3"/></label><label className="text-sm">Wallet PIN<input type="password" inputMode="numeric" autoComplete="off" maxLength={6} value={pin} onChange={e=>setPin(e.target.value)} required className="mt-2 block w-full rounded-xl bg-[#071326] p-3"/></label><button disabled={busy} className="mt-7 rounded-xl bg-blue-600 px-5 py-3 text-sm font-bold disabled:opacity-40">Verify trading session</button></form>:<div className="mt-4"><p className="break-all text-sm">Pay Money wallet: {walletId}</p><button type="button" disabled={busy} onClick={openWallet} className="mt-3 rounded-xl bg-cyan-300 px-5 py-3 text-sm font-bold text-[#071326] disabled:opacity-40">{address?"Open or recover trading wallet":"Secure trading wallet"}</button>{address&&<p className="mt-3 break-all text-sm text-emerald-300">Verified: {address}</p>}</div>}
  <p role="status" className="mt-3 text-sm text-amber-200">{message}</p><p className="mt-3 text-xs text-white/45">Your existing wallet balance and transactions are unchanged by linking.</p>
 </section>;
}
