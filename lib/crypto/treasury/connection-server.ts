import "server-only";
import {randomBytes} from "node:crypto";
import {walletDatabase} from "./wallet-db";
import {verifiedTradeWallet,readTradeCookie} from "./session";
import {verifyPartner} from "./partner-auth";
import {liveTreasuryRoute} from "./live-runtime";
import {localBindingRoute} from "./local-binding";
import {digest,pkce,validAuthorization,callbackUrl,paymoneyOrigin} from "./connection-protocol";
const json=(b:unknown,status=200)=>Response.json(b,{status,headers:{"cache-control":"no-store","referrer-policy":"no-referrer"}});
async function body(request:Request){const raw=await request.text();if(Buffer.byteLength(raw)>8192)throw Error("BODY_TOO_LARGE");const b=JSON.parse(raw);if(!b||typeof b!=="object"||Array.isArray(b))throw Error("INVALID_REQUEST");return{raw,b};}
export async function authorize(request:Request){
 if(request.method!=="POST")return json({error:"METHOD_NOT_ALLOWED"},405);
 if(request.headers.get("origin")!==paymoneyOrigin)return json({error:"ORIGIN_DENIED"},403);
 try{
  const {b}=await body(request);if(!validAuthorization(b))return json({error:"INVALID_AUTHORIZATION_REQUEST"},400);
  const wallet=await verifiedTradeWallet(request);if(!wallet)return json({error:"SIGN_IN_REQUIRED"},401);
  const code=randomBytes(32).toString("base64url");const r=await walletDatabase().rpc("paymoney_issue_connection_code",{p_session_hash:digest(readTradeCookie(request)),p_code_hash:digest(code),p_challenge:b.code_challenge});
  if(r.error)throw Error();const url=new URL(callbackUrl);url.searchParams.set("code",code);url.searchParams.set("state",b.state);return json({redirect:url.toString()});
 }catch{return json({error:"CONNECTION_UNAVAILABLE"},503);}
}
export async function connected(request:Request,action:string){
 if(request.method!=="POST")return json({error:"METHOD_NOT_ALLOWED"},405);
 try{
  const {raw,b}=await body(request);const actor=verifyPartner(request,raw,{keyId:process.env.PAYMONEY_EXECUTION_KEY_ID||"",secret:process.env.PAYMONEY_EXECUTION_SECRET||""});
  if(actor?.userId!=="PAYMONEY_CONNECTION")return json({error:"CONNECTION_AUTH_REQUIRED"},401);
  const db=walletDatabase();
  if(action==="exchange"){
   if(Object.keys(b).some(k=>!["code","verifier"].includes(k))||typeof b.code!=="string"||!/^[A-Za-z0-9_-]{43}$/.test(b.code)||typeof b.verifier!=="string"||!/^[A-Za-z0-9_-]{43}$/.test(b.verifier))return json({error:"INVALID_CODE"},400);
   const token="pmg_"+randomBytes(32).toString("base64url");const r=await db.rpc("paymoney_exchange_connection_code",{p_code_hash:digest(b.code),p_challenge:pkce(b.verifier),p_token_hash:digest(token)});
   if(r.error||!r.data)return json({error:"INVALID_OR_EXPIRED_CODE"},401);return json({...r.data,token});
  }
  if(Object.keys(b).some(k=>!["token","payload"].includes(k))||typeof b.token!=="string"||!/^pmg_[A-Za-z0-9_-]{43}$/.test(b.token))return json({error:"SESSION_REQUIRED"},401);
  const r=await db.rpc("paymoney_resolve_connection",{p_token_hash:digest(b.token)});if(r.error||!r.data?.walletId)return json({error:"SESSION_REQUIRED"},401);
  const wallet=r.data.walletId;
  if(action==="account"){
   const profile=await db.rpc("paymoney_wallet_overview",{p_wallet:wallet});if(profile.error)throw Error();
   return json({realm:"PAYMONEY",walletId:wallet,fullName:profile.data.wallet.fullName,balanceMinor:profile.data.wallet.balanceMinor,expiresAt:r.data.expiresAt});
  }
  if(action==="logout"){const result=await db.rpc("paymoney_revoke_connection",{p_token_hash:digest(b.token)});if(result.error)throw Error();return json({ok:true});}
  const operations=["balance","status","quote","orders","query","cancel","sign","receipt"];
  const bindings=["binding-status","binding-challenge","binding-verify"];
  if(!operations.includes(action)&&!bindings.includes(action))return json({error:"NOT_FOUND"},404);
  const isGet=["balance","status","binding-status"].includes(action);
  const headers=new Headers({"origin":paymoneyOrigin,"content-type":"application/json"});const idem=request.headers.get("idempotency-key");if(idem)headers.set("idempotency-key",idem);
  const inner=new Request(paymoneyOrigin+"/api/crypto/connected/"+action,{method:isGet?"GET":"POST",headers,body:isGet?undefined:JSON.stringify(b.payload||{})});
  return bindings.includes(action)?localBindingRoute(inner,action.replace("binding-",""),wallet):liveTreasuryRoute(inner,action,wallet);
 }catch{return json({error:"CONNECTED_ACCOUNT_UNAVAILABLE"},503);}
}
