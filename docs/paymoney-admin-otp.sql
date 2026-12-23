-- Dedicated Pay Money admin email OTP, restricted to the server role.
create table if not exists public.paymoney_admin_otp_challenges (
  id uuid primary key, otp_hash text not null, ip_hash text not null,
  created_at timestamptz not null default now(), expires_at timestamptz not null,
  attempts integer not null default 0, used_at timestamptz
);
create table if not exists public.paymoney_admin_email_sessions (
  token_hash text primary key, created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
alter table public.paymoney_admin_otp_challenges enable row level security;
alter table public.paymoney_admin_email_sessions enable row level security;
revoke all on public.paymoney_admin_otp_challenges, public.paymoney_admin_email_sessions from public, anon, authenticated;
grant all on public.paymoney_admin_otp_challenges, public.paymoney_admin_email_sessions to service_role;

create or replace function public.paymoney_admin_issue_otp(p_id uuid,p_otp_hash text,p_ip_hash text)
returns boolean language plpgsql security invoker set search_path=pg_catalog,public as $$
begin
  if p_id is null or p_otp_hash !~ '^[a-f0-9]{64}$' or p_ip_hash !~ '^[a-f0-9]{64}$' then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('paymoney-admin-otp-issue',0));
  if (select count(*) from public.paymoney_admin_otp_challenges where created_at > now()-interval '15 minutes') >= 5
     or (select count(*) from public.paymoney_admin_otp_challenges where ip_hash=p_ip_hash and created_at > now()-interval '1 hour') >= 8
     or exists(select 1 from public.paymoney_admin_otp_challenges where created_at > now()-interval '60 seconds') then return false; end if;
  update public.paymoney_admin_otp_challenges set used_at=now() where used_at is null;
  insert into public.paymoney_admin_otp_challenges(id,otp_hash,ip_hash,expires_at) values(p_id,p_otp_hash,p_ip_hash,now()+interval '10 minutes');
  return true;
end $$;

create or replace function public.paymoney_admin_verify_otp(p_id uuid,p_otp_hash text,p_token_hash text)
returns boolean language plpgsql security invoker set search_path=pg_catalog,public as $$
declare challenge public.paymoney_admin_otp_challenges;
begin
  if p_id is null or p_otp_hash !~ '^[a-f0-9]{64}$' or p_token_hash !~ '^[a-f0-9]{64}$' then return false; end if;
  select * into challenge from public.paymoney_admin_otp_challenges where id=p_id for update;
  if not found or challenge.used_at is not null or challenge.expires_at <= now() or challenge.attempts >= 5 then return false; end if;
  update public.paymoney_admin_otp_challenges set attempts=attempts+1 where id=p_id;
  if challenge.otp_hash <> p_otp_hash then return false; end if;
  update public.paymoney_admin_otp_challenges set used_at=now() where id=p_id;
  insert into public.paymoney_admin_email_sessions(token_hash,expires_at) values(p_token_hash,now()+interval '30 minutes');
  return true;
end $$;
revoke all on function public.paymoney_admin_issue_otp(uuid,text,text) from public,anon,authenticated;
revoke all on function public.paymoney_admin_verify_otp(uuid,text,text) from public,anon,authenticated;
grant execute on function public.paymoney_admin_issue_otp(uuid,text,text) to service_role;
grant execute on function public.paymoney_admin_verify_otp(uuid,text,text) to service_role;
