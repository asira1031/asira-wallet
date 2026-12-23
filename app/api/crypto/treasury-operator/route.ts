import {verifyPartner} from "@/lib/crypto/treasury/partner-auth";
import {operatorRuntime} from "@/lib/crypto/treasury/live-runtime";
export const runtime="nodejs";export const dynamic="force-dynamic";
export async function POST(request:Request){
 const headers={"cache-control":"no-store"};const keyId=process.env.PAYMONEY_OPERATOR_KEY_ID||"",secret=process.env.PAYMONEY_OPERATOR_SECRET||"";
 if(!keyId||secret.length<32)return Response.json({error:"OPERATOR_NOT_CONFIGURED"},{status:503,headers});
 const raw=await request.text();if(Buffer.byteLength(raw)>16384)return Response.json({error:"BODY_TOO_LARGE"},{status:413,headers});
 const actor=verifyPartner(request,raw,{keyId,secret});if(actor?.userId!=="PAYMONEY_OPERATOR")return Response.json({error:"OPERATOR_AUTH_REQUIRED"},{status:401,headers});
 try{const body=JSON.parse(raw);if(!body||typeof body!=="object"||Array.isArray(body))throw Error();return Response.json({ok:true,...await operatorRuntime(body)},{headers});}
 catch{return Response.json({error:"OPERATOR_REQUEST_REJECTED_CHECK_ORIGINAL_ORDER"},{status:409,headers});}
}
