begin;
-- Source: control/wallet-session.sql
-- Apply only to the Pay Money wallet database, not the TapKita merchant database.
-- Existing wallet balances, PIN values and sessions are never updated here.

create table public.paymoney_trade_sessions(
 token_hash text primary key check(token_hash~'^[a-f0-9]{64}$'),wallet_id text not null,
 expires_at timestamptz not null,revoked_at timestamptz,created_at timestamptz not null default now()
);
create table public.paymoney_trade_auth_attempts(
 id bigint generated always as identity primary key,login_hash text not null,ip_hash text not null,
 created_at timestamptz not null default now()
);
create index paymoney_trade_auth_recent on public.paymoney_trade_auth_attempts(created_at,login_hash,ip_hash);
alter table public.paymoney_trade_sessions enable row level security;
alter table public.paymoney_trade_auth_attempts enable row level security;
revoke all on public.paymoney_trade_sessions,public.paymoney_trade_auth_attempts from public,anon,authenticated;
create function public.paymoney_open_trade_session(p_mobile text,p_pin_hash text,p_login_hash text,p_ip_hash text,p_token_hash text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare w text;n integer;
begin
 if p_mobile is null or p_mobile!~'^\+?[0-9]{10,15}$' or p_pin_hash!~'^[a-f0-9]{64}$' or p_pin_hash is null
 or p_login_hash is null or p_login_hash!~'^[a-f0-9]{64}$' or p_ip_hash is null or p_ip_hash!~'^[a-f0-9]{64}$'
 or p_token_hash is null or p_token_hash!~'^[a-f0-9]{64}$' then raise exception 'INVALID_AUTH_REQUEST';end if;
 perform pg_advisory_xact_lock(hashtextextended('paymoney-trade-login:'||p_login_hash,0));
 perform pg_advisory_xact_lock(hashtextextended('paymoney-trade-ip:'||p_ip_hash,0));
 select count(*) into n from paymoney_trade_auth_attempts where created_at>now()-interval '15 minutes' and (login_hash=p_login_hash or ip_hash=p_ip_hash);
 if n>=8 then return jsonb_build_object('status','RATE_LIMITED');end if;
 insert into paymoney_trade_auth_attempts(login_hash,ip_hash) values(p_login_hash,p_ip_hash);
 -- Matches the existing server login credential representation; no plaintext fallback.
 select count(*),min(wallet_id) into n,w from wallet_users where mobile=p_mobile and pin_hash=p_pin_hash;
 if n<>1 or w is null or w!~'^[A-Za-z0-9_-]{3,100}$' then return jsonb_build_object('status','INVALID_CREDENTIALS');end if;
 insert into paymoney_trade_sessions(token_hash,wallet_id,expires_at) values(p_token_hash,w,now()+interval '15 minutes');
 return jsonb_build_object('status','AUTHENTICATED','walletId',w);
end $$;
create function public.paymoney_resolve_trade_session(p_token_hash text)
returns jsonb language sql security definer set search_path=pg_catalog,public as $$
 select jsonb_build_object('walletId',wallet_id) from paymoney_trade_sessions where token_hash=p_token_hash and revoked_at is null and expires_at>now();
$$;
create function public.paymoney_revoke_trade_session(p_token_hash text)
returns void language sql security definer set search_path=pg_catalog,public as $$
 update paymoney_trade_sessions set revoked_at=now() where token_hash=p_token_hash and revoked_at is null;
$$;
revoke all on function public.paymoney_open_trade_session(text,text,text,text,text),public.paymoney_resolve_trade_session(text),public.paymoney_revoke_trade_session(text) from public,anon,authenticated;
grant execute on function public.paymoney_open_trade_session(text,text,text,text,text),public.paymoney_resolve_trade_session(text),public.paymoney_revoke_trade_session(text) to service_role;

-- Source: control/wallet-core.sql
-- Additive server wallet API. Does not alter existing balances or history.

create table public.paymoney_wallet_transfers(
 id uuid primary key default gen_random_uuid(),sender text not null,recipient text not null,
 amount_minor bigint not null check(amount_minor>0),idempotency_key text not null,
 reference text not null unique,created_at timestamptz not null default now(),unique(sender,idempotency_key)
);
alter table public.paymoney_wallet_transfers enable row level security;
revoke all on public.paymoney_wallet_transfers from public,anon,authenticated;
create function public.paymoney_wallet_overview(p_wallet text) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare w wallet_users;
begin
 select * into w from wallet_users where wallet_id=p_wallet;
 if not found or p_wallet='PM-INTERNAL-TREASURY' then raise exception 'CUSTOMER_WALLET_REQUIRED';end if;
 if (select count(*)from wallet_users where wallet_id=p_wallet)<>1 then raise exception 'UNIQUE_WALLET_REQUIRED';end if;
 return jsonb_build_object('wallet',jsonb_build_object('walletId',w.wallet_id,'fullName',w.full_name,'mobile',w.mobile,'email',w.email,'balanceMinor',(w.balance*100)::bigint::text),
 'transactions',coalesce((select jsonb_agg(to_jsonb(t))from(select id::text,type,amount::text,reference,status,created_at,title from wallet_transactions where wallet_id=p_wallet order by created_at desc,id desc limit 100)t),'[]'::jsonb));
end $$;
create function public.paymoney_register_wallet(p_name text,p_mobile text,p_email text,p_pin_hash text,p_birthday text,p_birth_place text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare w wallet_users;
begin
 if p_name is null or length(trim(p_name))<2 or length(p_name)>120 or p_mobile is null or p_mobile!~'^\+?[0-9]{10,15}$'
 or p_email is null or p_email!~'^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' or length(p_email)>254
 or p_pin_hash is null or p_pin_hash!~'^[a-f0-9]{64}$' or length(coalesce(p_birthday,''))>30 or length(coalesce(p_birth_place,''))>150 then raise exception 'INVALID_REGISTRATION';end if;
 perform pg_advisory_xact_lock(75536002);
 if exists(select 1 from wallet_users where mobile=p_mobile or lower(email)=lower(p_email)) then raise exception 'WALLET_ALREADY_REGISTERED';end if;
 insert into wallet_users(wallet_id,full_name,mobile,email,pin_hash,balance,birthday,birth_place)
 values('MP-'||gen_random_uuid()::text,trim(p_name),p_mobile,lower(p_email),p_pin_hash,0,p_birthday,p_birth_place) returning * into w;
 return jsonb_build_object('walletId',w.wallet_id,'fullName',w.full_name,'mobile',w.mobile,'email',w.email);
end $$;
create function public.paymoney_transfer_wallet(p_sender text,p_recipient text,p_minor bigint,p_key text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare prior paymoney_wallet_transfers;s wallet_users;r wallet_users;ref text;
begin
 perform pg_advisory_xact_lock(75536001);
 if p_sender is null or p_recipient is null or p_sender=p_recipient or p_sender='PM-INTERNAL-TREASURY'
 or p_minor is null or p_minor<=0 or p_minor>1000000000000 or p_key is null or p_key!~'^[A-Za-z0-9._-]{8,128}$' then raise exception 'INVALID_TRANSFER';end if;
 select * into prior from paymoney_wallet_transfers where sender=p_sender and idempotency_key=p_key;
 if found then
  if prior.recipient<>p_recipient or prior.amount_minor<>p_minor then raise exception 'TRANSFER_IDEMPOTENCY_CONFLICT';end if;
  return jsonb_build_object('reference',prior.reference,'replayed',true);
 end if;
 if (select count(*)from wallet_users where wallet_id=p_sender)<>1 or (select count(*)from wallet_users where wallet_id=p_recipient)<>1 then raise exception 'UNIQUE_TRANSFER_WALLETS_REQUIRED';end if;
 perform 1 from wallet_users where wallet_id in(p_sender,p_recipient) order by id for update;
 select * into s from wallet_users where wallet_id=p_sender;select * into r from wallet_users where wallet_id=p_recipient;
 if s.balance is null or r.balance is null or s.balance*100<>trunc(s.balance*100) or r.balance*100<>trunc(r.balance*100) then raise exception 'INVALID_WALLET_BALANCE';end if;
 if s.balance*100<p_minor then raise exception 'INSUFFICIENT_FUNDS';end if;
 ref:='PM-SEND-'||gen_random_uuid()::text;
 insert into paymoney_wallet_transfers(sender,recipient,amount_minor,idempotency_key,reference)values(p_sender,p_recipient,p_minor,p_key,ref);
 update wallet_users set balance=balance-p_minor::numeric/100 where id=s.id;
 update wallet_users set balance=balance+p_minor::numeric/100 where id=r.id;
 insert into wallet_transactions(wallet_id,type,amount,reference,status,title)values
 (p_sender,'SEND',p_minor::numeric/100,ref,'COMPLETED','Wallet transfer'),(p_recipient,'RECEIVE',p_minor::numeric/100,ref,'COMPLETED','Wallet transfer');
 return jsonb_build_object('reference',ref,'replayed',false);
end $$;
revoke all on function public.paymoney_wallet_overview(text),public.paymoney_transfer_wallet(text,text,bigint,text),public.paymoney_register_wallet(text,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.paymoney_wallet_overview(text),public.paymoney_transfer_wallet(text,text,bigint,text),public.paymoney_register_wallet(text,text,text,text,text,text) to service_role;

-- Source: migrations/001_treasury.sql
-- Isolated treasury accounting. Not applied to any production database.
-- This schema does not import or update Pay Money wallet_users or transaction tables.

create schema paymoney_treasury;
revoke all on schema paymoney_treasury from public;
create table paymoney_treasury.accounts (
 id text primary key, owner_id text not null,
 asset text not null check(asset in ('PHP','ETH:1','USDT:1','USDC:1','WBTC:1')),
 kind text not null check(kind in ('CUSTOMER','TREASURY','FEE','EXTERNAL')),
 available numeric(78,0) not null default 0, held numeric(78,0) not null default 0,
 unique(owner_id,asset,kind), check(held>=0), check(kind='EXTERNAL' or available>=0)
);
create table paymoney_treasury.quotes (
 id uuid primary key, user_id text not null, side text not null check(side in('BUY','SELL')),
 asset text not null check(asset in('ETH:1','USDT:1','USDC:1','WBTC:1')),
 crypto_atomic numeric(78,0) not null check(crypto_atomic>0),
 php_minor bigint not null check(php_minor>0), fee_minor bigint not null check(fee_minor>=0),
 expires_at timestamptz not null, source_reference text not null,
 check(side='BUY' or php_minor>fee_minor)
);
create table paymoney_treasury.orders (
 id uuid primary key, user_id text not null, quote_id uuid not null unique references paymoney_treasury.quotes,
 idempotency_key text not null, request_hash text not null check(request_hash~'^[a-f0-9]{64}$'),
 state text not null check(state in('RESERVED','SUBMITTED','UNCERTAIN','COMPLETED','FAILED')),
 submission_reference text unique, settlement_reference text unique,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(user_id,idempotency_key)
);
create table paymoney_treasury.journals (
 event_key text primary key, order_id uuid references paymoney_treasury.orders,
 request_hash text not null check(request_hash~'^[a-f0-9]{64}$'),
 kind text not null, created_at timestamptz not null default now()
);
create table paymoney_treasury.entries (
 id bigint generated always as identity primary key,
 event_key text not null references paymoney_treasury.journals,
 account_id text not null references paymoney_treasury.accounts,
 available_delta numeric(78,0) not null, held_delta numeric(78,0) not null,
 check(available_delta<>0 or held_delta<>0)
);
create function paymoney_treasury.deny_mutation() returns trigger language plpgsql as $$
begin raise exception 'IMMUTABLE_FINANCIAL_RECORD';end $$;
create trigger immutable_quote before update or delete on paymoney_treasury.quotes for each row execute function paymoney_treasury.deny_mutation();
create trigger immutable_journal before update or delete on paymoney_treasury.journals for each row execute function paymoney_treasury.deny_mutation();
create trigger immutable_entry before update or delete on paymoney_treasury.entries for each row execute function paymoney_treasury.deny_mutation();

create function paymoney_treasury.ensure_accounts(p_user text,p_asset text) returns void
language plpgsql set search_path=pg_catalog,paymoney_treasury as $$
begin
 if p_user is null or p_user!~'^[A-Za-z0-9_-]{3,100}$' or p_asset not in('ETH:1','USDT:1','USDC:1','WBTC:1') then raise exception 'INVALID_ACCOUNT';end if;
 insert into accounts(id,owner_id,asset,kind) values
 ('customer:'||p_user||':PHP',p_user,'PHP','CUSTOMER'),
 ('customer:'||p_user||':'||p_asset,p_user,p_asset,'CUSTOMER'),
 ('treasury:PHP','treasury','PHP','TREASURY'),('treasury:'||p_asset,'treasury',p_asset,'TREASURY'),
 ('fee:PHP','fee','PHP','FEE'),('external:PHP','external','PHP','EXTERNAL'),
 ('external:'||p_asset,'external',p_asset,'EXTERNAL') on conflict do nothing;
end $$;

create function paymoney_treasury.post(p_event text,p_order uuid,p_hash text,p_kind text,p_entries jsonb)
returns void language plpgsql set search_path=pg_catalog,paymoney_treasury as $$
declare n integer;
begin
 if jsonb_typeof(p_entries)<>'array' or jsonb_array_length(p_entries)<2 then raise exception 'INVALID_JOURNAL';end if;
 perform 1 from accounts a join jsonb_to_recordset(p_entries) x(id text,a numeric,h numeric) on a.id=x.id order by a.id for update of a;
 select count(*) into n from jsonb_to_recordset(p_entries) x(id text,a numeric,h numeric)
 where x.a is null or x.h is null or x.a<>trunc(x.a) or x.h<>trunc(x.h) or (x.a=0 and x.h=0) or not exists(select 1 from accounts where id=x.id);
 if n<>0 then raise exception 'INVALID_JOURNAL_ENTRY';end if;
 if exists(select a.asset from jsonb_to_recordset(p_entries) x(id text,a numeric,h numeric) join accounts a on a.id=x.id group by a.asset having sum(x.a+x.h)<>0) then raise exception 'UNBALANCED_JOURNAL';end if;
 insert into journals(event_key,order_id,request_hash,kind) values(p_event,p_order,p_hash,p_kind);
 insert into entries(event_key,account_id,available_delta,held_delta) select p_event,x.id,x.a,x.h from jsonb_to_recordset(p_entries) x(id text,a numeric,h numeric);
 update accounts a set available=a.available+x.a,held=a.held+x.h from
 (select id,sum(a) a,sum(h) h from jsonb_to_recordset(p_entries) x(id text,a numeric,h numeric) group by id)x where a.id=x.id;
 -- Account CHECK constraints make the entire operation roll back on insufficient funds.
end $$;

create function paymoney_treasury.reserve(p_id uuid,p_user text,p_quote uuid,p_key text,p_hash text)
returns paymoney_treasury.orders language plpgsql security definer set search_path=pg_catalog,paymoney_treasury as $$
declare q quotes;o orders;payer text;inventory text;principal numeric;
begin
 perform pg_advisory_xact_lock(75536001);
 if p_key is null or p_key!~'^[A-Za-z0-9._-]{8,128}$' then raise exception 'INVALID_IDEMPOTENCY_KEY';end if;
 select * into o from orders where user_id=p_user and idempotency_key=p_key;
 if found then
  if o.request_hash<>p_hash or o.quote_id<>p_quote then raise exception 'IDEMPOTENCY_CONFLICT';end if; return o;
 end if;
 select * into q from quotes where id=p_quote and user_id=p_user for update;
 if not found then raise exception 'OWN_QUOTE_REQUIRED';end if;
 if q.expires_at<=clock_timestamp() then raise exception 'QUOTE_EXPIRED';end if;
 perform ensure_accounts(p_user,q.asset);
 insert into orders(id,user_id,quote_id,idempotency_key,request_hash,state) values(p_id,p_user,p_quote,p_key,p_hash,'RESERVED') returning * into o;
 payer:=case q.side when 'BUY' then 'customer:'||p_user||':PHP' else 'treasury:PHP' end;
 inventory:=case q.side when 'BUY' then 'treasury:'||q.asset else 'customer:'||p_user||':'||q.asset end;
 principal:=case q.side when 'BUY' then q.php_minor+q.fee_minor else q.php_minor end;
 perform post('reserve:'||p_id,p_id,p_hash,'RESERVE',jsonb_build_array(
 jsonb_build_object('id',payer,'a',-principal,'h',principal),
 jsonb_build_object('id',inventory,'a',-q.crypto_atomic,'h',q.crypto_atomic)));
 return o;
end $$;

create function paymoney_treasury.begin_submission(p_id uuid,p_user text,p_reference text)
returns paymoney_treasury.orders language plpgsql security definer set search_path=pg_catalog,paymoney_treasury as $$
declare o orders;q quotes;
begin
 perform pg_advisory_xact_lock(75536001);
 select * into o from orders where id=p_id and user_id=p_user for update;
 if not found then raise exception 'OWN_ORDER_REQUIRED';end if;
 if o.state<>'RESERVED' then return null;end if;
 select * into q from quotes where id=o.quote_id;
 if q.expires_at<=clock_timestamp() then raise exception 'QUOTE_EXPIRED';end if;
 if p_reference is null or length(p_reference)<8 then raise exception 'SUBMISSION_REFERENCE_REQUIRED';end if;
 update orders set state='SUBMITTED',submission_reference=p_reference,updated_at=now() where id=p_id returning * into o;
 return o;
end $$;

create function paymoney_treasury.mark_uncertain(p_id uuid,p_user text,p_reference text)
returns void language plpgsql security definer set search_path=pg_catalog,paymoney_treasury as $$
begin
 update orders set state='UNCERTAIN',updated_at=now() where id=p_id and user_id=p_user and state='SUBMITTED' and submission_reference=p_reference;
end $$;

create function paymoney_treasury.finalize(p_id uuid,p_user text,p_submission text,p_settlement text,p_success boolean,p_proof jsonb,p_hash text)
returns paymoney_treasury.orders language plpgsql security definer set search_path=pg_catalog,paymoney_treasury as $$
declare o orders;q quotes;payer text;inventory text;receiver text;crypto_receiver text;principal numeric;net numeric;legs jsonb;
begin
 perform pg_advisory_xact_lock(75536001);
 select * into o from orders where id=p_id and user_id=p_user for update;
 if not found then raise exception 'OWN_ORDER_REQUIRED';end if;
 if o.state in('COMPLETED','FAILED') then
  if o.settlement_reference<>p_settlement or (o.state='COMPLETED') is distinct from p_success then raise exception 'TERMINAL_CONFLICT';end if;return o;
 end if;
 if o.state not in('SUBMITTED','UNCERTAIN') or o.submission_reference is distinct from p_submission then raise exception 'SUBMISSION_MISMATCH';end if;
 select * into q from quotes where id=o.quote_id;
 if p_success is null or p_settlement is null or length(p_settlement)<8 or
 p_proof->>'orderId' is distinct from p_id::text or p_proof->>'userId' is distinct from p_user or
 p_proof->>'submissionReference' is distinct from p_submission or p_proof->>'settlementReference' is distinct from p_settlement or
 p_proof->>'asset' is distinct from q.asset or p_proof->>'side' is distinct from q.side or
 p_proof->>'phpMinor' is distinct from q.php_minor::text or p_proof->>'cryptoAtomic' is distinct from q.crypto_atomic::text or
 p_proof->>'feeMinor' is distinct from q.fee_minor::text or
 p_proof->>'outcome' is distinct from (case p_success when true then 'SETTLED' else 'FAILED_NO_EXECUTION' end)
 then raise exception 'SETTLEMENT_EVIDENCE_MISMATCH';end if;
 payer:=case q.side when 'BUY' then 'customer:'||p_user||':PHP' else 'treasury:PHP' end;
 inventory:=case q.side when 'BUY' then 'treasury:'||q.asset else 'customer:'||p_user||':'||q.asset end;
 principal:=case q.side when 'BUY' then q.php_minor+q.fee_minor else q.php_minor end;
 if not p_success then
  legs:=jsonb_build_array(jsonb_build_object('id',payer,'a',principal,'h',-principal),jsonb_build_object('id',inventory,'a',q.crypto_atomic,'h',-q.crypto_atomic));
 else
  receiver:=case q.side when 'BUY' then 'treasury:PHP' else 'customer:'||p_user||':PHP' end;
  crypto_receiver:=case q.side when 'BUY' then 'customer:'||p_user||':'||q.asset else 'treasury:'||q.asset end;
  net:=case q.side when 'BUY' then q.php_minor else q.php_minor-q.fee_minor end;
  legs:=jsonb_build_array(jsonb_build_object('id',payer,'a',0,'h',-principal),
   jsonb_build_object('id',receiver,'a',net,'h',0),
   jsonb_build_object('id',inventory,'a',0,'h',-q.crypto_atomic),
   jsonb_build_object('id',crypto_receiver,'a',q.crypto_atomic,'h',0));
  if q.fee_minor>0 then legs:=legs||jsonb_build_array(jsonb_build_object('id','fee:PHP','a',q.fee_minor,'h',0));end if;
 end if;
 perform post('finalize:'||p_id,p_id,p_hash,case p_success when true then 'SETTLE' else 'RELEASE' end,legs);
 update orders set state=case p_success when true then 'COMPLETED' else 'FAILED' end,settlement_reference=p_settlement,updated_at=now() where id=p_id returning * into o;
 return o;
end $$;

create function paymoney_treasury.cancel_unsubmitted(p_id uuid,p_user text)
returns paymoney_treasury.orders language plpgsql security definer set search_path=pg_catalog,paymoney_treasury as $$
declare o orders;q quotes;payer text;inventory text;principal numeric;
begin
 perform pg_advisory_xact_lock(75536001);
 select * into o from orders where id=p_id and user_id=p_user for update;
 if not found then raise exception 'OWN_ORDER_REQUIRED';end if;
 if o.state='FAILED' and o.submission_reference is null then return o;end if;
 if o.state<>'RESERVED' or o.submission_reference is not null then raise exception 'CANNOT_RELEASE_SUBMITTED_ORDER';end if;
 select * into q from quotes where id=o.quote_id;
 payer:=case q.side when 'BUY' then 'customer:'||p_user||':PHP' else 'treasury:PHP' end;
 inventory:=case q.side when 'BUY' then 'treasury:'||q.asset else 'customer:'||p_user||':'||q.asset end;
 principal:=case q.side when 'BUY' then q.php_minor+q.fee_minor else q.php_minor end;
 perform post('cancel:'||p_id,p_id,o.request_hash,'CANCEL',jsonb_build_array(jsonb_build_object('id',payer,'a',principal,'h',-principal),jsonb_build_object('id',inventory,'a',q.crypto_atomic,'h',-q.crypto_atomic)));
 update orders set state='FAILED',updated_at=now() where id=p_id returning * into o;return o;
end $$;

alter table paymoney_treasury.accounts enable row level security;
alter table paymoney_treasury.quotes enable row level security;
alter table paymoney_treasury.orders enable row level security;
alter table paymoney_treasury.journals enable row level security;
alter table paymoney_treasury.entries enable row level security;
create table paymoney_treasury.outbox (
 event_id uuid primary key default gen_random_uuid(), order_id uuid not null references paymoney_treasury.orders,
 state text not null, payload jsonb not null, attempts integer not null default 0 check(attempts between 0 and 8),
 next_attempt_at timestamptz not null default now(),lease_token uuid,lease_until timestamptz,
 acknowledged_at timestamptz,unique(order_id,state)
);
alter table paymoney_treasury.outbox enable row level security;
create function paymoney_treasury.enqueue_order() returns trigger language plpgsql set search_path=pg_catalog,paymoney_treasury as $$
declare q quotes;
begin
 if new.state in('COMPLETED','FAILED') and new.state is distinct from old.state then
  select * into q from quotes where id=new.quote_id;
  insert into outbox(order_id,state,payload) values(new.id,new.state,jsonb_build_object(
  'schemaVersion',1,'partner','PAYMONEY','orderId',new.id,'userId',new.user_id,'status',new.state,
  'side',q.side,'asset',q.asset,'cryptoAtomic',q.crypto_atomic::text,'phpMinor',q.php_minor::text,'feeMinor',q.fee_minor::text,
  'netPhpMinor',(case q.side when 'SELL' then q.php_minor-q.fee_minor else 0 end)::text,
  'totalPhpDebitMinor',(case q.side when 'BUY' then q.php_minor+q.fee_minor else 0 end)::text,
  'settlementReference',new.settlement_reference)) on conflict do nothing;
 end if;return new;
end $$;
create trigger treasury_order_event after update of state on paymoney_treasury.orders for each row execute function paymoney_treasury.enqueue_order();
create function paymoney_treasury.claim_event(p_token uuid) returns paymoney_treasury.outbox
language plpgsql security definer set search_path=pg_catalog,paymoney_treasury as $$
declare e outbox;
begin
 if p_token is null then raise exception 'LEASE_REQUIRED';end if;
 select * into e from outbox where acknowledged_at is null and attempts<8 and next_attempt_at<=now()
 and (lease_until is null or lease_until<now()) order by next_attempt_at,event_id for update skip locked limit 1;
 if not found then return null;end if;
 update outbox set attempts=attempts+1,lease_token=p_token,lease_until=now()+interval '90 seconds',
 next_attempt_at=now()+least(3600,30*power(2,attempts+1))*interval '1 second' where event_id=e.event_id returning * into e;return e;
end $$;
create function paymoney_treasury.finish_event(p_event uuid,p_token uuid,p_ack boolean) returns boolean
language plpgsql security definer set search_path=pg_catalog,paymoney_treasury as $$
declare n integer;
begin
 update outbox set acknowledged_at=case when p_ack then now() else acknowledged_at end,lease_token=null,lease_until=null
 where event_id=p_event and lease_token=p_token and acknowledged_at is null;
 get diagnostics n=row_count;return n=1;
end $$;
revoke all on all tables in schema paymoney_treasury from public;
revoke all on all functions in schema paymoney_treasury from public;
-- No API/service grants until a reviewed authenticated server adapter is provisioned.

-- Source: control/php-funding.sql
-- Source only. Apply solely to the verified Pay Money wallet database.
-- This migration creates no funds and does not modify any existing wallet row.

create schema paymoney_funding;
revoke all on schema paymoney_funding from public,anon,authenticated;
create table paymoney_funding.orders(
 id uuid primary key, customer_wallet_id text not null, treasury_wallet_id text not null, payer_id bigint not null,
 side text not null check(side in('BUY','SELL')),
 principal_minor bigint not null check(principal_minor>0),
 fee_minor bigint not null check(fee_minor>=0),
 debit_minor bigint not null check(debit_minor>0),
 request_hash text not null check(request_hash~'^[a-f0-9]{64}$'),
 state text not null check(state in('HELD','SUBMITTED','COMMITTED','RELEASED')),
 submission_reference text unique, settlement_reference text unique,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 check(side='BUY' or principal_minor>fee_minor)
);
create table paymoney_funding.events(
 id bigint generated always as identity primary key,order_id uuid not null references paymoney_funding.orders,
 kind text not null check(kind in('RESERVED','SUBMITTED','COMMITTED','RELEASED')),
 amount_minor bigint not null check(amount_minor>0),reference text not null,
 created_at timestamptz not null default now(), unique(order_id,kind)
);
alter table paymoney_funding.orders enable row level security;
alter table paymoney_funding.events enable row level security;
revoke all on all tables in schema paymoney_funding from public,anon,authenticated;
create function paymoney_funding.assert_private_wallet() returns void
language plpgsql set search_path=pg_catalog,public as $$
begin
 -- Conservative preflight: no conversion of a publicly writable/readable balance.
 if has_table_privilege('anon','public.wallet_users','SELECT')
 or has_table_privilege('anon','public.wallet_users','UPDATE')
 or has_table_privilege('anon','public.wallet_users','INSERT')
 or has_table_privilege('authenticated','public.wallet_users','UPDATE')
 or has_table_privilege('authenticated','public.wallet_users','INSERT')
 then raise exception 'WALLET_ACCESS_HARDENING_REQUIRED';end if;
end $$;
create function public.paymoney_reserve_php_funding(
 p_order uuid,p_customer text,p_treasury text,p_side text,p_principal bigint,p_fee bigint,p_hash text
) returns jsonb language plpgsql security definer set search_path=pg_catalog,public,paymoney_funding as $$
declare o paymoney_funding.orders;w public.wallet_users;customer_count integer;payer_wallet text;debit bigint;
begin
 perform paymoney_funding.assert_private_wallet();
 if p_order is null or p_customer is null or p_treasury is null or p_customer=p_treasury
 or p_customer!~'^[A-Za-z0-9_-]{3,100}$' or p_treasury!~'^[A-Za-z0-9_-]{3,100}$'
 or p_side is null or p_side not in('BUY','SELL') or p_principal is null or p_principal<=0
 or p_principal>1000000000000 or p_fee is null or p_fee<0 or p_fee>p_principal
 or (p_side='SELL' and p_principal<=p_fee) or p_hash is null or p_hash!~'^[a-f0-9]{64}$'
 then raise exception 'INVALID_FUNDING_REQUEST';end if;
 perform pg_advisory_xact_lock(hashtextextended('paymoney-funding:'||p_order::text,0));
 select * into o from paymoney_funding.orders where id=p_order for update;
 if found then
  if o.customer_wallet_id is distinct from p_customer or o.treasury_wallet_id is distinct from p_treasury or o.side is distinct from p_side
  or o.principal_minor is distinct from p_principal or o.fee_minor is distinct from p_fee
  or o.request_hash is distinct from p_hash
  or not exists(select 1 from wallet_users where id=o.payer_id and wallet_id=case p_side when 'BUY' then p_customer else p_treasury end)
  then raise exception 'FUNDING_IDEMPOTENCY_CONFLICT';end if;
  return to_jsonb(o)||jsonb_build_object('principal_minor',o.principal_minor::text,'fee_minor',o.fee_minor::text,'debit_minor',o.debit_minor::text);
 end if;
 select count(*) into customer_count from wallet_users where wallet_id=p_customer;
 if customer_count<>1 then raise exception 'UNIQUE_CUSTOMER_WALLET_REQUIRED';end if;
 select count(*) into customer_count from wallet_users where wallet_id=p_treasury;
 if customer_count<>1 then raise exception 'UNIQUE_TREASURY_WALLET_REQUIRED';end if;
 payer_wallet:=case p_side when 'BUY' then p_customer else p_treasury end;
 select * into w from wallet_users where wallet_id=payer_wallet for update;
 debit:=case p_side when 'BUY' then p_principal+p_fee else p_principal end;
 if w.balance is null or w.balance<0 or w.balance*100<>trunc(w.balance*100) then raise exception 'INVALID_AUTHORITATIVE_PHP_BALANCE';end if;
 if w.balance*100<debit then raise exception 'INSUFFICIENT_AUTHORITATIVE_PHP_FUNDS';end if;
 insert into paymoney_funding.orders(id,customer_wallet_id,treasury_wallet_id,payer_id,side,principal_minor,fee_minor,debit_minor,request_hash,state)
 values(p_order,p_customer,p_treasury,w.id,p_side,p_principal,p_fee,debit,p_hash,'HELD') returning * into o;
 update wallet_users set balance=balance-debit::numeric/100 where id=w.id;
 insert into paymoney_funding.events(order_id,kind,amount_minor,reference)values(p_order,'RESERVED',debit,'PMF-'||p_order::text);
 return to_jsonb(o)||jsonb_build_object('principal_minor',p_principal::text,'fee_minor',p_fee::text,'debit_minor',debit::text);
end $$;
create function public.paymoney_mark_php_submitted(p_order uuid,p_hash text,p_submission text) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,paymoney_funding as $$
declare o paymoney_funding.orders;
begin
 select * into o from paymoney_funding.orders where id=p_order for update;
 if not found or o.request_hash is distinct from p_hash or p_submission is null or length(p_submission)<8 then raise exception 'BOUND_FUNDING_ORDER_REQUIRED';end if;
 if o.state='SUBMITTED' and o.submission_reference=p_submission then return to_jsonb(o);end if;
 if o.state<>'HELD' then raise exception 'FUNDING_NOT_HELD';end if;
 update paymoney_funding.orders set state='SUBMITTED',submission_reference=p_submission,updated_at=now() where id=p_order returning * into o;
 insert into paymoney_funding.events(order_id,kind,amount_minor,reference)values(p_order,'SUBMITTED',o.debit_minor,p_submission);
 return to_jsonb(o);
end $$;
create function public.paymoney_release_unsubmitted_php(p_order uuid,p_hash text) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,paymoney_funding as $$
declare o paymoney_funding.orders;
begin
 perform paymoney_funding.assert_private_wallet();
 select * into o from paymoney_funding.orders where id=p_order for update;
 if not found or o.request_hash is distinct from p_hash then raise exception 'BOUND_FUNDING_ORDER_REQUIRED';end if;
 if o.state='RELEASED' then return to_jsonb(o);end if;
 if o.state<>'HELD' then raise exception 'SUBMITTED_FUNDS_REQUIRE_RECONCILIATION';end if;
 update wallet_users set balance=balance+o.debit_minor::numeric/100 where id=o.payer_id;
 if not found then raise exception 'PAYER_WALLET_REQUIRED';end if;
 update paymoney_funding.orders set state='RELEASED',updated_at=now() where id=p_order returning * into o;
 insert into paymoney_funding.events(order_id,kind,amount_minor,reference)values(p_order,'RELEASED',o.debit_minor,'PMF-RELEASE-'||p_order::text);
 return to_jsonb(o);
end $$;
create function public.paymoney_commit_php_funding(p_order uuid,p_hash text,p_submission text,p_settlement text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,paymoney_funding as $$
declare o paymoney_funding.orders;w public.wallet_users;n integer;credit bigint;
begin
 perform paymoney_funding.assert_private_wallet();
 select * into o from paymoney_funding.orders where id=p_order for update;
 if not found or o.request_hash is distinct from p_hash or o.submission_reference is distinct from p_submission
 or p_settlement is null or p_settlement!~'^0x[a-f0-9]{64}$' then raise exception 'VERIFIED_BOUND_SETTLEMENT_REQUIRED';end if;
 if o.state='COMMITTED' then
  if o.settlement_reference is distinct from p_settlement then raise exception 'FUNDING_SETTLEMENT_CONFLICT';end if;
  return to_jsonb(o);
 end if;
 if o.state<>'SUBMITTED' then raise exception 'SUBMITTED_FUNDING_REQUIRED';end if;
 -- Only a server that has verified exact finalized chain delivery may call this RPC.
 -- BUY credits treasury principal. SELL credits net PHP to the bound customer.
 -- The difference remains explicitly recorded as fee escrow in the immutable order.
 if o.side in('BUY','SELL') then
  select count(*) into n from wallet_users where wallet_id=case o.side when 'BUY' then o.treasury_wallet_id else o.customer_wallet_id end;
  if n<>1 then raise exception 'UNIQUE_SETTLEMENT_WALLET_REQUIRED';end if;
  select * into w from wallet_users where wallet_id=case o.side when 'BUY' then o.treasury_wallet_id else o.customer_wallet_id end for update;
  credit:=case o.side when 'BUY' then o.principal_minor else o.principal_minor-o.fee_minor end;
  if w.balance is null or w.balance<0 or w.balance*100<>trunc(w.balance*100) then raise exception 'INVALID_AUTHORITATIVE_PHP_BALANCE';end if;
  update wallet_users set balance=balance+credit::numeric/100 where id=w.id;
 end if;
 update paymoney_funding.orders set state='COMMITTED',settlement_reference=p_settlement,updated_at=now() where id=p_order returning * into o;
 insert into paymoney_funding.events(order_id,kind,amount_minor,reference)values(p_order,'COMMITTED',o.debit_minor,p_settlement);
 return to_jsonb(o);
end $$;
revoke all on all functions in schema paymoney_funding from public,anon,authenticated;
revoke all on function public.paymoney_reserve_php_funding(uuid,text,text,text,bigint,bigint,text),public.paymoney_mark_php_submitted(uuid,text,text),public.paymoney_release_unsubmitted_php(uuid,text),public.paymoney_commit_php_funding(uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.paymoney_reserve_php_funding(uuid,text,text,text,bigint,bigint,text),public.paymoney_mark_php_submitted(uuid,text,text),public.paymoney_release_unsubmitted_php(uuid,text),public.paymoney_commit_php_funding(uuid,text,text,text) to service_role;

-- Source: control/runtime.sql
-- Unified runtime: PHP wallet reservation and crypto control ledger share one transaction.

create table public.paymoney_runtime_settings(
 singleton boolean primary key default true check(singleton),
 treasury_wallet text not null default 'PM-INTERNAL-TREASURY' check(treasury_wallet='PM-INTERNAL-TREASURY'),
 ethereum_address text not null default '0xc47133a6bd653793562a1ea25cb1d3161fbd99cd' check(ethereum_address='0xc47133a6bd653793562a1ea25cb1d3161fbd99cd'),
 enabled boolean not null default false,signer_proof_hash text,signer_verified_at timestamptz,
 fee_bps integer not null default 5 check(fee_bps=5)
);
insert into public.paymoney_runtime_settings(singleton)values(true);
create table public.paymoney_runtime_bindings(wallet_id text primary key,address text not null unique check(address~'^0x[a-f0-9]{40}$'),binding_id text not null,created_at timestamptz not null default now());
create table public.paymoney_runtime_intents(
 order_id uuid primary key references paymoney_treasury.orders,customer_address text not null,
 funding_hash text not null,intent jsonb,from_address text,nonce bigint,
 transaction_hash text unique,receipt_hash text,unique(from_address,nonce)
);
create table public.paymoney_treasury_challenges(id uuid primary key,challenge jsonb not null,expires_at timestamptz not null,consumed_at timestamptz);
do $$declare n text;begin foreach n in array array['paymoney_runtime_settings','paymoney_runtime_bindings','paymoney_runtime_intents','paymoney_treasury_challenges']loop
 execute format('alter table public.%I enable row level security',n);
 execute format('revoke all on public.%I from public,anon,authenticated',n);
 execute format('grant select,insert,update on public.%I to service_role',n);
end loop;end $$;
create function paymoney_treasury.sync_observed(p_id text,p_amount numeric,p_event text)returns void
language plpgsql set search_path=pg_catalog,paymoney_treasury as $$
declare a accounts;delta numeric;
begin
 select * into a from accounts where id=p_id for update;
 if not found or p_amount is null or p_amount<0 or p_amount<>trunc(p_amount) or p_amount<a.held then raise exception 'INVALID_OR_INSUFFICIENT_OBSERVED_BACKING';end if;
 delta:=p_amount-a.held-a.available;if delta=0 then return;end if;
 perform post(p_event,null,encode(sha256(convert_to(p_event,'UTF8')),'hex'),'OBSERVED_CONTROL_BALANCE',jsonb_build_array(
 jsonb_build_object('id',p_id,'a',delta,'h',0),jsonb_build_object('id','external:'||a.asset,'a',-delta,'h',0)));
end $$;
revoke all on function paymoney_treasury.sync_observed(text,numeric,text)from public,anon,authenticated;
create function public.paymoney_runtime_bind(p_wallet text,p_address text,p_binding text)returns void
language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if p_wallet is null or p_wallet!~'^[A-Za-z0-9_-]{3,100}$' or p_address is null or p_address!~'^0x[a-f0-9]{40}$' or p_binding is null or length(p_binding)<3 then raise exception 'VERIFIED_BINDING_REQUIRED';end if;
 if not exists(select 1 from wallet_users where wallet_id=p_wallet and p_wallet<>'PM-INTERNAL-TREASURY')then raise exception 'CUSTOMER_WALLET_REQUIRED';end if;
 insert into paymoney_runtime_bindings values(p_wallet,p_address,p_binding)on conflict(wallet_id)do nothing;
 if not exists(select 1 from paymoney_runtime_bindings where wallet_id=p_wallet and address=p_address and binding_id=p_binding)then raise exception 'BINDING_REASSIGNMENT_DENIED';end if;
end $$;
create function public.paymoney_runtime_quote(p_wallet text,p_quote jsonb)returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,paymoney_treasury as $$
declare q paymoney_treasury.quotes;s paymoney_runtime_settings;
begin
 select * into s from paymoney_runtime_settings where singleton;
 if not s.enabled or s.signer_proof_hash is null then raise exception 'TREASURY_OWNER_SIGNATURE_REQUIRED';end if;
 if not exists(select 1 from paymoney_runtime_bindings where wallet_id=p_wallet) then raise exception 'VERIFIED_BINDING_REQUIRED';end if;
 if (p_quote->>'expires_at')::timestamptz<=clock_timestamp() or (p_quote->>'expires_at')::timestamptz>clock_timestamp()+interval '31 seconds'
 or (p_quote->>'php_minor')::bigint>1000000000000 or (p_quote->>'fee_minor')::bigint<>ceil((p_quote->>'php_minor')::numeric*s.fee_bps/10000)
 then raise exception 'INVALID_FIRM_QUOTE';end if;
 insert into quotes values((p_quote->>'id')::uuid,p_wallet,p_quote->>'side',p_quote->>'asset',(p_quote->>'crypto_atomic')::numeric,(p_quote->>'php_minor')::bigint,(p_quote->>'fee_minor')::bigint,(p_quote->>'expires_at')::timestamptz,p_quote->>'source_reference')returning * into q;
 return to_jsonb(q)||jsonb_build_object('php_minor',q.php_minor::text,'crypto_atomic',q.crypto_atomic::text,'fee_minor',q.fee_minor::text);
end $$;
create function public.paymoney_runtime_reserve(p_wallet text,p_quote uuid,p_key text,p_hash text,p_observation jsonb)returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,paymoney_treasury as $$
declare q paymoney_treasury.quotes;o paymoney_treasury.orders;s paymoney_runtime_settings;b paymoney_runtime_bindings;w wallet_users;t wallet_users;order_id uuid;fund_hash text;
begin
 perform pg_advisory_xact_lock(75536001);perform paymoney_funding.assert_private_wallet();
 select * into o from orders where user_id=p_wallet and idempotency_key=p_key;
 if found then if o.quote_id<>p_quote or o.request_hash<>p_hash then raise exception 'IDEMPOTENCY_CONFLICT';end if;return to_jsonb(o);end if;
 select * into s from paymoney_runtime_settings where singleton;if not s.enabled then raise exception 'TREASURY_OWNER_SIGNATURE_REQUIRED';end if;
 select * into q from quotes where id=p_quote and user_id=p_wallet;if not found then raise exception 'OWN_QUOTE_REQUIRED';end if;
 select * into b from paymoney_runtime_bindings where wallet_id=p_wallet;if not found then raise exception 'VERIFIED_BINDING_REQUIRED';end if;
 if p_observation->>'customer' is distinct from b.address or p_observation->>'treasury' is distinct from s.ethereum_address or p_observation->>'asset' is distinct from q.asset
 or (p_observation->>'observedAt')::timestamptz<clock_timestamp()-interval '30 seconds' or (p_observation->>'observedAt')::timestamptz>clock_timestamp()+interval '5 seconds'
 or p_observation->>'customerAtomic' is null or p_observation->>'treasuryAtomic' is null then raise exception 'FRESH_VERIFIED_BACKING_REQUIRED';end if;
 if (select count(*)from wallet_users where wallet_id=p_wallet)<>1 or(select count(*)from wallet_users where wallet_id=s.treasury_wallet)<>1 then raise exception 'UNIQUE_FUNDING_WALLETS_REQUIRED';end if;
 perform 1 from wallet_users where wallet_id in(p_wallet,s.treasury_wallet) order by id for update;
 select * into w from wallet_users where wallet_id=p_wallet;select * into t from wallet_users where wallet_id=s.treasury_wallet;
 order_id:=gen_random_uuid();perform ensure_accounts(p_wallet,q.asset);
 -- These are control-book observations of existing funds, not wallet credits.
 perform sync_observed('customer:'||p_wallet||':PHP',w.balance*100+(select held from accounts where id='customer:'||p_wallet||':PHP'),'observe:'||order_id||':customerPHP');
 perform sync_observed('treasury:PHP',t.balance*100+(select held from accounts where id='treasury:PHP'),'observe:'||order_id||':treasuryPHP');
 perform sync_observed('customer:'||p_wallet||':'||q.asset,(p_observation->>'customerAtomic')::numeric,'observe:'||order_id||':customerCrypto');
 perform sync_observed('treasury:'||q.asset,(p_observation->>'treasuryAtomic')::numeric,'observe:'||order_id||':treasuryCrypto');
 fund_hash:=encode(sha256(convert_to(p_hash||':'||order_id::text,'UTF8')),'hex');
 perform public.paymoney_reserve_php_funding(order_id,p_wallet,s.treasury_wallet,q.side,q.php_minor,q.fee_minor,fund_hash);
 o:=reserve(order_id,p_wallet,p_quote,p_key,p_hash);
 insert into paymoney_runtime_intents(order_id,customer_address,funding_hash)values(order_id,b.address,fund_hash);
 return to_jsonb(o);
end $$;
create function public.paymoney_runtime_context(p_order uuid,p_wallet text default null)returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,paymoney_treasury as $$
declare o paymoney_treasury.orders;q paymoney_treasury.quotes;i paymoney_runtime_intents;s paymoney_runtime_settings;
begin
 select * into o from orders where id=p_order and(p_wallet is null or user_id=p_wallet);if not found then raise exception 'OWN_ORDER_REQUIRED';end if;
 select * into q from quotes where id=o.quote_id;select * into i from paymoney_runtime_intents where order_id=p_order;select * into s from paymoney_runtime_settings where singleton;
 return jsonb_build_object('order',to_jsonb(o),'quote',to_jsonb(q)||jsonb_build_object('crypto_atomic',q.crypto_atomic::text,'php_minor',q.php_minor::text,'fee_minor',q.fee_minor::text),'customer',i.customer_address,'treasury',s.ethereum_address,'intent',i.intent,'transactionHash',i.transaction_hash);
end $$;
create function public.paymoney_runtime_prepare(p_order uuid,p_wallet text,p_intent jsonb)returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,paymoney_treasury as $$
declare c jsonb;i paymoney_runtime_intents;sender text;
begin
 perform pg_advisory_xact_lock(75536001);c:=public.paymoney_runtime_context(p_order,p_wallet);
 select * into i from paymoney_runtime_intents where order_id=p_order for update;if i.intent is not null then return i.intent;end if;
 if p_intent->>'orderId' is distinct from p_order::text or p_intent->>'walletId' is distinct from c#>>'{order,user_id}' or p_intent->>'ownerId' is distinct from c#>>'{order,user_id}'
 or p_intent->>'treasury' is distinct from c->>'treasury' or p_intent->>'customer' is distinct from c->>'customer' or p_intent->>'asset' is distinct from c#>>'{quote,asset}' or p_intent->>'side' is distinct from c#>>'{quote,side}'
 or p_intent->>'phpMinor' is distinct from c#>>'{quote,php_minor}' or p_intent->>'feeMinor' is distinct from c#>>'{quote,fee_minor}'
 or p_intent->>'amountAtomic' is distinct from c#>>'{quote,crypto_atomic}' or p_intent->>'submissionReference' is distinct from 'PMT-'||p_order::text or p_intent->>'nonce' is null or (p_intent->>'nonce')::bigint<0 then raise exception 'EXECUTION_INTENT_MISMATCH';end if;
 sender:=case p_intent->>'side' when 'BUY' then c->>'treasury' else c->>'customer' end;
 update paymoney_runtime_intents set intent=p_intent,from_address=sender,nonce=(p_intent->>'nonce')::bigint where order_id=p_order;
 perform begin_submission(p_order,p_wallet,'PMT-'||p_order::text);
 perform public.paymoney_mark_php_submitted(p_order,i.funding_hash,'PMT-'||p_order::text);
 return p_intent;
end $$;
create function public.paymoney_runtime_record_hash(p_order uuid,p_wallet text,p_hash text)returns void
language plpgsql security definer set search_path=pg_catalog,public,paymoney_treasury as $$
begin
 if p_hash is null or p_hash!~'^0x[a-f0-9]{64}$' or not exists(select 1 from orders o join paymoney_runtime_intents i on i.order_id=o.id where o.id=p_order and(p_wallet is null or o.user_id=p_wallet)and o.state in('SUBMITTED','UNCERTAIN')and i.intent is not null) then raise exception 'SUBMITTED_OWN_ORDER_REQUIRED';end if;
 update paymoney_runtime_intents set transaction_hash=p_hash where order_id=p_order;
end $$;
create function public.paymoney_runtime_finalize(p_order uuid,p_wallet text,p_evidence jsonb,p_evidence_hash text)returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,paymoney_treasury as $$
declare c jsonb;o paymoney_treasury.orders;i paymoney_runtime_intents;proof jsonb;tx text;
begin
 perform pg_advisory_xact_lock(75536001);c:=public.paymoney_runtime_context(p_order,p_wallet);select * into i from paymoney_runtime_intents where order_id=p_order for update;
 tx:=p_evidence->>'transactionHash';
 if i.intent is null or p_evidence->>'status' is distinct from 'VERIFIED' or p_evidence->>'orderId' is distinct from p_order::text or p_evidence->>'walletId' is distinct from c#>>'{order,user_id}' or p_evidence->>'ownerId' is distinct from c#>>'{order,user_id}'
 or p_evidence->>'asset' is distinct from c#>>'{quote,asset}' or p_evidence->>'side' is distinct from c#>>'{quote,side}' or p_evidence->>'amountAtomic' is distinct from c#>>'{quote,crypto_atomic}'
 or p_evidence->>'submissionReference' is distinct from 'PMT-'||p_order::text or tx is null or tx!~'^0x[a-f0-9]{64}$' or tx is distinct from i.transaction_hash
 or p_evidence_hash is null or p_evidence_hash!~'^[a-f0-9]{64}$' then raise exception 'VERIFIED_DELIVERY_REQUIRED';end if;
 proof:=jsonb_build_object('orderId',p_order,'userId',c#>>'{order,user_id}','submissionReference','PMT-'||p_order::text,'settlementReference',tx,'asset',c#>>'{quote,asset}','side',c#>>'{quote,side}','phpMinor',c#>>'{quote,php_minor}','cryptoAtomic',c#>>'{quote,crypto_atomic}','feeMinor',c#>>'{quote,fee_minor}','outcome','SETTLED');
 o:=finalize(p_order,c#>>'{order,user_id}','PMT-'||p_order::text,tx,true,proof,p_evidence_hash);
 perform public.paymoney_commit_php_funding(p_order,i.funding_hash,'PMT-'||p_order::text,tx);
 update paymoney_runtime_intents set receipt_hash=p_evidence_hash where order_id=p_order;
 return to_jsonb(o);
end $$;
create function public.paymoney_runtime_cancel(p_order uuid,p_wallet text)returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,paymoney_treasury as $$
declare i paymoney_runtime_intents;o paymoney_treasury.orders;
begin
 perform pg_advisory_xact_lock(75536001);select * into i from paymoney_runtime_intents where order_id=p_order;
 o:=cancel_unsubmitted(p_order,p_wallet);perform public.paymoney_release_unsubmitted_php(p_order,i.funding_hash);return to_jsonb(o);
end $$;
create function public.paymoney_runtime_activate(p_challenge uuid,p_proof_hash text)returns void
language plpgsql security definer set search_path=pg_catalog,public as $$
declare c paymoney_treasury_challenges;
begin
 select * into c from paymoney_treasury_challenges where id=p_challenge for update;
 if not found or c.expires_at<=clock_timestamp() or c.consumed_at is not null or c.challenge->>'address'<>'0xc47133a6bd653793562a1ea25cb1d3161fbd99cd' or p_proof_hash is null or p_proof_hash!~'^[a-f0-9]{64}$' then raise exception 'TREASURY_SIGNATURE_REQUIRED';end if;
 perform paymoney_funding.assert_private_wallet();
 if not exists(select 1 from wallet_users where wallet_id='PM-INTERNAL-TREASURY' and pin_hash is null and mobile is null)then raise exception 'INTERNAL_TREASURY_REQUIRED';end if;
 update paymoney_treasury_challenges set consumed_at=now() where id=p_challenge;
 update paymoney_runtime_settings set enabled=true,signer_proof_hash=p_proof_hash,signer_verified_at=now() where singleton;
end $$;
create function public.paymoney_runtime_quote_context(p_quote uuid,p_wallet text)returns jsonb
language sql security definer set search_path=pg_catalog,public,paymoney_treasury as $$
 select to_jsonb(q)||jsonb_build_object('crypto_atomic',q.crypto_atomic::text,'php_minor',q.php_minor::text,'fee_minor',q.fee_minor::text) from quotes q where id=p_quote and user_id=p_wallet;
$$;
create function public.paymoney_runtime_balances(p_wallet text)returns jsonb
language sql security definer set search_path=pg_catalog,public,paymoney_treasury as $$
 select jsonb_build_object('phpHeld',coalesce((select sum(debit_minor)::text from paymoney_funding.orders where customer_wallet_id=p_wallet and side='BUY' and state in('HELD','SUBMITTED')),'0'),
 'crypto',coalesce((select jsonb_agg(jsonb_build_object('asset',asset,'available',available::text,'held',held::text))from accounts where owner_id=p_wallet and kind='CUSTOMER' and asset<>'PHP'),'[]'::jsonb));
$$;
create function public.paymoney_runtime_summary()returns jsonb
language sql security definer set search_path=pg_catalog,public,paymoney_treasury as $$
 select jsonb_build_object('settings',(select jsonb_build_object('enabled',enabled,'treasury_wallet',treasury_wallet,'ethereum_address',ethereum_address,'signer_verified_at',signer_verified_at)from paymoney_runtime_settings where singleton),
 'phpBalanceMinor',coalesce((select (balance*100)::bigint::text from wallet_users where wallet_id='PM-INTERNAL-TREASURY'),'0'),
 'orders',coalesce((select jsonb_agg(to_jsonb(t))from(select o.id,o.user_id as wallet_id,o.state,q.side,q.asset,i.transaction_hash from orders o join quotes q on q.id=o.quote_id join paymoney_runtime_intents i on i.order_id=o.id order by o.created_at desc limit 50)t),'[]'::jsonb));
$$;
create function paymoney_treasury.record_wallet_trade()returns trigger language plpgsql set search_path=pg_catalog,public,paymoney_treasury as $$
declare q quotes;amount numeric;
begin
 if new.state='COMPLETED' and old.state is distinct from new.state then
  select * into q from quotes where id=new.quote_id;
  amount:=(case q.side when 'BUY' then q.php_minor+q.fee_minor else q.php_minor-q.fee_minor end)::numeric/100;
  insert into wallet_transactions(wallet_id,type,amount,reference,status,title)values(new.user_id,'CRYPTO_'||q.side,amount,'PM-CRYPTO-'||new.id::text,'COMPLETED',q.side||' '||split_part(q.asset,':',1));
 end if;return new;
end $$;
revoke all on function paymoney_treasury.record_wallet_trade()from public,anon,authenticated;
create trigger paymoney_wallet_trade_history after update of state on paymoney_treasury.orders for each row execute function paymoney_treasury.record_wallet_trade();
revoke all on function public.paymoney_runtime_bind(text,text,text),public.paymoney_runtime_quote(text,jsonb),public.paymoney_runtime_reserve(text,uuid,text,text,jsonb),public.paymoney_runtime_context(uuid,text),public.paymoney_runtime_prepare(uuid,text,jsonb),public.paymoney_runtime_record_hash(uuid,text,text),public.paymoney_runtime_finalize(uuid,text,jsonb,text),public.paymoney_runtime_cancel(uuid,text),public.paymoney_runtime_activate(uuid,text)from public,anon,authenticated;
grant execute on function public.paymoney_runtime_bind(text,text,text),public.paymoney_runtime_quote(text,jsonb),public.paymoney_runtime_reserve(text,uuid,text,text,jsonb),public.paymoney_runtime_context(uuid,text),public.paymoney_runtime_prepare(uuid,text,jsonb),public.paymoney_runtime_record_hash(uuid,text,text),public.paymoney_runtime_finalize(uuid,text,jsonb,text),public.paymoney_runtime_cancel(uuid,text),public.paymoney_runtime_activate(uuid,text)to service_role;
revoke all on function public.paymoney_runtime_quote_context(uuid,text),public.paymoney_runtime_balances(text),public.paymoney_runtime_summary()from public,anon,authenticated;
grant execute on function public.paymoney_runtime_quote_context(uuid,text),public.paymoney_runtime_balances(text),public.paymoney_runtime_summary()to service_role;

-- Source: sso/account.sql
-- Private authorization-code/PKCE bridge. No users, balances or transactions are merged.

create table public.paymoney_connection_codes(
 code_hash text primary key check(code_hash~'^[a-f0-9]{64}$'),
 session_hash text not null references public.paymoney_trade_sessions(token_hash),
 challenge text not null check(challenge~'^[A-Za-z0-9_-]{43}$'),
 expires_at timestamptz not null,consumed_at timestamptz,created_at timestamptz not null default now()
);
create table public.paymoney_connection_grants(
 token_hash text primary key check(token_hash~'^[a-f0-9]{64}$'),
 session_hash text not null references public.paymoney_trade_sessions(token_hash),
 audience text not null default 'cryptowallet-v1' check(audience='cryptowallet-v1'),
 expires_at timestamptz not null,revoked_at timestamptz,created_at timestamptz not null default now()
);
create table public.paymoney_binding_challenges(
 id uuid primary key,wallet_id text not null,challenge jsonb not null,
 expires_at timestamptz not null,consumed_at timestamptz
);
create table public.paymoney_treasury_operators(wallet_id text primary key,verified_at timestamptz not null default now(),proof_hash text not null check(proof_hash~'^[a-f0-9]{64}$'));
alter table public.paymoney_treasury_operators enable row level security;
revoke all on public.paymoney_treasury_operators from public,anon,authenticated;
grant select on public.paymoney_treasury_operators to service_role;
alter table public.paymoney_connection_codes enable row level security;
alter table public.paymoney_connection_grants enable row level security;
alter table public.paymoney_binding_challenges enable row level security;
revoke all on public.paymoney_connection_codes,public.paymoney_connection_grants,public.paymoney_binding_challenges from public,anon,authenticated;
grant select,insert,update on public.paymoney_binding_challenges to service_role;
create function public.paymoney_issue_connection_code(p_session_hash text,p_code_hash text,p_challenge text)returns void
language plpgsql security definer set search_path=pg_catalog,public as $$
declare s paymoney_trade_sessions;
begin
 select * into s from paymoney_trade_sessions where token_hash=p_session_hash and revoked_at is null and expires_at>clock_timestamp();
 if not found or p_code_hash is null or p_code_hash!~'^[a-f0-9]{64}$' or p_challenge is null or p_challenge!~'^[A-Za-z0-9_-]{43}$' then raise exception 'VALID_SESSION_AND_PKCE_REQUIRED';end if;
 if(select count(*)from paymoney_connection_codes where session_hash=s.token_hash and created_at>now()-interval '1 minute')>=20 then raise exception 'CONNECTION_RATE_LIMITED';end if;
 insert into paymoney_connection_codes(code_hash,session_hash,challenge,expires_at)values(p_code_hash,s.token_hash,p_challenge,least(s.expires_at,clock_timestamp()+interval '60 seconds'));
end $$;
create function public.paymoney_exchange_connection_code(p_code_hash text,p_challenge text,p_token_hash text)returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare c paymoney_connection_codes;s paymoney_trade_sessions;
begin
 select * into c from paymoney_connection_codes where code_hash=p_code_hash for update;
 if not found or c.consumed_at is not null or c.expires_at<=clock_timestamp() or c.challenge is distinct from p_challenge or p_token_hash is null or p_token_hash!~'^[a-f0-9]{64}$' then raise exception 'INVALID_AUTHORIZATION_CODE';end if;
 select * into s from paymoney_trade_sessions where token_hash=c.session_hash and revoked_at is null and expires_at>clock_timestamp();
 if not found then raise exception 'SESSION_EXPIRED';end if;
 update paymoney_connection_codes set consumed_at=now()where code_hash=c.code_hash;
 insert into paymoney_connection_grants(token_hash,session_hash,expires_at)values(p_token_hash,s.token_hash,s.expires_at);
 return jsonb_build_object('walletId',s.wallet_id,'expiresAt',s.expires_at,'realm','PAYMONEY');
end $$;
create function public.paymoney_resolve_connection(p_token_hash text)returns jsonb
language sql security definer set search_path=pg_catalog,public as $$
 select jsonb_build_object('walletId',s.wallet_id,'expiresAt',least(s.expires_at,g.expires_at),'realm','PAYMONEY')
 from paymoney_connection_grants g join paymoney_trade_sessions s on s.token_hash=g.session_hash
 where g.token_hash=p_token_hash and g.audience='cryptowallet-v1' and g.revoked_at is null and s.revoked_at is null and least(s.expires_at,g.expires_at)>clock_timestamp();
$$;
create function public.paymoney_revoke_connection(p_token_hash text)returns void
language sql security definer set search_path=pg_catalog,public as $$
 update paymoney_connection_grants set revoked_at=now()where token_hash=p_token_hash;
$$;
create function public.paymoney_complete_binding(p_wallet text,p_id uuid,p_address text,p_proof_hash text)returns void
language plpgsql security definer set search_path=pg_catalog,public as $$
declare c paymoney_binding_challenges;
begin
 select * into c from paymoney_binding_challenges where id=p_id and wallet_id=p_wallet for update;
 if not found or c.consumed_at is not null or c.expires_at<=clock_timestamp() or c.challenge->>'address' is distinct from p_address or p_proof_hash is null or p_proof_hash!~'^[a-f0-9]{64}$' then raise exception 'OWNED_UNEXPIRED_BINDING_REQUIRED';end if;
 perform paymoney_runtime_bind(p_wallet,p_address,p_id::text);
 update paymoney_binding_challenges set consumed_at=now()where id=p_id;
end $$;
create function public.paymoney_activate_treasury_owner(p_wallet text,p_id uuid,p_proof_hash text)returns void
language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if not exists(select 1 from paymoney_treasury_challenges where id=p_id and challenge->>'walletId'=p_wallet)then raise exception 'OWN_TREASURY_CHALLENGE_REQUIRED';end if;
 perform paymoney_runtime_activate(p_id,p_proof_hash);
 insert into paymoney_treasury_operators(wallet_id,proof_hash)values(p_wallet,p_proof_hash)on conflict(wallet_id)do update set proof_hash=excluded.proof_hash,verified_at=now();
end $$;
revoke all on function public.paymoney_issue_connection_code(text,text,text),public.paymoney_exchange_connection_code(text,text,text),public.paymoney_resolve_connection(text),public.paymoney_revoke_connection(text),public.paymoney_complete_binding(text,uuid,text,text)from public,anon,authenticated;
grant execute on function public.paymoney_issue_connection_code(text,text,text),public.paymoney_exchange_connection_code(text,text,text),public.paymoney_resolve_connection(text),public.paymoney_revoke_connection(text),public.paymoney_complete_binding(text,uuid,text,text)to service_role;
revoke all on function public.paymoney_activate_treasury_owner(text,uuid,text)from public,anon,authenticated;
grant execute on function public.paymoney_activate_treasury_owner(text,uuid,text)to service_role;

commit;
