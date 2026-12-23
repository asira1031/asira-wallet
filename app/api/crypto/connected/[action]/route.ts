import {connected} from "@/lib/crypto/treasury/connection-server";
export const runtime="nodejs";export const dynamic="force-dynamic";
export async function POST(request:Request,context:{params:Promise<{action:string}>}){return connected(request,(await context.params).action);}
