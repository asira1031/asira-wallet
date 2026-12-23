import "server-only";
import {createHash,createHmac} from "node:crypto";
export async function payMoneyOperator(body:Record<string,unknown>){
 const key=process.env.PAYMONEY_OPERATOR_KEY_ID||"",secret=process.env.PAYMONEY_OPERATOR_SECRET||"";if(!key||secret.length<32)throw Error("PAYMONEY_OPERATOR_NOT_CONFIGURED");
 const path="/api/crypto/treasury-operator",raw=JSON.stringify(body),user="PAYMONEY_OPERATOR",timestamp=String(Math.floor(Date.now()/1000));
 const signature=createHmac("sha256",secret).update([timestamp,"POST",path,user,"",createHash("sha256").update(raw).digest("hex")].join("\n")).digest("hex");
 const r=await fetch("https://www.manny-pay.com"+path,{method:"POST",cache:"no-store",redirect:"error",signal:AbortSignal.timeout(25000),headers:{"content-type":"application/json","x-paymoney-key":key,"x-paymoney-user":user,"x-paymoney-timestamp":timestamp,"x-paymoney-signature":signature},body:raw});
 const data=await r.json();if(!r.ok||!data.ok)throw Error("PAYMONEY_RUNTIME_UNAVAILABLE");return data;
}
