import {createHash,createHmac} from "node:crypto";
import {verifiedTradeWallet} from "./session";
const json=(body:unknown,status=200)=>Response.json(body,{status,headers:{"cache-control":"no-store"}});
export async function walletBindingRoute(request:Request,action:string){
 if(!["status","challenge","verify"].includes(action))return json({error:"NOT_FOUND"},404);
 if(request.method!==(action==="status"?"GET":"POST"))return json({error:"METHOD_NOT_ALLOWED"},405);
 if(request.method==="POST"&&request.headers.get("origin")!==process.env.PAYMONEY_APP_ORIGIN)return json({error:"ORIGIN_DENIED"},403);
 try{
  const wallet=await verifiedTradeWallet(request);if(!wallet)return json({error:"SESSION_REQUIRED"},401);
  const keyId=process.env.PAYMONEY_BINDING_KEY_ID||"",secret=process.env.PAYMONEY_BINDING_SECRET||"";if(!keyId||secret.length<32)return json({error:"BINDING_CONNECTION_NOT_CONFIGURED"},503);
  const raw=request.method==="GET"?"":await request.text();if(Buffer.byteLength(raw)>8192)return json({error:"BODY_TOO_LARGE"},413);
  const path=`/api/partner/paymoney/v1/wallet-bindings/${action}`,timestamp=String(Math.floor(Date.now()/1000));
  const signature=createHmac("sha256",secret).update([timestamp,request.method,path,wallet,"",createHash("sha256").update(raw).digest("hex")].join("\n")).digest("hex");
  const response=await fetch(`https://tapkita.tdi.com.ph${path}`,{method:request.method,headers:{"content-type":"application/json","x-paymoney-key":keyId,"x-paymoney-user":wallet,"x-paymoney-timestamp":timestamp,"x-paymoney-signature":signature},body:raw||undefined,cache:"no-store",redirect:"error",signal:AbortSignal.timeout(20000)});
  return json(await response.json(),response.status);
 }catch{return json({error:"WALLET_BINDING_CONNECTION_UNAVAILABLE"},503);}
}
