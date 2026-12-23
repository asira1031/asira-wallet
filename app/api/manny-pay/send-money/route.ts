import {walletApi} from "@/lib/crypto/treasury/wallet-api";
export async function POST(request:Request){return walletApi(request,"transfer");}
export const runtime="nodejs";export const dynamic="force-dynamic";
