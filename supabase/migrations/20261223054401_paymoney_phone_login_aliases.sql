-- Accept equivalent Philippine mobile formats without editing stored credentials.
-- Preserve server-side PIN verification, throttling, session expiry and grants.
begin;
do $patch$
declare definition text; original text; replacement text;
begin
 definition:=pg_get_functiondef('public.paymoney_open_trade_session(text,text,text,text,text)'::regprocedure);
 original:='select count(*),min(wallet_id) into n,w from wallet_users where mobile=p_mobile and pin_hash=p_pin_hash;';
 replacement:='select count(*),min(wallet_id) filter(where pin_hash=p_pin_hash) into n,w from wallet_users
 where (case when mobile ~ ''^09[0-9]{9}$'' then ''+63''||substring(mobile from 2)
             when mobile ~ ''^639[0-9]{9}$'' then ''+''||mobile else mobile end)
     = (case when p_mobile ~ ''^09[0-9]{9}$'' then ''+63''||substring(p_mobile from 2)
             when p_mobile ~ ''^639[0-9]{9}$'' then ''+''||p_mobile else p_mobile end);';
 if strpos(definition,original)=0 then raise exception 'UNEXPECTED_LOGIN_IMPLEMENTATION';end if;
 execute replace(definition,original,replacement);
end $patch$;
notify pgrst,'reload schema';
commit;
