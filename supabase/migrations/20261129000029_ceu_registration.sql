-- CEU registration on our own site (jpaulcorpuz-gif.github.io/ceu) and QR check-in (…/ceu/checkin).
-- New sign-ups go into the same ceu_registrations table the tracker's CEU page already shows, in the same shape as
-- the rows imported from Project1, so old and new sign-ups sit side by side and old QR codes still check in.
-- Class dates and topics come from Class Configuration → CEU (program_classes, program = 'ceu').

-- ---------------------------------------------------------------- classes
alter table public.program_classes add column if not exists units integer;   -- CEU units for the topic (empty = 3)

-- ---------------------------------------------------------------- registrations
alter table public.ceu_registrations
  add column if not exists code text generated always as (nullif(btrim(data ->> 'Registration ID'), '')) stored,
  add column if not exists class_day date,
  add column if not exists class_ids bigint[],
  add column if not exists source text not null default 'project1';
create unique index if not exists ceu_registrations_code on public.ceu_registrations (code) where code is not null;
create index if not exists ceu_registrations_day on public.ceu_registrations (class_day);

-- Class date for the imported rows: their topic text starts like "Sat, Oct 10, 2026 · 1:00 PM — …".
create or replace function private.ceu_day(t text) returns date
language plpgsql immutable set search_path = '' as $$
declare m text[];
begin
  m := regexp_match(coalesce(t, ''), '([A-Z][a-z]{2}) (\d{1,2}), (\d{4})');
  if m is null then return null; end if;
  return to_date(m[1] || ' ' || m[2] || ' ' || m[3], 'Mon DD YYYY');
exception when others then return null;
end $$;
alter table public.ceu_registrations disable trigger ceu_log;
update public.ceu_registrations set class_day = private.ceu_day(data ->> 'Topics and Dates you will attend?')
where class_day is null and private.ceu_day(data ->> 'Topics and Dates you will attend?') is not null;
alter table public.ceu_registrations enable trigger ceu_log;

-- ---------------------------------------------------------------- settings
insert into public.settings (key, value) values ('ceu', jsonb_build_object(
  'price_per_unit', 9.5, 'units_per_topic', 3, 'max_units_per_day', 6, 'start_time', '13:00',
  'text_number', '(408) 256-0763', 'location', '1535 Landess Ave. Unit 103, Milpitas, CA 95035', 'open', true))
on conflict (key) do nothing;

-- ---------------------------------------------------------------- instructor PIN (check-in page)
-- Stored hashed. Admins set it from the tracker; only the ceu Edge Function can check it.
create or replace function public.set_ceu_pin(p_pin text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_admin() then raise exception 'Only admins can set the check-in PIN.'; end if;
  if p_pin is null or length(btrim(p_pin)) < 4 or length(p_pin) > 40 then raise exception 'Use a PIN of 4 to 40 characters.'; end if;
  insert into private.app_secrets (name, value) values ('ceu_pin', extensions.crypt(btrim(p_pin), extensions.gen_salt('bf')))
  on conflict (name) do update set value = excluded.value;
  update public.ceu_checkin_sessions set expires_at = now() where expires_at > now();   -- a new PIN signs every instructor out
  insert into public.activity_log (user_email, action, details) values (private.actor(), 'CEU check-in PIN changed', 'Instructors need the new PIN to check students in');
end $$;
create or replace function public.ceu_pin_is_set() returns boolean
language sql stable security definer set search_path = '' as $$ select exists (select 1 from private.app_secrets where name = 'ceu_pin') $$;
create or replace function public.ceu_pin_ok(p_pin text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select value = extensions.crypt(btrim(coalesce(p_pin, '')), value) from private.app_secrets where name = 'ceu_pin'), false)
$$;

-- Signed-in check-in devices (a random token; only its hash is kept) and wrong-PIN counters per connection.
create table if not exists public.ceu_checkin_sessions (
  token_hash text primary key, instructor text not null, created_at timestamptz not null default now(), expires_at timestamptz not null
);
create table if not exists public.ceu_pin_guard (key text primary key, failures integer not null default 0, locked_until timestamptz, last_at timestamptz);
alter table public.ceu_checkin_sessions enable row level security;   -- no policies: only the Edge Function uses these
alter table public.ceu_pin_guard enable row level security;

-- set_ceu_pin references ceu_checkin_sessions, so (re)grant after the tables exist.
revoke all on function public.set_ceu_pin(text) from public, anon;
grant execute on function public.set_ceu_pin(text) to authenticated;
revoke all on function public.ceu_pin_is_set() from public, anon;
grant execute on function public.ceu_pin_is_set() to authenticated;
revoke all on function public.ceu_pin_ok(text) from public, anon, authenticated;
grant execute on function public.ceu_pin_ok(text) to service_role;

-- Applied as "ceu_helpers": the Edge Function can ask whether a PIN is set, and fill class dates after pulling old-form rows.
grant execute on function public.ceu_pin_is_set() to service_role;
create or replace function public.ceu_fill_days() returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  update public.ceu_registrations set class_day = private.ceu_day(data ->> 'Topics and Dates you will attend?')
  where class_day is null and private.ceu_day(data ->> 'Topics and Dates you will attend?') is not null;
  get diagnostics n = row_count; return n;
end $$;
revoke all on function public.ceu_fill_days() from public, anon, authenticated;
grant execute on function public.ceu_fill_days() to service_role;

-- Applied as "ceu_link_classes": also link sign-ups to the Class Configuration classes their topic text names.
create or replace function public.ceu_fill_days() returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  update public.ceu_registrations set class_day = private.ceu_day(data ->> 'Topics and Dates you will attend?')
  where class_day is null and private.ceu_day(data ->> 'Topics and Dates you will attend?') is not null;
  get diagnostics n = row_count;
  update public.ceu_registrations r set class_ids = x.ids
  from (select r2.id, array_agg(p.id order by p.id) ids from public.ceu_registrations r2
        join public.program_classes p on p.program = 'ceu' and p.day = r2.class_day
          and position(lower(p.title) in lower(coalesce(r2.data ->> 'Topics and Dates you will attend?', ''))) > 0
        where r2.class_ids is null and r2.class_day is not null group by r2.id) x
  where r.id = x.id;
  return n;
end $$;
select public.ceu_fill_days();
