-- Apply only after server-authenticated wallet routes have been deployed/verified.
-- Preserve all existing amounts, transaction rows and existing session values.
begin;
revoke all on public.wallet_users,public.wallet_transactions from public,anon,authenticated;
grant select,insert,update,delete on public.wallet_users,public.wallet_transactions to service_role;
-- Preserve legacy PINs while deriving the same representation used by server login.
update public.wallet_users set pin_hash=encode(sha256(convert_to(pin_code,'UTF8')),'hex')
where pin_hash is null and pin_code~'^[0-9]{6}$';
do $$
begin
 if exists(select 1 from public.wallet_users where wallet_id='PM-INTERNAL-TREASURY') then
  raise exception 'TREASURY_ID_ALREADY_PRESENT_REVIEW_REQUIRED';
 end if;
 insert into public.wallet_users(wallet_id,full_name,balance)values('PM-INTERNAL-TREASURY','Pay Money internal PHP treasury',0);
end $$;
commit;
