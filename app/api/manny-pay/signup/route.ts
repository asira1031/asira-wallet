import {walletApi} from "@/lib/crypto/treasury/wallet-api";
export async function POST(request:Request){return walletApi(request,"signup");}
export const runtime="nodejs";export const dynamic="force-dynamic";
