begin;
-- Configuration only. Never move balances, transaction rows or existing intents.
do $$begin
 if exists(select 1 from paymoney_runtime_settings where ethereum_address='0xc47133a6bd653793562a1ea25cb1d3161fbd99cd' and (enabled or signer_proof_hash is not null))
 or exists(select 1 from paymoney_treasury.orders)
 or exists(select 1 from paymoney_runtime_intents)
 or exists(select 1 from paymoney_treasury_operators)then
  raise exception 'EXISTING_TREASURY_ACTIVITY_REQUIRES_REVIEW';
 end if;
end $$;
alter table public.paymoney_runtime_settings drop constraint paymoney_runtime_settings_ethereum_address_check;
alter table public.paymoney_runtime_settings alter column ethereum_address drop not null;
alter table public.paymoney_runtime_settings alter column ethereum_address drop default;
alter table public.paymoney_runtime_settings add column fee_address text not null default '0xc47133a6bd653793562a1ea25cb1d3161fbd99cd'
 check(fee_address='0xc47133a6bd653793562a1ea25cb1d3161fbd99cd');
alter table public.paymoney_runtime_settings add column treasury_revision bigint not null default 1 check(treasury_revision>0);
alter table public.paymoney_runtime_settings add column nominated_wallet_id text;
alter table public.paymoney_treasury_challenges add column treasury_revision bigint;
update public.paymoney_runtime_settings set ethereum_address=null,enabled=false,signer_proof_hash=null,signer_verified_at=null
 where ethereum_address='0xc47133a6bd653793562a1ea25cb1d3161fbd99cd';
alter table public.paymoney_runtime_settings add constraint paymoney_distinct_treasury_address
 check(ethereum_address is null or (ethereum_address~'^0x[a-f0-9]{40}$' and ethereum_address<>fee_address and ethereum_address<>'0x0000000000000000000000000000000000000000'));
alter table public.paymoney_runtime_settings add constraint paymoney_enabled_owned_treasury
 check(not enabled or (ethereum_address is not null and signer_proof_hash is not null and signer_verified_at is not null));
create table public.paymoney_treasury_config_audit(
 id bigint generated always as identity primary key,actor text not null,treasury_address text not null,revision bigint not null,created_at timestamptz not null default now()
);
alter table public.paymoney_treasury_config_audit enable row level security;
revoke all on public.paymoney_treasury_config_audit from public,anon,authenticated;
grant select on public.paymoney_treasury_config_audit to service_role;
create table public.paymoney_treasury_proposals(id uuid primary key default gen_random_uuid(),wallet_id text not null,address text not null,created_at timestamptz not null default now(),unique(wallet_id,address));
alter table public.paymoney_treasury_proposals enable row level security;
revoke all on public.paymoney_treasury_proposals from public,anon,authenticated;
grant select on public.paymoney_treasury_proposals to service_role;
create function public.paymoney_propose_treasury(p_wallet text,p_address text)returns uuid
language plpgsql security definer set search_path=pg_catalog,public as $$
declare proposed uuid;v_address text:=lower(p_address);
begin
 if v_address is null or v_address!~'^0x[a-f0-9]{40}$' or v_address in('0xc47133a6bd653793562a1ea25cb1d3161fbd99cd','0x0000000000000000000000000000000000000000')
 or p_wallet='PM-INTERNAL-TREASURY' or (select count(*)from wallet_users where wallet_id=p_wallet)<>1 then raise exception 'DEDICATED_TREASURY_ADDRESS_REQUIRED';end if;
 insert into paymoney_treasury_proposals(wallet_id,address)values(p_wallet,v_address)on conflict(wallet_id,address)do nothing;
 select id into proposed from paymoney_treasury_proposals where wallet_id=p_wallet and paymoney_treasury_proposals.address=v_address;
 return proposed;
end $$;
create function public.paymoney_nominate_treasury(p_address text,p_wallet text,p_expected_revision bigint,p_actor text)returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,paymoney_treasury as $$
declare s public.paymoney_runtime_settings;v_address text:=lower(p_address);
begin
 perform pg_advisory_xact_lock(75536001);
 select * into s from paymoney_runtime_settings where singleton for update;
 if p_expected_revision is distinct from s.treasury_revision then raise exception 'TREASURY_CONFIG_CHANGED';end if;
 if v_address is null or v_address!~'^0x[a-f0-9]{40}$' or v_address=s.fee_address or v_address='0x0000000000000000000000000000000000000000'
 or p_actor is null or length(p_actor)<3 then raise exception 'DEDICATED_TREASURY_ADDRESS_REQUIRED';end if;
 if not exists(select 1 from paymoney_treasury_proposals p where p.wallet_id=p_wallet and p.address=v_address)then raise exception 'OWNED_TREASURY_PROPOSAL_REQUIRED';end if;
 if s.enabled or exists(select 1 from paymoney_treasury_operators) then raise exception 'TREASURY_ROTATION_REQUIRES_OPERATOR_REVIEW';end if;
 if exists(select 1 from orders where state not in('COMPLETED','FAILED')) then raise exception 'OPEN_ORDERS_REQUIRE_RECONCILIATION';end if;
 if s.ethereum_address=v_address and s.nominated_wallet_id=p_wallet then return jsonb_build_object('treasury',v_address,'revision',s.treasury_revision,'fundsMoved',false);end if;
 update paymoney_runtime_settings set ethereum_address=v_address,nominated_wallet_id=p_wallet,treasury_revision=treasury_revision+1,signer_proof_hash=null,signer_verified_at=null where singleton returning * into s;
 insert into paymoney_treasury_config_audit(actor,treasury_address,revision)values(p_actor,v_address,s.treasury_revision);
 return jsonb_build_object('treasury',v_address,'revision',s.treasury_revision,'fundsMoved',false);
end $$;
create or replace function public.paymoney_runtime_activate(p_challenge uuid,p_proof_hash text)returns void
language plpgsql security definer set search_path=pg_catalog,public as $$
declare c paymoney_treasury_challenges;s paymoney_runtime_settings;
begin
 perform pg_advisory_xact_lock(75536001);
 select * into s from paymoney_runtime_settings where singleton for update;
 select * into c from paymoney_treasury_challenges where id=p_challenge for update;
 if not found or s.ethereum_address is null or s.ethereum_address=s.fee_address or c.expires_at<=clock_timestamp()
 or c.consumed_at is not null or c.challenge->>'address' is distinct from s.ethereum_address
 or (c.challenge->>'walletId' is distinct from s.nominated_wallet_id and c.challenge->>'walletId' is distinct from 'PAYMONEY-TREASURY')
 or c.treasury_revision is distinct from s.treasury_revision
 or p_proof_hash is null or p_proof_hash!~'^[a-f0-9]{64}$' then raise exception 'TREASURY_SIGNATURE_REQUIRED';end if;
 perform paymoney_funding.assert_private_wallet();
 if not exists(select 1 from wallet_users where wallet_id='PM-INTERNAL-TREASURY' and pin_hash is null and mobile is null)then raise exception 'INTERNAL_TREASURY_REQUIRED';end if;
 update paymoney_treasury_challenges set consumed_at=now() where id=p_challenge;
 update paymoney_runtime_settings set enabled=true,signer_proof_hash=p_proof_hash,signer_verified_at=now() where singleton;
end $$;
create or replace function public.paymoney_runtime_summary()returns jsonb
language sql security definer set search_path=pg_catalog,public,paymoney_treasury as $$
 select jsonb_build_object('settings',(select jsonb_build_object('enabled',enabled,'treasury_wallet',treasury_wallet,'ethereum_address',ethereum_address,'fee_address',fee_address,'treasury_revision',treasury_revision,'signer_verified_at',signer_verified_at)from paymoney_runtime_settings where singleton),
 'phpBalanceMinor',coalesce((select (balance*100)::bigint::text from wallet_users where wallet_id='PM-INTERNAL-TREASURY'),'0'),
 'orders',coalesce((select jsonb_agg(to_jsonb(t))from(select o.id,o.user_id as wallet_id,o.state,q.side,q.asset,i.transaction_hash from orders o join quotes q on q.id=o.quote_id join paymoney_runtime_intents i on i.order_id=o.id order by o.created_at desc limit 50)t),'[]'::jsonb));
$$;
revoke all on function public.paymoney_nominate_treasury(text,text,bigint,text),public.paymoney_propose_treasury(text,text) from public,anon,authenticated;
grant execute on function public.paymoney_nominate_treasury(text,text,bigint,text),public.paymoney_propose_treasury(text,text) to service_role;
notify pgrst,'reload schema';
commit;
