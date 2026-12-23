import {walletApi} from "@/lib/crypto/treasury/wallet-api";
export async function GET(request:Request){return walletApi(request,"overview");}
export const runtime="nodejs";export const dynamic="force-dynamic";
