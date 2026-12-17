-- Look and messages (Dec 14 handoff, part 9). Ships OFF: settings.features.messages (Off / Admins only / On).
--  * Photos and files in Chat: a private bucket, "chat-files". Only people who can open the conversation can open its files,
--    an unsent or removed message's files close with it, and staff can open the files of a reported message until it's handled.
--  * Search in Chat also finds people by role (admin, office, instructor, staff, student).
--  * student_look() tells the student function whether to send the new menu and bell. While it's off nothing here can be used.
-- Safe to run more than once.

create or replace function public.set_feature(p_key text, p_state text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare old text := private.feature_state(p_key); v jsonb;
begin
  if not private.is_admin() then raise exception 'Only an admin can turn features on or off.'; end if;
  if p_key is null or p_key not in ('time_clock', 'shifts', 'availability', 'requirements', 'roles', 'messages') then raise exception 'Unknown feature.'; end if;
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

-- Is it on for the person asking? And for one student (the student function asks).
create or replace function private.messages_on() returns boolean language sql stable security definer set search_path = '' as $$
  select case private.feature_state('messages') when 'on' then private.current_email() <> '' when 'admins' then private.is_admin() else false end $$;
create or replace function public.student_look(p_student uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select case private.feature_state('messages') when 'on' then true
    when 'admins' then exists (select 1 from public.students s join public.staff t on t.email = lower(btrim(s.email)) where s.id = p_student and t.active and t.role = 'admin')
    else false end $$;

-- ---------------------------------------------------------------- files on messages
alter table public.chat_messages add column if not exists files jsonb;   -- [{ path, name, type, size }]
alter table public.chat_history add column if not exists files jsonb;
alter table public.chat_reports add column if not exists files jsonb;
create index if not exists chat_messages_files on public.chat_messages using gin (files jsonb_path_ops) where files is not null;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('chat-files', 'chat-files', false, 10485760,
  array['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'application/pdf', 'text/plain', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- A file is "<conversation id>/<random id>.<ext>".
create or replace function private.chat_file_add(p_name text) returns boolean language plpgsql stable security definer set search_path = '' as $$
declare conv bigint;
begin
  if not private.messages_on() or p_name !~ '^[0-9]{1,15}/[0-9a-f-]{36}\.(jpg|png|gif|webp|pdf|txt|docx|xlsx|pptx)$' then return false; end if;
  conv := split_part(p_name, '/', 1)::bigint;
  return private.chat_me() is not null and private.chat_access(conv) and (private.is_staff() or not exists (select 1 from public.chat_conversations where id = conv and locked));
end $$;
create or replace function private.chat_file_read(p_name text) returns boolean language sql stable security definer set search_path = '' as $$
  select private.messages_on() and (
    exists (select 1 from public.chat_messages m where m.files @> jsonb_build_array(jsonb_build_object('path', p_name)) and m.deleted_at is null and private.chat_access(m.conversation_id))
    or (private.is_school_staff() and exists (select 1 from public.chat_reports r where r.resolved_at is null and r.files @> jsonb_build_array(jsonb_build_object('path', p_name))))) $$;
create or replace function private.chat_file_used(p_name text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.chat_messages m where m.files @> jsonb_build_array(jsonb_build_object('path', p_name)))
      or exists (select 1 from public.chat_history h where h.files @> jsonb_build_array(jsonb_build_object('path', p_name))) $$;

drop policy if exists "chat files add" on storage.objects;
create policy "chat files add" on storage.objects for insert to authenticated with check (bucket_id = 'chat-files' and private.chat_file_add(name));
drop policy if exists "chat files read" on storage.objects;
create policy "chat files read" on storage.objects for select to authenticated using (bucket_id = 'chat-files'
  and (private.chat_file_read(name) or (owner_id = (select auth.uid())::text and private.messages_on() and not private.chat_file_used(name))));
-- Only an upload that never made it into a message can be taken back.
drop policy if exists "chat files take back" on storage.objects;
create policy "chat files take back" on storage.objects for delete to authenticated using (bucket_id = 'chat-files' and owner_id = (select auth.uid())::text and not private.chat_file_used(name));
-- Instructors (part 8) get no other files than their materials; chat files follow the rules above.
drop policy if exists "instructor files" on storage.objects;
create policy "instructor files" on storage.objects as restrictive for select to authenticated using (not (select private.is_instructor()) or bucket_id = 'chat-files' or (bucket_id = 'materials' and private.file_ok(name)));
drop policy if exists "instructors add no files" on storage.objects;
create policy "instructors add no files" on storage.objects as restrictive for insert to authenticated with check (not (select private.is_instructor()) or bucket_id = 'chat-files');
drop policy if exists "instructors delete no files" on storage.objects;
create policy "instructors delete no files" on storage.objects as restrictive for delete to authenticated using (not (select private.is_instructor()) or bucket_id = 'chat-files');

-- Send a message with photos or files that were just uploaded, or forward one that has them.
create or replace function public.chat_send_files(p_conv bigint, p_body text default '', p_files jsonb default '[]'::jsonb, p_reply bigint default null, p_forward bigint default null)
returns public.chat_messages language plpgsql security definer set search_path = '' as $$
declare me bigint := private.chat_need_me(); c public.chat_conversations; b text := trim(coalesce(p_body, '')); r public.chat_messages; src public.chat_messages; f jsonb; o record; out jsonb := '[]'::jsonb; nm text; ext text; n int; pics int;
begin
  if not private.messages_on() then raise exception 'Photos and files in Chat aren''t available yet.'; end if;
  if not private.chat_access(p_conv) then raise exception 'You can''t post in this conversation.'; end if;
  select * into c from public.chat_conversations where id = p_conv;
  if c.locked and not private.is_staff() then raise exception 'Only staff can post in this group right now.'; end if;
  if char_length(b) > 4000 then raise exception 'That message is too long (4,000 characters at most).'; end if;
  select count(*) into n from public.chat_messages where sender_id = me and created_at > now() - interval '1 minute';
  if n >= 20 then raise exception 'You''re sending messages very fast. Wait a moment and try again.'; end if;
  if p_forward is not null then
    select * into src from public.chat_messages where id = p_forward;
    if src.id is null or src.deleted_at is not null or src.files is null or not private.chat_access(src.conversation_id) then raise exception 'That message isn''t there any more.'; end if;
    out := src.files; b := src.body; p_reply := null;
  else
    if p_files is null or jsonb_typeof(p_files) <> 'array' or jsonb_array_length(p_files) = 0 then raise exception 'Choose a photo or file first.'; end if;
    if jsonb_array_length(p_files) > 5 then raise exception 'Send up to 5 files at a time.'; end if;
    for f in select * from jsonb_array_elements(p_files) loop
      select x.name, x.metadata into o from storage.objects x where x.bucket_id = 'chat-files' and x.name = f ->> 'path' and x.owner_id = (select auth.uid())::text and split_part(x.name, '/', 1) = p_conv::text;
      if o.name is null or private.chat_file_used(o.name) or out @> jsonb_build_array(jsonb_build_object('path', o.name)) then raise exception 'That file didn''t upload. Try again.'; end if;
      ext := substring(o.name from '\.([a-z]+)$');
      nm := left(trim(regexp_replace(coalesce(f ->> 'name', ''), '[[:cntrl:]/\\<>"]', '', 'g')), 120);
      if nm = '' then nm := 'File'; end if;
      if lower(nm) not like '%.' || ext then nm := nm || '.' || ext; end if;
      out := out || jsonb_build_array(jsonb_build_object('path', o.name, 'name', nm, 'type', coalesce(o.metadata ->> 'mimetype', ''), 'size', coalesce((o.metadata ->> 'size')::bigint, 0)));
    end loop;
  end if;
  if p_reply is not null and not exists (select 1 from public.chat_messages where id = p_reply and conversation_id = p_conv) then p_reply := null; end if;
  select count(*) into pics from jsonb_array_elements(out) e where e ->> 'type' like 'image/%';
  perform private.chat_join(p_conv, me);
  insert into public.chat_messages (conversation_id, sender_id, body, reply_to, forwarded, files) values (p_conv, me, b, p_reply, p_forward is not null, out) returning * into r;
  update public.chat_conversations set last_at = r.created_at, last_sender = me, last_text = case when b <> '' then left(b, 140)
    when pics = jsonb_array_length(out) then case when pics = 1 then 'Photo' else pics || ' photos' end when jsonb_array_length(out) = 1 then out -> 0 ->> 'name' else jsonb_array_length(out) || ' files' end where id = p_conv;
  update public.chat_members set last_read = r.id where conversation_id = p_conv and person_id = me;
  if c.kind = 'dm' then perform private.chat_join(p_conv, case when c.person_a = me then c.person_b else c.person_a end); end if;
  return r;
end $$;

-- Unsending or removing a message closes its files too; the list is kept with the earlier text (admins only).
create or replace function private.chat_files_gone() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.deleted_at is null and new.deleted_at is not null and old.files is not null then
    update public.chat_history set files = old.files where id = (select max(id) from public.chat_history where message_id = old.id);
    new.files := null;
  end if;
  return new;
end $$;
drop trigger if exists chat_files_gone on public.chat_messages;
create trigger chat_files_gone before update of deleted_at on public.chat_messages for each row execute function private.chat_files_gone();
create or replace function private.chat_report_files() returns trigger language plpgsql security definer set search_path = '' as $$
begin new.files := (select files from public.chat_messages where id = new.message_id); return new; end $$;
drop trigger if exists chat_report_files on public.chat_reports;
create trigger chat_report_files before insert on public.chat_reports for each row execute function private.chat_report_files();

-- Chat tells the page whether files can be sent. (The function is otherwise the same; it must find its text, or nothing is applied.)
do $$ declare d text := pg_get_functiondef('public.chat_hello()'::regprocedure); n text; begin
  if position('''files''' in d) = 0 then
    n := replace(d, '''name'', nm)', '''name'', nm, ''files'', private.messages_on())');
    if n = d then raise exception 'chat_hello has changed; update this migration'; end if; execute n;
  end if;
end $$;

-- ---------------------------------------------------------------- find people by name, or by role
create or replace function public.chat_people_search(p_q text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare w text := trim(regexp_replace(lower(coalesce(p_q, '')), '[%_\\]', '', 'g')); q text := '%' || w || '%'; em text := private.current_email(); out jsonb; lk boolean := private.messages_on(); role_q boolean; mine bigint[];
begin
  perform private.chat_need_me();
  if char_length(w) < 2 then return '[]'::jsonb; end if;
  role_q := lk and char_length(w) >= 3;   -- "adm", "instructor", "student"…
  -- By role, students only find classmates; by name it stays as it was.
  if role_q and not private.is_staff() then select array_agg(cohort_id) into mine from public.students where lower(email) = em and cohort_id is not null and not coalesce(withdrawn, false) and not coalesce(dropped, false); end if;
  select coalesce(jsonb_agg(x order by x ->> 'kind' , x ->> 'name'), '[]'::jsonb) into out from (
    select * from (select jsonb_build_object('key', md5(st.email), 'name', coalesce(nullif(trim(st.full_name), ''), st.email), 'kind', 'staff', 'label',
        case when not lk then 'Staff' when st.role = 'admin' then 'Staff · Admin' when st.role = 'office' then 'Staff · Office' when st.role = 'instructor' then 'Staff · Instructor' else 'Staff' end) as x
      from public.staff st where st.active and st.email <> em and (lower(coalesce(st.full_name, st.email)) like q
        or (role_q and (starts_with('staff', w) or starts_with(st.role || 's', w))))) a
    union all
    select jsonb_build_object('key', md5(lower(s.email)), 'name', trim(s.first_name || ' ' || s.last_name), 'kind', 'student',
      'label', 'Student' || coalesce(' · ' || case when s.program = 'in_person' then 'CNA In-Person' else 'CNA Hybrid' end || ' ' || to_char(c.start_date, 'Mon YYYY'), ''))
    from (select distinct on (lower(s.email)) s.* from public.students s
          where s.email is not null and lower(s.email) <> em and not coalesce(s.withdrawn, false) and not coalesce(s.dropped, false)
            and (lower(s.first_name || ' ' || s.last_name) like q or (role_q and starts_with('students', w) and (private.is_staff() or s.cohort_id = any (mine))))
            and (not private.is_instructor() or private.my_student(s.id)) and lower(s.email) not in (select email from public.staff)
            and exists (select 1 from public.payments p where p.student_id = s.id and p.status = 'confirmed' and p.amount > 0)
          order by lower(s.email), s.created_at desc) s
    left join public.cohorts c on c.id = s.cohort_id
    where c.id is null or coalesce(greatest(c.weekday_end, c.weekend_end), c.start_date + 60) >= current_date - 180
    limit 40) t;
  return out;
end $$;

do $$ declare f text; begin
  foreach f in array array['private.messages_on()', 'private.chat_file_add(text)', 'private.chat_file_read(text)', 'private.chat_file_used(text)'] loop
    execute format('revoke all on function %s from public, anon; grant execute on function %s to authenticated, service_role', f, f); end loop;
  foreach f in array array['public.chat_send_files(bigint,text,jsonb,bigint,bigint)', 'public.chat_people_search(text)', 'public.set_feature(text,text)'] loop
    execute format('revoke all on function %s from public, anon; grant execute on function %s to authenticated', f, f); end loop;
  revoke all on function public.student_look(uuid) from public, anon, authenticated; grant execute on function public.student_look(uuid) to service_role;
  revoke all on function private.chat_files_gone(), private.chat_report_files() from public, anon, authenticated;
end $$;
