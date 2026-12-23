import "server-only";
import {walletDatabase} from "./wallet-db";
export const cryptoFeeAddress="0xc47133a6bd653793562a1ea25cb1d3161fbd99cd";
export async function runtimeSettings(){
 const r=await walletDatabase().from("paymoney_runtime_settings").select("enabled,ethereum_address,fee_address,treasury_revision,nominated_wallet_id,signer_verified_at").eq("singleton",true).single();
 if(r.error||!r.data||r.data.fee_address!==cryptoFeeAddress)throw Error("RUNTIME_NOT_CONFIGURED");
 return r.data as {enabled:boolean;ethereum_address:string|null;fee_address:string;treasury_revision:number;nominated_wallet_id:string|null;signer_verified_at:string|null};
}
export async function configuredTreasury(){
 const s=await runtimeSettings(),address=s.ethereum_address;
 if(!address||!/^0x[a-f0-9]{40}$/.test(address)||address===cryptoFeeAddress||/^0x0{40}$/.test(address))throw Error("TREASURY_ADDRESS_REQUIRED");
 return {address,revision:s.treasury_revision};
}
