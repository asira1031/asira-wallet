import {verifiedTradeWallet} from "@/lib/crypto/treasury/session";
import {walletDatabase} from "@/lib/crypto/treasury/wallet-db";
import {executionService} from "@/lib/crypto/treasury/execution-client";
import {operatorRuntime} from "@/lib/crypto/treasury/live-runtime";
export const runtime="nodejs";export const dynamic="force-dynamic";
const treasury="0xc47133a6bd653793562a1ea25cb1d3161fbd99cd";
const json=(b:unknown,status=200)=>Response.json(b,{status,headers:{"cache-control":"no-store"}});
async function handle(request:Request){
 try{
  const wallet=await verifiedTradeWallet(request);if(!wallet)return json({error:"PAYMONEY_SIGN_IN_REQUIRED"},401);
  if(request.method==="POST"&&request.headers.get("origin")!=="https://www.manny-pay.com")return json({error:"ORIGIN_DENIED"},403);
  const db=walletDatabase(),owner=await db.from("paymoney_treasury_operators").select("wallet_id").eq("wallet_id",wallet).maybeSingle();if(owner.error)throw Error();
  if(request.method==="GET")return owner.data?json(await operatorRuntime({action:"STATUS"})):json({ownerVerified:false,settings:{enabled:false,treasury_wallet:"PM-INTERNAL-TREASURY",ethereum_address:treasury,signer_verified_at:null},phpBalanceMinor:"0",orders:[]});
  const raw=await request.text();if(Buffer.byteLength(raw)>8192)return json({error:"BODY_TOO_LARGE"},413);const b=JSON.parse(raw);if(!b||typeof b!=="object"||Array.isArray(b)||Object.keys(b).some(k=>!["action","challengeId","signature","orderId","transactionHash"].includes(k)))return json({error:"INVALID_REQUEST"},400);
  if(b.action==="TREASURY_CHALLENGE"){
   const r=await executionService(wallet,{action:"CREATE_BINDING_CHALLENGE",walletId:wallet,address:treasury});const c=r.challenge;if(c?.walletId!==wallet||c.address!==treasury)throw Error();const saved=await db.from("paymoney_treasury_challenges").insert({id:c.id,challenge:c,expires_at:c.expiresAt});if(saved.error)throw Error();return json({challenge:c});
  }
  if(b.action==="VERIFY_TREASURY"){
   if(typeof b.challengeId!=="string"||typeof b.signature!=="string"||b.signature.length>512)return json({error:"INVALID_PROOF"},400);
   const c=await db.from("paymoney_treasury_challenges").select("challenge,expires_at,consumed_at").eq("id",b.challengeId).single();if(c.error||c.data.challenge.walletId!==wallet||c.data.consumed_at||Date.parse(c.data.expires_at)<=Date.now())throw Error();
   const proof=await executionService(wallet,{action:"VERIFY_BINDING",challenge:c.data.challenge,signature:b.signature});if(proof.proof?.address!==treasury||proof.proof.challengeId!==b.challengeId)throw Error();
   const activated=await db.rpc("paymoney_activate_treasury_owner",{p_wallet:wallet,p_id:b.challengeId,p_proof_hash:proof.proof.proofHash});if(activated.error)throw Error();return json({activated:true,fundsMoved:false});
  }
  if(!owner.data)return json({error:"TREASURY_OWNERSHIP_REQUIRED"},403);
  if(b.action==="READ_INVENTORY")return json({inventory:await executionService(wallet,{action:"READ_BACKING",address:treasury})});
  if(!["PREPARE","RECEIPT","QUERY"].includes(b.action))return json({error:"INVALID_ACTION"},400);
  return json(await operatorRuntime(b));
 }catch{return json({error:"TREASURY_REQUEST_UNAVAILABLE_CHECK_ORIGINAL_ORDER"},409);}
}
export const GET=handle;export const POST=handle;
