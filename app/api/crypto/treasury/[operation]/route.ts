import {treasuryRoute} from "@/lib/crypto/treasury/server";
export const runtime="nodejs";export const dynamic="force-dynamic";
type Context={params:Promise<{operation:string}>};
async function handle(request:Request,context:Context){return treasuryRoute(request,(await context.params).operation);}
export const GET=handle;export const POST=handle;
