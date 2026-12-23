import "server-only";
import {createHash,createHmac,randomUUID} from "node:crypto";
import {walletDatabase} from "./wallet-db";
import {verifiedTradeWallet} from "./session";
import {executionService} from "./execution-client";
import {issueExecutionTicket} from "./execution-ticket";
import {configuredTreasury,runtimeSettings,cryptoFeeAddress} from "./runtime-settings";
const assets={"ETH:1":{symbol:"ETH",decimals:18},"USDT:1":{symbol:"USDT",decimals:6},"USDC:1":{symbol:"USDC",decimals:6},"WBTC:1":{symbol:"BTC",decimals:8}} as const;
type Asset=keyof typeof assets;
const json=(data:unknown,status=200)=>Response.json(data,{status,headers:{"cache-control":"no-store"}});
const uuid=(x:unknown):x is string=>typeof x==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(x);
const digest=(x:unknown)=>createHash("sha256").update(JSON.stringify(x)).digest("hex");
let healthCache:{expires:number;ready:boolean}|undefined;
async function connectionReady(){
 if(healthCache&&healthCache.expires>Date.now())return healthCache.ready;
 let ready=false;try{const b=await executionService("PAYMONEY_HEALTH",{action:"PING"});ready=b.adapter==="PAYMONEY_ETHEREUM_INVENTORY_V1";}catch{}
 healthCache={expires:Date.now()+15000,ready};return ready;
}
async function rpc(name:string,args:Record<string,unknown>={}){const r=await walletDatabase().rpc(name,args);if(r.error)throw Error(r.error.message);return r.data;}
export async function liveBinding(wallet:string){
 const r=await walletDatabase().from("paymoney_runtime_bindings").select("wallet_id,address,binding_id").eq("wallet_id",wallet).maybeSingle();
 if(r.error||!r.data||!/^0x[a-f0-9]{40}$/.test(r.data.address))throw Error("VERIFIED_WALLET_BINDING_REQUIRED");
 return{id:r.data.binding_id,address:r.data.address,status:"VERIFIED"};
}
export function priceMinor(amountAtomic:string,price:string,decimals:number,side:"BUY"|"SELL"){
 if(!/^[1-9][0-9]{0,77}$/.test(amountAtomic)||!/^([1-9][0-9]{0,11}|0)(\.[0-9]{1,8})?$/.test(price))throw Error("INVALID_REFERENCE_PRICE");
 const [whole,fraction=""]=price.split("."),rate=BigInt(whole)*BigInt(100000000)+BigInt(fraction.padEnd(8,"0"));if(rate<=BigInt(0))throw Error("INVALID_REFERENCE_PRICE");
 const divisor=BigInt(10)**BigInt(decimals)*BigInt(1000000),n=BigInt(amountAtomic)*rate;
 const minor=side==="BUY"?(n+divisor-BigInt(1))/divisor:n/divisor;if(minor<=BigInt(0)||minor>BigInt("1000000000000"))throw Error("AMOUNT_OUTSIDE_LIMITS");return minor;
}
async function quote(wallet:string,body:Record<string,unknown>){
 const asset=body.asset as Asset,side=body.side as "BUY"|"SELL",amount=body.cryptoAtomic;
 if(!Object.prototype.hasOwnProperty.call(assets,asset)||!["BUY","SELL"].includes(side)||typeof amount!=="string"||!/^[1-9][0-9]{0,77}$/.test(amount))throw Error("INVALID_QUOTE_REQUEST");
 await liveBinding(wallet);
 const started=performance.now(),pair=assets[asset].symbol+"-PHP";
 const r=await fetch("https://api.coinbase.com/v2/prices/"+pair+"/spot",{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(10000)});const data=await r.json();
 const date=Date.parse(r.headers.get("date")||"");if(!r.ok||data.data?.currency!=="PHP"||typeof data.data?.amount!=="string"||!Number.isFinite(date)||Date.now()-date>45000||date-Date.now()>5000||performance.now()-started>10000)throw Error("FRESH_REFERENCE_PRICE_UNAVAILABLE");
 const principal=priceMinor(amount,data.data.amount,assets[asset].decimals,side),fee=(principal*BigInt(5)+BigInt(9999))/BigInt(10000);if(side==="SELL"&&fee>=principal)throw Error("AMOUNT_OUTSIDE_LIMITS");
 return rpc("paymoney_runtime_quote",{p_wallet:wallet,p_quote:{id:randomUUID(),side,asset,crypto_atomic:amount,php_minor:principal.toString(),fee_minor:fee.toString(),expires_at:new Date(Date.now()+30000-Math.ceil(performance.now()-started)).toISOString(),source_reference:"PAYMONEY_OWN_INVENTORY:COINBASE_SPOT:"+pair+":"+new Date(date).toISOString()}});
}
async function context(id:string,wallet?:string){return rpc("paymoney_runtime_context",{p_order:id,p_wallet:wallet||null});}
async function prepare(c:Record<string,any>){
 if(["COMPLETED","FAILED"].includes(c.order.state))throw Error("ORDER_ALREADY_CLOSED");let intent=c.intent;
 if(!intent){const result=await executionService(c.order.user_id,{action:"PREPARE_TRANSFER",intent:{orderId:c.order.id,ownerId:c.order.user_id,walletId:c.order.user_id,asset:c.quote.asset,side:c.quote.side,amountAtomic:c.quote.crypto_atomic,phpMinor:c.quote.php_minor,feeMinor:c.quote.fee_minor,treasury:c.treasury,customer:c.customer,nonce:0,submissionReference:"PMT-"+c.order.id,createdAt:new Date().toISOString()}});
 intent=await rpc("paymoney_runtime_prepare",{p_order:c.order.id,p_wallet:c.order.user_id,p_intent:result.intent});}
 return{intent,ticket:issueExecutionTicket(intent,process.env.PAYMONEY_EXECUTION_SECRET||"")};
}
async function reconcile(c:Record<string,any>){
 if(["COMPLETED","FAILED"].includes(c.order.state)||!c.intent||!c.transactionHash)return c.order;
 const result=await executionService(c.order.user_id,{action:"VERIFY_TRANSFER",intent:c.intent,transactionHash:c.transactionHash});
 if(result.result?.status!=="VERIFIED")return c.order;
 return rpc("paymoney_runtime_finalize",{p_order:c.order.id,p_wallet:c.order.user_id,p_evidence:result.result,p_evidence_hash:result.evidenceHash});
}
export async function liveTreasuryRoute(request:Request,operation:string,verifiedWallet?:string){
 let knownOrder:unknown;
 try{
  if(operation==="status"&&request.method==="GET"){
   const settings=await runtimeSettings(),treasury=settings.ethereum_address;
   const connected=await connectionReady();return json({available:settings.enabled===true&&connected&&!!treasury,connectionReady:connected,environment:"production",simulated:false,treasury,feeAddress:cryptoFeeAddress,reason:!connected?"PARTNER_CONNECTION_UNAVAILABLE":!treasury?"TREASURY_ADDRESS_REQUIRED":settings.enabled?null:"TREASURY_OWNER_SIGNATURE_REQUIRED"});
  }
  if(!["balance","quote","orders","query","cancel","sign","receipt"].includes(operation))return json({error:{code:"NOT_FOUND"}},404);
  if(request.method!==(operation==="balance"?"GET":"POST"))return json({error:{code:"METHOD_NOT_ALLOWED"}},405);
  if(request.method==="POST"&&!["https://www.manny-pay.com","https://manny-pay.com"].includes(request.headers.get("origin")||""))return json({error:{code:"ORIGIN_DENIED"}},403);
  const wallet=verifiedWallet||await verifiedTradeWallet(request);if(!wallet)return json({error:{code:"SESSION_REQUIRED"}},401);
  if(operation==="balance"){
   const main=await rpc("paymoney_wallet_overview",{p_wallet:wallet});const {data:held}=await walletDatabase().from("paymoney_runtime_settings").select("enabled").single();
   const local=await rpc("paymoney_runtime_balances",{p_wallet:wallet});return json({environment:"production",simulated:false,balances:[{asset:"PHP",available:main.wallet.balanceMinor,held:local.phpHeld},...local.crypto],enabled:held?.enabled});
  }
  const raw=await request.text();if(Buffer.byteLength(raw)>4096)return json({error:{code:"BODY_TOO_LARGE"}},413);const b=JSON.parse(raw);if(!b||typeof b!=="object"||Array.isArray(b))return json({error:{code:"INVALID_JSON"}},400);
  const allowed=operation==="quote"?["side","asset","cryptoAtomic"]:operation==="orders"?["quoteId"]:operation==="receipt"?["id","transactionHash"]:["id"];
  if(Object.keys(b).some(k=>!allowed.includes(k)))return json({error:{code:"UNEXPECTED_FIELD"}},422);
  if(operation==="quote")return json({environment:"production",simulated:false,quote:await quote(wallet,b)});
  if(operation==="orders"){
   const key=request.headers.get("idempotency-key")||"";if(!uuid(b.quoteId)||!/^[A-Za-z0-9._-]{8,128}$/.test(key))throw Error("INVALID_ORDER_REQUEST");
   const binding=await liveBinding(wallet);const q=await rpc("paymoney_runtime_quote_context",{p_quote:b.quoteId,p_wallet:wallet});
   if(!q)throw Error("INVALID_ORDER_REQUEST");
   const {address:treasury}=await configuredTreasury();
   const [a,t]=await Promise.all([executionService(wallet,{action:"READ_BACKING",address:binding.address}),executionService(wallet,{action:"READ_BACKING",address:treasury})]);
   const order=await rpc("paymoney_runtime_reserve",{p_wallet:wallet,p_quote:b.quoteId,p_key:key,p_hash:digest({wallet,quoteId:b.quoteId,key}),p_observation:{customer:binding.address,treasury,asset:q.asset,customerAtomic:a.balances.find((x:{asset:string})=>x.asset===q.asset)?.amountAtomic,treasuryAtomic:t.balances.find((x:{asset:string})=>x.asset===q.asset)?.amountAtomic,observedAt:new Date().toISOString()}});
   knownOrder=order;return json({environment:"production",simulated:false,order:{...order,side:q.side,asset:q.asset},signing:order.state==="RESERVED"?(q.side==="BUY"?"TREASURY_OWNER_REQUIRED":"CUSTOMER_WALLET_REQUIRED"):undefined},202);
  }
  if(!uuid(b.id))throw Error("INVALID_ORDER_REQUEST");let c=await context(b.id,wallet);knownOrder=c.order;
  if(operation==="cancel")return json({order:await rpc("paymoney_runtime_cancel",{p_order:b.id,p_wallet:wallet})});
  if(operation==="sign"){
   if(c.quote.side!=="SELL")throw Error("TREASURY_OWNER_REQUIRED");const review=await prepare(c);const latest=await context(b.id,wallet);return json({order:{...latest.order,side:c.quote.side,asset:c.quote.asset},...review});
  }
  if(operation==="receipt"){
   if(typeof b.transactionHash!=="string"||!/^0x[a-f0-9]{64}$/i.test(b.transactionHash))throw Error("TRANSACTION_HASH_REQUIRED");
   await rpc("paymoney_runtime_record_hash",{p_order:b.id,p_wallet:wallet,p_hash:b.transactionHash.toLowerCase()});c=await context(b.id,wallet);
  }
  return json({order:{...await reconcile(c),side:c.quote.side,asset:c.quote.asset}});
 }catch(e){const message=e instanceof Error?e.message:"";const safe=["TREASURY_ADDRESS_REQUIRED","TREASURY_OWNER_SIGNATURE_REQUIRED","VERIFIED_WALLET_BINDING_REQUIRED","INVALID_QUOTE_REQUEST","FRESH_REFERENCE_PRICE_UNAVAILABLE","AMOUNT_OUTSIDE_LIMITS","INVALID_ORDER_REQUEST","TREASURY_OWNER_REQUIRED","TRANSACTION_HASH_REQUIRED"];
  const sql=["INSUFFICIENT_AUTHORITATIVE_PHP_FUNDS","INVALID_OR_INSUFFICIENT_OBSERVED_BACKING","QUOTE_EXPIRED","CANNOT_RELEASE_SUBMITTED_ORDER","WALLET_ACCESS_HARDENING_REQUIRED","IDEMPOTENCY_CONFLICT"];
  const code=safe.find(x=>message===x)||sql.find(x=>message.includes(x))||"TRADING_UNAVAILABLE_CHECK_ORIGINAL_ORDER";
  return json({error:{code,message:code},order:knownOrder},safe.includes(code)||sql.includes(code)?409:503);
 }
}
export async function operatorRuntime(body:Record<string,unknown>){
 const db=walletDatabase();
 if(body.action==="STATUS"){
  return rpc("paymoney_runtime_summary");
 }
 if(body.action==="NOMINATE_TREASURY"){
  if(typeof body.address!=="string"||typeof body.walletId!=="string"||!Number.isSafeInteger(body.revision))throw Error("INVALID_TREASURY_NOMINATION");
  return rpc("paymoney_nominate_treasury",{p_address:body.address,p_wallet:body.walletId,p_expected_revision:body.revision,p_actor:"PAYMONEY_OPERATOR"});
 }
 if(body.action==="TREASURY_CHALLENGE"){
  const {address:treasury,revision}=await configuredTreasury();
  const r=await executionService("PAYMONEY-TREASURY",{action:"CREATE_BINDING_CHALLENGE",walletId:"PAYMONEY-TREASURY",address:treasury});const c=r.challenge;
  if(!c||c.address!==treasury||c.walletId!=="PAYMONEY-TREASURY")throw Error("TREASURY_CHALLENGE_UNAVAILABLE");const saved=await db.from("paymoney_treasury_challenges").insert({id:c.id,challenge:c,expires_at:c.expiresAt,treasury_revision:revision});if(saved.error)throw Error("TREASURY_CHALLENGE_UNAVAILABLE");return{challenge:c};
 }
 if(body.action==="VERIFY_TREASURY"){
  const {address:treasury}=await configuredTreasury();
  if(!uuid(body.challengeId)||typeof body.signature!=="string"||body.signature.length>512)throw Error("INVALID_TREASURY_PROOF");const r=await db.from("paymoney_treasury_challenges").select("challenge,expires_at,consumed_at").eq("id",body.challengeId).single();if(r.error||r.data.consumed_at||Date.parse(r.data.expires_at)<=Date.now())throw Error("TREASURY_PROOF_EXPIRED");
  const verified=await executionService("PAYMONEY-TREASURY",{action:"VERIFY_BINDING",challenge:r.data.challenge,signature:body.signature});if(verified.proof?.address!==treasury||verified.proof?.challengeId!==body.challengeId)throw Error("TREASURY_PROOF_REJECTED");
  await rpc("paymoney_runtime_activate",{p_challenge:body.challengeId,p_proof_hash:verified.proof.proofHash});return{activated:true,signatureOnly:true,fundsMoved:false};
 }
 if(!uuid(body.orderId))throw Error("ORDER_ID_REQUIRED");let c=await context(body.orderId);
 if(body.action==="PREPARE")return{order:c.order,...await prepare(c)};
 if(body.action==="RECEIPT"){
  if(typeof body.transactionHash!=="string"||!/^0x[a-f0-9]{64}$/i.test(body.transactionHash))throw Error("TRANSACTION_HASH_REQUIRED");await rpc("paymoney_runtime_record_hash",{p_order:body.orderId,p_wallet:c.order.user_id,p_hash:body.transactionHash.toLowerCase()});c=await context(body.orderId);
 }
 if(body.action==="RECEIPT"||body.action==="QUERY")return{order:await reconcile(c)};throw Error("INVALID_OPERATOR_ACTION");
}
