import "server-only";
import {createClient} from "@supabase/supabase-js";
export function walletDatabase(){
 const url=process.env.NEXT_PUBLIC_SUPABASE_URL,key=process.env.SUPABASE_SERVICE_ROLE_KEY;
 if(!url||new URL(url).hostname!=="jpagdxzltzofbvlsthjn.supabase.co"||!key)throw Error("PAYMONEY_WALLET_DATABASE_NOT_CONFIGURED");
 return createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
}
