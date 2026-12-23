import "server-only";
import {walletDatabase} from "./wallet-db";
import {verifiedTradeWallet} from "./session";
import {executionService} from "./execution-client";
const json=(b:unknown,status=200)=>Response.json(b,{status,headers:{"cache-control":"no-store"}});
export async function localBindingRoute(request:Request,action:string,verifiedWallet?:string){
 if(!["status","challenge","verify"].includes(action))return json({error:"NOT_FOUND"},404);
 if(request.method!==(action==="status"?"GET":"POST"))return json({error:"METHOD_NOT_ALLOWED"},405);
 if(request.method==="POST"&&request.headers.get("origin")!=="https://www.manny-pay.com")return json({error:"ORIGIN_DENIED"},403);
 try{
  const wallet=verifiedWallet||await verifiedTradeWallet(request);if(!wallet)return json({error:"SESSION_REQUIRED"},401);
  const db=walletDatabase(),saved=await db.from("paymoney_runtime_bindings").select("wallet_id,address,binding_id").eq("wallet_id",wallet).maybeSingle();if(saved.error)throw Error();
  if(action==="status")return json({binding:saved.data?{id:saved.data.binding_id,wallet_id:wallet,address:saved.data.address,status:"VERIFIED"}:{wallet_id:wallet,status:"PENDING"}});
  if(saved.data)return json({error:"WALLET_ALREADY_VERIFIED"},409);
  const raw=await request.text();if(Buffer.byteLength(raw)>4096)return json({error:"BODY_TOO_LARGE"},413);const b=JSON.parse(raw);
  if(!b||typeof b!=="object"||Array.isArray(b))return json({error:"INVALID_REQUEST"},400);
  if(action==="challenge"){
   if(Object.keys(b).some(k=>k!=="address")||typeof b.address!=="string"||!/^0x[a-f0-9]{40}$/i.test(b.address))return json({error:"INVALID_ADDRESS"},400);
   const r=await executionService(wallet,{action:"CREATE_BINDING_CHALLENGE",walletId:wallet,address:b.address});const c=r.challenge;
   if(c?.walletId!==wallet||c.address!==b.address.toLowerCase())throw Error();
   const save=await db.from("paymoney_binding_challenges").insert({id:c.id,wallet_id:wallet,challenge:c,expires_at:c.expiresAt});if(save.error)throw Error();return json({challenge:c});
  }
  if(Object.keys(b).some(k=>!["challengeId","signature"].includes(k))||typeof b.challengeId!=="string"||typeof b.signature!=="string"||b.signature.length>512)return json({error:"INVALID_PROOF"},400);
  const c=await db.from("paymoney_binding_challenges").select("challenge,expires_at,consumed_at").eq("id",b.challengeId).eq("wallet_id",wallet).single();
  if(c.error||c.data.consumed_at||Date.parse(c.data.expires_at)<=Date.now())return json({error:"PROOF_EXPIRED"},409);
  const checked=await executionService(wallet,{action:"VERIFY_BINDING",challenge:c.data.challenge,signature:b.signature});const proof=checked.proof;
  if(proof?.challengeId!==b.challengeId||proof.address!==c.data.challenge.address)throw Error();
  const result=await db.rpc("paymoney_complete_binding",{p_wallet:wallet,p_id:b.challengeId,p_address:proof.address,p_proof_hash:proof.proofHash});if(result.error)throw Error();
  return json({binding:{wallet_id:wallet,address:proof.address,status:"VERIFIED"}});
 }catch{return json({error:"WALLET_BINDING_UNAVAILABLE"},503);}
}
