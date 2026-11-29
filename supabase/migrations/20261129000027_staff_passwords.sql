-- Staff sign in with email + password through the "staff-auth" Edge Function, which allows 3 wrong passwords per email,
-- then locks that email for 30 minutes. The password stored in Supabase Auth is an HMAC of what the person types, keyed
-- with a secret that never leaves the database, so calling Supabase's sign-in directly can't be used to guess passwords.

create extension if not exists pgcrypto with schema extensions;

-- The HMAC key: random, generated here, never returned to anyone.
insert into private.app_secrets (name, value)
select 'staff_pw', encode(extensions.gen_random_bytes(32), 'hex')
where not exists (select 1 from private.app_secrets where name = 'staff_pw');

create or replace function public.staff_pw_derive(p_email text, p_password text) returns text
language sql stable security definer set search_path = '' as $$
  select encode(extensions.hmac(lower(p_email) || '|' || p_password, (select value from private.app_secrets where name = 'staff_pw'), 'sha256'), 'hex')
$$;
revoke all on function public.staff_pw_derive(text, text) from public, anon, authenticated;
grant execute on function public.staff_pw_derive(text, text) to service_role;

-- Wrong-password counter per email (also for addresses that aren't staff, so the answer never reveals who is).
create table if not exists public.staff_login_guard (
  email text primary key,
  failures integer not null default 0,
  locked_until timestamptz,
  last_failed_at timestamptz
);
alter table public.staff_login_guard enable row level security;   -- no policies: only the Edge Function (service role) uses it

alter table public.staff
  add column if not exists must_change_password boolean not null default false,
  add column if not exists password_set_at timestamptz;

-- Find a sign-in by email (used when an admin sets someone's password). Applied as "auth_user_id_lookup".
create or replace function public.auth_user_id(p_email text) returns uuid
language sql stable security definer set search_path = '' as $$
  select id from auth.users where lower(email) = lower(p_email) limit 1
$$;
revoke all on function public.auth_user_id(text) from public, anon, authenticated;
grant execute on function public.auth_user_id(text) to service_role;

-- Each sign-in attempt reserves its try first (atomic), so attempts sent at the same moment can't get past the limit.
-- Applied as "staff_login_try".
create or replace function public.staff_login_try(p_email text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.staff_login_guard;
begin
  insert into public.staff_login_guard as g (email, failures, last_failed_at) values (p_email, 1, now())
  on conflict (email) do update set
    failures = case when g.locked_until is not null and g.locked_until <= now() then 1 else g.failures + 1 end,
    locked_until = case when g.locked_until is not null and g.locked_until <= now() then null else g.locked_until end,
    last_failed_at = now()
  returning * into r;
  if r.locked_until is not null then return jsonb_build_object('locked_until', r.locked_until, 'tries', r.failures); end if;
  if r.failures > 3 then
    update public.staff_login_guard set locked_until = now() + interval '30 minutes', failures = 0 where email = p_email returning * into r;
    return jsonb_build_object('locked_until', r.locked_until, 'tries', 4);
  end if;
  return jsonb_build_object('tries', r.failures);
end $$;
revoke all on function public.staff_login_try(text) from public, anon, authenticated;
grant execute on function public.staff_login_try(text) to service_role;
