-- Staff master password for the student dashboard.
-- Staff sign in to any student's dashboard with the student's email + this password (to help a student or check what they see).
-- Stored hashed. Admins set it from the tracker (Staff & permissions); only the student Edge Function can check it.
-- Every master sign-in is written to the activity log. Wrong guesses lock that email for 30 minutes after 3 tries,
-- and all master sign-ins for 30 minutes after 10 wrong tries in total.

create or replace function public.set_student_master_password(p_password text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_admin() then raise exception 'Only admins can set the master password.'; end if;
  if p_password is null or length(p_password) < 10 or length(p_password) > 100 then raise exception 'Use a master password of 10 to 100 characters.'; end if;
  insert into private.app_secrets (name, value) values ('student_master', extensions.crypt(p_password, extensions.gen_salt('bf', 10)))
  on conflict (name) do update set value = excluded.value;
  insert into public.activity_log (user_email, action, details) values (private.actor(), 'Student dashboard master password changed', 'Staff need the new password to open student dashboards');
end $$;

create or replace function public.clear_student_master_password() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_admin() then raise exception 'Only admins can turn off the master password.'; end if;
  update private.app_secrets set value = '!' where name = 'student_master';   -- '!' never matches a bcrypt hash
  insert into public.activity_log (user_email, action, details) values (private.actor(), 'Student dashboard master password turned off', null);
end $$;

create or replace function public.student_master_is_set() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.app_secrets where name = 'student_master' and value like '$2%')
$$;

create or replace function public.student_master_ok(p_password text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select value like '$2%' and value = extensions.crypt(coalesce(p_password, ''), value) from private.app_secrets where name = 'student_master'), false)
$$;

-- Wrong-password counters (per email, plus one shared "*" counter).
create table if not exists public.student_master_guard (key text primary key, failures integer not null default 0, locked_until timestamptz, last_at timestamptz);
alter table public.student_master_guard enable row level security;   -- no policies: only the Edge Function uses it

revoke all on function public.set_student_master_password(text) from public, anon;
grant execute on function public.set_student_master_password(text) to authenticated;
revoke all on function public.clear_student_master_password() from public, anon;
grant execute on function public.clear_student_master_password() to authenticated;
revoke all on function public.student_master_is_set() from public, anon;
grant execute on function public.student_master_is_set() to authenticated;
revoke all on function public.student_master_ok(text) from public, anon, authenticated;   -- service role only
