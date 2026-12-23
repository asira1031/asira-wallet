import {createHash,createHmac,randomBytes,createCipheriv,createDecipheriv} from "node:crypto";
export const paymoneyOrigin="https://www.manny-pay.com",cryptoOrigin="https://www.metawalletapp.app";
export const callbackUrl=cryptoOrigin+"/api/paymoney/callback";
export const digest=(s:string)=>createHash("sha256").update(s).digest("hex");
export const pkce=(s:string)=>createHash("sha256").update(s).digest("base64url");
export const randomToken=()=>randomBytes(32).toString("base64url");
export function validAuthorization(x:Record<string,unknown>){return x.client_id==="cryptowallet-v1"&&x.redirect_uri===callbackUrl&&x.code_challenge_method==="S256"&&typeof x.state==="string"&&/^[A-Za-z0-9_-]{43}$/.test(x.state)&&typeof x.code_challenge==="string"&&/^[A-Za-z0-9_-]{43}$/.test(x.code_challenge)&&Object.keys(x).every(k=>["client_id","redirect_uri","code_challenge_method","state","code_challenge"].includes(k));}
function secret(){const key=process.env.PAYMONEY_EXECUTION_SECRET||"";if(key.length<32)throw Error("CONNECTION_NOT_CONFIGURED");return key;}
export function seal(payload:Record<string,unknown>,purpose:string){
 const key=createHmac("sha256",secret()).update("paymoney-cookie-v1:"+purpose).digest(),iv=randomBytes(12),cipher=createCipheriv("aes-256-gcm",key,iv);
 cipher.setAAD(Buffer.from(purpose));const data=Buffer.concat([cipher.update(JSON.stringify(payload),"utf8"),cipher.final()]);return Buffer.concat([iv,cipher.getAuthTag(),data]).toString("base64url");
}
export function unseal(value:string,purpose:string):Record<string,unknown>{
 if(!/^[A-Za-z0-9_-]{32,4096}$/.test(value))throw Error("INVALID_CONNECTION_COOKIE");const b=Buffer.from(value,"base64url");
 const key=createHmac("sha256",secret()).update("paymoney-cookie-v1:"+purpose).digest(),d=createDecipheriv("aes-256-gcm",key,b.subarray(0,12));d.setAAD(Buffer.from(purpose));d.setAuthTag(b.subarray(12,28));
 const payload=JSON.parse(Buffer.concat([d.update(b.subarray(28)),d.final()]).toString("utf8"));if(typeof payload.expiresAt!=="number"||payload.expiresAt<=Date.now())throw Error("CONNECTION_EXPIRED");return payload;
}
export function cookie(request:Request,name:string){return(request.headers.get("cookie")||"").split(";").map(s=>s.trim()).find(s=>s.startsWith(name+"="))?.slice(name.length+1)||"";}
export function cookieHeader(name:string,value:string,seconds:number){return `${name}=${value}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${seconds}`;}
