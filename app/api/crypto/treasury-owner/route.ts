import {verifiedTradeWallet} from "@/lib/crypto/treasury/session";
import {walletDatabase} from "@/lib/crypto/treasury/wallet-db";
import {executionService} from "@/lib/crypto/treasury/execution-client";
import {operatorRuntime} from "@/lib/crypto/treasury/live-runtime";
import {runtimeSettings,configuredTreasury,cryptoFeeAddress} from "@/lib/crypto/treasury/runtime-settings";
export const runtime="nodejs";export const dynamic="force-dynamic";
const json=(b:unknown,status=200)=>Response.json(b,{status,headers:{"cache-control":"no-store"}});
async function handle(request:Request){
 try{
  const wallet=await verifiedTradeWallet(request);if(!wallet)return json({error:"PAYMONEY_SIGN_IN_REQUIRED"},401);
  if(request.method==="POST"&&request.headers.get("origin")!=="https://www.manny-pay.com")return json({error:"ORIGIN_DENIED"},403);
  const db=walletDatabase(),settings=await runtimeSettings();
  const owner=await db.from("paymoney_treasury_operators").select("wallet_id").eq("wallet_id",wallet).maybeSingle();if(owner.error)throw Error();
  if(request.method==="GET"){
   if(owner.data)return json({...await operatorRuntime({action:"STATUS"}),canVerify:true});
   const proposed=await db.from("paymoney_treasury_proposals").select("address,created_at").eq("wallet_id",wallet).order("created_at",{ascending:false}).limit(1).maybeSingle();
   if(proposed.error)throw Error();
   return json({ownerVerified:false,canVerify:settings.nominated_wallet_id===wallet,proposal:proposed.data||null,settings:{...settings,treasury_wallet:"PM-INTERNAL-TREASURY"},phpBalanceMinor:"0",orders:[]});
  }
  const raw=await request.text();if(Buffer.byteLength(raw)>8192)return json({error:"BODY_TOO_LARGE"},413);const b=JSON.parse(raw);
  if(!b||typeof b!=="object"||Array.isArray(b)||Object.keys(b).some(k=>!["action","address","challengeId","signature","orderId","transactionHash"].includes(k)))return json({error:"INVALID_REQUEST"},400);
  if(b.action==="PROPOSE_TREASURY"){
   if(typeof b.address!=="string"||!/^0x[a-f0-9]{40}$/i.test(b.address)||b.address.toLowerCase()===cryptoFeeAddress)return json({error:"DEDICATED_TREASURY_ADDRESS_REQUIRED"},422);
   const proposal=await db.rpc("paymoney_propose_treasury",{p_wallet:wallet,p_address:b.address});if(proposal.error)throw Error();
   return json({proposalId:proposal.data,ownerApprovalRequired:true,fundsMoved:false});
  }
  if(b.action==="TREASURY_CHALLENGE"){
   if(settings.nominated_wallet_id!==wallet)return json({error:"TREASURY_OWNER_APPROVAL_REQUIRED"},403);
   const {address:treasury,revision}=await configuredTreasury();
   const r=await executionService(wallet,{action:"CREATE_BINDING_CHALLENGE",walletId:wallet,address:treasury});const c=r.challenge;if(c?.walletId!==wallet||c.address!==treasury)throw Error();
   const saved=await db.from("paymoney_treasury_challenges").insert({id:c.id,challenge:c,expires_at:c.expiresAt,treasury_revision:revision});if(saved.error)throw Error();return json({challenge:c});
  }
  if(b.action==="VERIFY_TREASURY"){
   if(settings.nominated_wallet_id!==wallet)return json({error:"TREASURY_OWNER_APPROVAL_REQUIRED"},403);
   const {address:treasury}=await configuredTreasury();
   if(typeof b.challengeId!=="string"||typeof b.signature!=="string"||b.signature.length>512)return json({error:"INVALID_PROOF"},400);
   const c=await db.from("paymoney_treasury_challenges").select("challenge,expires_at,consumed_at").eq("id",b.challengeId).single();
   if(c.error||c.data.challenge.walletId!==wallet||c.data.consumed_at||Date.parse(c.data.expires_at)<=Date.now())throw Error();
   const proof=await executionService(wallet,{action:"VERIFY_BINDING",challenge:c.data.challenge,signature:b.signature});if(proof.proof?.address!==treasury||proof.proof.challengeId!==b.challengeId)throw Error();
   const activated=await db.rpc("paymoney_activate_treasury_owner",{p_wallet:wallet,p_id:b.challengeId,p_proof_hash:proof.proof.proofHash});if(activated.error)throw Error();return json({activated:true,fundsMoved:false});
  }
  if(!owner.data)return json({error:"TREASURY_OWNERSHIP_REQUIRED"},403);
  if(b.action==="READ_INVENTORY"){const {address}=await configuredTreasury();return json({inventory:await executionService(wallet,{action:"READ_BACKING",address})});}
  if(!["PREPARE","RECEIPT","QUERY"].includes(b.action))return json({error:"INVALID_ACTION"},400);
  return json(await operatorRuntime(b));
 }catch(e){const error=e instanceof Error?e.message:"";return json({error:error==="TREASURY_ADDRESS_REQUIRED"?error:"TREASURY_REQUEST_UNAVAILABLE_CHECK_ORIGINAL_ORDER"},409);}
}
export const GET=handle;export const POST=handle;
