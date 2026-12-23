import {walletApi} from "@/lib/crypto/treasury/wallet-api";
export async function GET(request:Request){return walletApi(request,"history");}
export async function POST(request:Request){return walletApi(request,"history");}
export const runtime="nodejs";export const dynamic="force-dynamic";
