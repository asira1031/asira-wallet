import "server-only";
import {createHash,createHmac} from "node:crypto";
export async function executionService(user:string,body:Record<string,unknown>){
 const key=process.env.PAYMONEY_EXECUTION_KEY_ID||"",secret=process.env.PAYMONEY_EXECUTION_SECRET||"";
 if(!key||secret.length<32)throw Error("PAYMONEY_EXECUTION_NOT_CONFIGURED");
 const origin=new URL(process.env.PAYMONEY_EXECUTION_ORIGIN||"https://www.metawalletapp.app");
 if(origin.protocol!=="https:"||origin.username||origin.password||origin.search||origin.hash||origin.pathname!=="/"||!["www.metawalletapp.app","metawalletapp.app"].includes(origin.hostname))throw Error("INVALID_EXECUTION_ORIGIN");
 const path="/api/partner/paymoney/v1/execution",raw=JSON.stringify(body),timestamp=String(Math.floor(Date.now()/1000));
 const hash=createHash("sha256").update(raw).digest("hex");
 const signature=createHmac("sha256",secret).update([timestamp,"POST",path,user,"",hash].join("\n")).digest("hex");
 const response=await fetch(new URL(path,origin),{method:"POST",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(20000),headers:{"content-type":"application/json","x-paymoney-key":key,"x-paymoney-user":user,"x-paymoney-timestamp":timestamp,"x-paymoney-signature":signature},body:raw});
 const result=await response.json();if(!response.ok)throw Error(typeof result.error==="string"?result.error:"EXECUTION_SERVICE_UNAVAILABLE");return result;
}
