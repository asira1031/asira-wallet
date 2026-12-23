import "server-only";
import {createHash} from "node:crypto";
import {walletDatabase} from "./wallet-db";
import {verifiedTradeWallet,tradeSessionRoute} from "./session";
const json=(body:unknown,status=200)=>Response.json(body,{status,headers:{"cache-control":"no-store"}});
const origins=["https://www.manny-pay.com","https://manny-pay.com","https://paymoney.dev"];
async function input(request:Request){if(!origins.includes(request.headers.get("origin")||""))throw Error("ORIGIN_DENIED");const raw=await request.text();if(Buffer.byteLength(raw)>4096)throw Error("INVALID_REQUEST");const b=JSON.parse(raw);if(!b||typeof b!=="object"||Array.isArray(b))throw Error("INVALID_REQUEST");return b as Record<string,unknown>;}
export async function walletApi(request:Request,action:"overview"|"transfer"|"signup"|"cash-in"|"history"){
 try{
  if(action==="signup"){
   const b=await input(request);if(typeof b.pin!=="string"||!/^\d{6}$/.test(b.pin)||typeof b.fullName!=="string"||typeof b.mobile!=="string"||typeof b.email!=="string")return json({ok:false,message:"Valid name, mobile, email and six-digit PIN are required."},422);
   const r=await walletDatabase().rpc("paymoney_register_wallet",{p_name:b.fullName,p_mobile:b.mobile,p_email:b.email,p_pin_hash:createHash("sha256").update(b.pin).digest("hex"),p_birthday:String(b.birthday||""),p_birth_place:String(b.birthPlace||"")});
   if(r.error)return json({ok:false,message:r.error.message.includes("WALLET_ALREADY_REGISTERED")?"Mobile number or email already registered.":"Unable to register wallet."},409);
   return json({ok:true,wallet:r.data});
  }
  const wallet=await verifiedTradeWallet(request);if(!wallet)return json({ok:false,message:"Please sign in again.",error:"SESSION_REQUIRED"},401);
  const db=walletDatabase();
  if(action==="overview"||action==="history"){
   if(request.method!=="GET")return json({ok:false,message:"Financial history is recorded by verified server operations."},405);
   const r=await db.rpc("paymoney_wallet_overview",{p_wallet:wallet});if(r.error)throw Error("WALLET_UNAVAILABLE");return json({ok:true,...r.data});
  }
  const b=await input(request);
  if(action==="transfer"){
   const amount=String(b.amount||"");if(!/^(0|[1-9][0-9]{0,9})(\.[0-9]{1,2})?$/.test(amount)||typeof b.receiverWalletId!=="string")return json({ok:false,message:"Enter a valid wallet ID and PHP amount."},422);
   const [whole,part=""]=amount.split(".");const minor=(BigInt(whole)*BigInt(100)+BigInt(part.padEnd(2,"0"))).toString();const key=request.headers.get("idempotency-key")||"";
   if(!/^[A-Za-z0-9._-]{8,128}$/.test(key))return json({ok:false,message:"Keep the original transfer reference before retrying."},422);
   const r=await db.rpc("paymoney_transfer_wallet",{p_sender:wallet,p_recipient:b.receiverWalletId,p_minor:minor,p_key:key});
   if(r.error)return json({ok:false,message:r.error.message.includes("INSUFFICIENT_FUNDS")?"Insufficient wallet balance.":"Transfer rejected. Check the original reference before retrying."},409);
   return json({ok:true,...r.data});
  }
  if(action==="cash-in"){
   const amount=String(b.amount||"");if(!/^[1-9][0-9]{0,7}(\.[0-9]{1,2})?$/.test(amount))return json({ok:false,message:"Invalid amount."},422);
   const reference="PM-CASHIN-"+crypto.randomUUID();const r=await db.from("wallet_transactions").insert({wallet_id:wallet,type:"CASH_IN",amount,reference,status:"PENDING",title:"Awaiting verified funding"});if(r.error)throw Error("WALLET_UNAVAILABLE");return json({ok:true,reference,message:"Request recorded. Balance changes only after verified funding."});
  }
  return json({ok:false},404);
 }catch(e){return json({ok:false,message:e instanceof Error&&e.message==="ORIGIN_DENIED"?"Request origin denied.":"Wallet service unavailable."},e instanceof Error&&e.message==="ORIGIN_DENIED"?403:503);}
}
export async function walletLogin(request:Request){
 try{const b=await input(request);const mobile=String(b.phone||b.mobile||"").trim(),pin=String(b.pin||"");
 const login=await tradeSessionRoute(new Request(request.url,{method:"POST",headers:request.headers,body:JSON.stringify({mobile,pin})}));
 const result=await login.json();if(!login.ok)return json({ok:false,message:result.error==="RATE_LIMITED"?"Please wait before trying again.":"Invalid phone number or PIN."},login.status);
 const overview=await walletDatabase().rpc("paymoney_wallet_overview",{p_wallet:result.walletId});if(overview.error)throw Error();
 return Response.json({ok:true,wallet:overview.data.wallet},{headers:{"cache-control":"no-store","set-cookie":login.headers.get("set-cookie")||""}});
 }catch{return json({ok:false,message:"Unable to sign in."},503);}
}
