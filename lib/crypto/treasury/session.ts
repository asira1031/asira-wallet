import {createClient} from "@supabase/supabase-js";
import {createHash,createHmac,randomBytes} from "node:crypto";
import {walletDatabase} from "./wallet-db";
export const tradeCookie="paymoney_trade_session";
const hash=(s:string)=>createHash("sha256").update(s).digest("hex");
function database(){return walletDatabase();}
export function readTradeCookie(request:Request){return(request.headers.get("cookie")||"").split(";").map(x=>x.trim()).find(x=>x.startsWith(tradeCookie+"="))?.slice(tradeCookie.length+1)||"";}
export async function verifiedTradeWallet(request:Request){const token=readTradeCookie(request);if(!/^[a-f0-9]{64}$/.test(token))return null;const r=await database().rpc("paymoney_resolve_trade_session",{p_token_hash:hash(token)});if(r.error)throw Error("WALLET_SESSION_UNAVAILABLE");const wallet=r.data?.walletId;return typeof wallet==="string"&&/^[A-Za-z0-9_-]{3,100}$/.test(wallet)?wallet:null;}
export async function tradeSessionRoute(request:Request){
 const origin=process.env.PAYMONEY_APP_ORIGIN;if(!origin||!origin.startsWith("https://"))return Response.json({error:"PAYMONEY_APP_ORIGIN_REQUIRED"},{status:503});
 if(request.method!=="GET"&&(!["https://www.manny-pay.com","https://manny-pay.com","https://paymoney.dev"].includes(request.headers.get("origin")||"")))return Response.json({error:"ORIGIN_DENIED"},{status:403});
 const headers={"cache-control":"no-store"};
 try{
  if(request.method==="GET"){const wallet=await verifiedTradeWallet(request);return Response.json({authenticated:!!wallet,walletId:wallet},{status:wallet?200:401,headers});}
  if(request.method==="DELETE"){const token=readTradeCookie(request);if(/^[a-f0-9]{64}$/.test(token)){const r=await database().rpc("paymoney_revoke_trade_session",{p_token_hash:hash(token)});if(r.error)throw Error();}return Response.json({ok:true},{headers:{...headers,"set-cookie":`${tradeCookie}=; HttpOnly; Secure; SameSite=Strict; Path=/api; Max-Age=0`}});}
  if(request.method!=="POST")return Response.json({error:"METHOD_NOT_ALLOWED"},{status:405,headers});
  const raw=await request.text();if(Buffer.byteLength(raw)>1024)return Response.json({error:"BODY_TOO_LARGE"},{status:413,headers});
  let b:Record<string,unknown>;try{b=JSON.parse(raw);}catch{return Response.json({error:"INVALID_JSON"},{status:400,headers});}
  if(!b||typeof b!=="object"||typeof b.mobile!=="string"||!/^\+?[0-9]{10,15}$/.test(b.mobile)||typeof b.pin!=="string"||!/^\d{6}$/.test(b.pin)||Object.keys(b).some(k=>!["mobile","pin"].includes(k)))return Response.json({error:"INVALID_CREDENTIALS"},{status:401,headers});
  const secret=process.env.PAYMONEY_AUTH_RATE_SECRET;if(!secret||secret.length<32)throw Error();
  const ip=request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()||"unknown";
  const keyed=(s:string)=>createHmac("sha256",secret).update(s).digest("hex");const token=randomBytes(32).toString("hex");
  const r=await database().rpc("paymoney_open_trade_session",{p_mobile:b.mobile,p_pin_hash:hash(b.pin),p_login_hash:keyed("login:"+b.mobile),p_ip_hash:keyed("ip:"+ip),p_token_hash:hash(token)});
  if(r.error)throw Error();if(r.data?.status!=="AUTHENTICATED")return Response.json({error:r.data?.status==="RATE_LIMITED"?"RATE_LIMITED":"INVALID_CREDENTIALS"},{status:r.data?.status==="RATE_LIMITED"?429:401,headers});
  return Response.json({authenticated:true,walletId:r.data.walletId},{headers:{...headers,"set-cookie":`${tradeCookie}=${token}; HttpOnly; Secure; SameSite=Strict; Path=/api; Max-Age=900`}});
 }catch{return Response.json({error:"WALLET_SESSION_UNAVAILABLE"},{status:503,headers});}
}
