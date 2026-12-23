import {localBindingRoute} from "@/lib/crypto/treasury/local-binding";
export const runtime="nodejs";export const dynamic="force-dynamic";
async function handle(request:Request,context:{params:Promise<{action:string}>}){return localBindingRoute(request,(await context.params).action);}
export const GET=handle;export const POST=handle;
