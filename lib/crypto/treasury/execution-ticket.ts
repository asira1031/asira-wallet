import {createHmac,timingSafeEqual} from "node:crypto";
import type {ExecutionIntent} from "./intent";
export function issueExecutionTicket(intent:ExecutionIntent,secret:string,now=Date.now()){
 if(secret.length<32)throw Error("EXECUTION_KEY_REQUIRED");
 const payload={purpose:"PAYMONEY_ORDER_EXECUTION_V1",issuedAt:now,expiresAt:now+300000,intent};
 return{payload,signature:createHmac("sha256",secret).update(JSON.stringify(payload)).digest("hex")};
}
export function verifyExecutionTicket(input:unknown,secret:string,now=Date.now()){
 if(secret.length<32||!input||typeof input!=="object")throw Error("INVALID_EXECUTION_TICKET");
 const ticket=input as ReturnType<typeof issueExecutionTicket>,p=ticket.payload;
 if(!p||p.purpose!=="PAYMONEY_ORDER_EXECUTION_V1"||!Number.isSafeInteger(p.issuedAt)||!Number.isSafeInteger(p.expiresAt)||p.issuedAt>now+60000||p.expiresAt-p.issuedAt!==300000||p.expiresAt<=now||typeof ticket.signature!=="string"||!/^[a-f0-9]{64}$/.test(ticket.signature))throw Error("INVALID_EXECUTION_TICKET");
 const expected=createHmac("sha256",secret).update(JSON.stringify(p)).digest();
 if(!timingSafeEqual(expected,Buffer.from(ticket.signature,"hex")))throw Error("INVALID_EXECUTION_TICKET");return p;
}
