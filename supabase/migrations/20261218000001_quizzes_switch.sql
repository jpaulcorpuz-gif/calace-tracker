-- Quizzes switch (2026-12-18): the Quizzes part of the Student Portal stays "Coming soon" until an admin turns it on
-- in Staff & permissions > New features. Off by default. "Admins only" opens it just for students whose email belongs to an admin.

create or replace function public.set_feature(p_key text, p_state text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare old text := private.feature_state(p_key); v jsonb;
begin
  if not private.is_admin() then raise exception 'Only an admin can turn features on or off.'; end if;
  if p_key is null or p_key not in ('time_clock', 'shifts', 'availability', 'requirements', 'roles', 'messages', 'quizzes') then raise exception 'Unknown feature.'; end if;
  if p_state is null or p_state not in ('off', 'admins', 'on') then raise exception 'Choose Off, Admins only or On.'; end if;
  if p_key = 'roles' and p_state = 'admins' then raise exception 'Instructor and reviewer access is either Off or On.'; end if;
  if p_key = 'shifts' and p_state <> 'off' and private.feature_state('time_clock') = 'off' then raise exception 'Turn on the Time Clock first. Shifts are part of that page.'; end if;
  if p_key = 'availability' and p_state <> 'off' and private.shift_state() = 'off' then raise exception 'Turn on Shifts first. Availability works together with it.'; end if;
  insert into public.settings (key, value) values ('features', jsonb_build_object(p_key, p_state))
    on conflict (key) do update set value = public.settings.value || excluded.value, updated_at = now() returning value into v;
  if old <> p_state then
    insert into public.activity_log (user_email, action, field, old_value, new_value) values (private.actor(), 'Feature switch changed', p_key, old, p_state);
  end if;
  return v;
end $$;

-- Is it on for one student? (the student function asks)
create or replace function public.student_quizzes_on(p_student uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select case private.feature_state('quizzes') when 'on' then true
    when 'admins' then exists (select 1 from public.students s join public.staff t on t.email = lower(btrim(s.email)) where s.id = p_student and t.active and t.role = 'admin')
    else false end $$;

revoke all on function public.set_feature(text, text) from public, anon; grant execute on function public.set_feature(text, text) to authenticated;
revoke all on function public.student_quizzes_on(uuid) from public, anon, authenticated; grant execute on function public.student_quizzes_on(uuid) to service_role;
