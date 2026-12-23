import {createHash,createHmac,timingSafeEqual} from "node:crypto";
/** Matches the server-to-server gateway canonical request. Financial idempotency
 * remains database-backed; this signature is authentication, not settlement proof.
 */
export function verifyPartner(request:Request,rawBody:string,config:{keyId:string;secret:string},now=Date.now()){
 const timestamp=request.headers.get("x-paymoney-timestamp")||"",user=request.headers.get("x-paymoney-user")||"",key=request.headers.get("idempotency-key")||"";
 const supplied=request.headers.get("x-paymoney-signature")||"";
 if(config.secret.length<32||!config.keyId||request.headers.get("x-paymoney-key")!==config.keyId||!/^\d{10,12}$/.test(timestamp)||Math.abs(now/1000-Number(timestamp))>60||!/^[a-f0-9]{64}$/.test(supplied))return null;
 const expected=createHmac("sha256",config.secret).update([timestamp,request.method,new URL(request.url).pathname,user,key,createHash("sha256").update(rawBody).digest("hex")].join("\n")).digest("hex");
 if(!timingSafeEqual(Buffer.from(supplied,"hex"),Buffer.from(expected,"hex")))return null;
 return{userId:user};
}
