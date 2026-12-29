-- DRAFT, not applied to the live database yet.
-- Class Management for instructors: the classrooms an admin added them to (Class Members), and nothing else.
-- They read through instructor_lms() and instructor_room(), which leave out phones, emails, notes, drafts and quiz answers, and write
-- only their own Class Feed posts and replies. Attendance, scores and members are read-only. Everything stays closed while
-- "Instructors" is off under New features.

-- 1. Instructors have no general training access any more. Every training table and function checks this.
create or replace function private.perm(area text) returns integer language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case when s.role = 'admin' then 2
                when s.role = 'instructor' then case area when 'schedule' then 1 else 0 end
                else coalesce((s.permissions ->> area)::int, 0) end
    from public.staff s where s.active and s.email = private.current_email()
  ), 0)
$$;
create or replace function private.can_edit_scores(p_student uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_admin() or (not private.is_instructor() and private.flag('edit_scores') and private.perm('training') = 2) $$;
-- The Zoom and LMS server functions ask these two about instructors: starting meetings and sending reminders are for the office.
create or replace function public.class_access_ok(p_email text, p_cohort bigint, p_track text) returns boolean language sql stable security definer set search_path = '' as $$ select false $$;
create or replace function public.class_students_ok(p_email text, p_ids uuid[]) returns boolean language sql stable security definer set search_path = '' as $$ select false $$;
-- Older open pages still call this: it no longer returns students (it went by start date, and gave their email).
create or replace function public.class_roster() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_instructor() then raise exception 'This list is for instructors.'; end if;
  return jsonb_build_object('students', '[]'::jsonb, 'classes', '[]'::jsonb);
end $$;
-- Chat shows names; nobody needs to read the emails behind them.
revoke select on public.chat_people from anon, authenticated;
grant select (id, kind, name, updated_at) on public.chat_people to authenticated;

-- 2. Which classrooms are mine: by classroom, not by start date.
create or replace function private.my_room(p_room bigint) returns boolean language sql stable security definer set search_path = '' as $$
  select private.roles_on() and private.is_instructor() and exists (select 1 from public.lms_members m join public.lms_classrooms r on r.id = m.classroom_id
    where r.id = p_room and r.status in ('active', 'archived') and m.kind = 'instructor' and m.removed_at is null and lower(m.email) = private.current_email()) $$;

create or replace function public.instructor_lms() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_instructor() or not private.roles_on() then raise exception 'Class Management isn''t open yet.'; end if;
  return jsonb_build_object(
    'programs', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'program', p.program, 'color', p.color, 'sort', p.sort, 'status', 'active') order by p.sort, p.id), '[]'::jsonb)
      from public.lms_programs p where exists (select 1 from public.lms_classrooms r where r.program_id = p.id and private.my_room(r.id))),
    'rooms', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'program_id', r.program_id, 'cohort_id', r.cohort_id, 'track', r.track, 'site_id', r.site_id, 'name', r.name, 'start_date', r.start_date, 'end_date', r.end_date,
      'color', r.color, 'sort', r.sort, 'status', r.status) order by r.sort, r.id), '[]'::jsonb) from public.lms_classrooms r where private.my_room(r.id)));
end $$;

-- 3. One classroom, all tabs. The body is the reviewers' page (20261227000007), moved so both can use it; 'mine' marks a person's own posts.
do $m$
declare d text := pg_get_functiondef('public.reviewer_room(bigint)'::regprocedure); n text;
begin
  if to_regprocedure('private.room_view(bigint)') is null then
    n := replace(d, 'FUNCTION public.reviewer_room(', 'FUNCTION private.room_view(');
    n := replace(n, 'if not private.is_reviewer() or not private.reviewer_owner_ok(null, p_id) then raise exception ''This classroom isn''''t open to you.''; end if;', '');
    n := replace(n, 'jsonb_build_object(''id'', f.id, ''post_id''', 'jsonb_build_object(''id'', f.id, ''mine'', f.author_kind = ''staff'' and lower(f.author_email) = private.current_email(), ''post_id''');
    if n not like '%private.room_view(%' or n like '%is_reviewer%' or n not like '%''mine''%' then raise exception 'reviewer_room has changed: update this migration'; end if;
    execute n;
  end if;
end $m$;
create or replace function public.reviewer_room(p_id bigint) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_reviewer() or not private.reviewer_owner_ok(null, p_id) then raise exception 'This classroom isn''t open to you.'; end if;
  return private.room_view(p_id);
end $$;
create or replace function public.instructor_room(p_id bigint) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.my_room(p_id) then raise exception 'This classroom isn''t assigned to you.'; end if;
  return jsonb_set(private.room_view(p_id), '{clin,sheets}', '[]'::jsonb);   -- scanned sign-in sheets stay with the office
end $$;

-- 4. The Class Feed: post, reply, and change or delete only what they wrote. Active classrooms only.
create or replace function private.feed_path_mine(p_name text) returns boolean language sql stable security definer set search_path = '' as $$
  select p_name ~ '^lms/feed/c[0-9]{1,12}/[^/]+$' and exists (select 1 from public.lms_classrooms r
    where r.id = substring(p_name from '^lms/feed/c([0-9]{1,12})/')::bigint and r.status = 'active' and private.my_room(r.id)) $$;
create or replace function private.feed_file_used(p_name text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.lms_feed f where f.files @> jsonb_build_array(jsonb_build_object('path', p_name))) $$;
-- What they attach must be their own upload to this classroom (or already on the post). Otherwise naming someone else's file would open it.
create or replace function private.feed_parts(p jsonb, p_room bigint, p_old jsonb) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare l jsonb := coalesce(p -> 'links', '[]'::jsonb); f jsonb := coalesce(p -> 'files', '[]'::jsonb); x jsonb; out jsonb := '[]'::jsonb; o jsonb;
begin
  if jsonb_typeof(l) <> 'array' or jsonb_typeof(f) <> 'array' or jsonb_array_length(l) > 10 or jsonb_array_length(f) > 10 then raise exception 'Up to 10 links and 10 files.'; end if;
  if exists (select 1 from jsonb_array_elements(l) y where jsonb_typeof(y) <> 'string' or (y #>> '{}') !~* '^https?://\S+$' or length(y #>> '{}') > 2000) then raise exception 'Links start with https://'; end if;
  for x in select * from jsonb_array_elements(f) loop
    select y into o from jsonb_array_elements(coalesce(p_old, '[]'::jsonb)) y where y ->> 'path' = x ->> 'path' limit 1;
    if o is null then
      if coalesce(x ->> 'path', '') not like 'lms/feed/c' || p_room || '/%' or not private.feed_path_mine(x ->> 'path')
         or not exists (select 1 from storage.objects s where s.bucket_id = 'materials' and s.name = x ->> 'path' and s.owner_id = (select auth.uid())::text) then raise exception 'That file didn''t upload. Try adding it again.'; end if;
      o := jsonb_build_object('path', x ->> 'path', 'name', left(coalesce(x ->> 'name', 'File'), 200), 'size', case when jsonb_typeof(x -> 'size') = 'number' then x -> 'size' else '0'::jsonb end, 'type', left(coalesce(x ->> 'type', ''), 100));
    end if;
    out := out || jsonb_build_array(o);
  end loop;
  return jsonb_build_object('links', l, 'files', out);
end $$;
create or replace function public.instructor_feed_add(p_room bigint, p jsonb) returns bigint language plpgsql security definer set search_path = '' as $$
declare a jsonb; new_id bigint; pid bigint := (p ->> 'post_id')::bigint;
begin
  if not private.my_room(p_room) then raise exception 'This classroom isn''t assigned to you.'; end if;
  if not exists (select 1 from public.lms_classrooms where id = p_room and status = 'active') then raise exception 'This classroom is archived, so it can''t take new posts.'; end if;
  if pid is not null and not exists (select 1 from public.lms_feed where id = pid and classroom_id = p_room) then raise exception 'That post no longer exists.'; end if;
  a := private.feed_parts(p, p_room, null);
  if trim(coalesce(p ->> 'body', '')) = '' and a = '{"links": [], "files": []}'::jsonb and p ->> 'media' is null then raise exception 'Write a message or attach something.'; end if;
  insert into public.lms_feed (classroom_id, post_id, reply_to, kind, body, links, files, media)
    values (p_room, pid, case when pid is not null then (p ->> 'reply_to')::bigint end, case when pid is null then 'post' else 'comment' end, trim(coalesce(p ->> 'body', '')), a -> 'links', a -> 'files', p ->> 'media') returning id into new_id;
  return new_id;
end $$;
create or replace function private.my_feed_row(p_id bigint) returns public.lms_feed language plpgsql security definer set search_path = '' as $$
declare f public.lms_feed;
begin
  select * into f from public.lms_feed where id = p_id for update;
  if f.id is null or not private.my_room(f.classroom_id) or f.removed_at is not null then raise exception 'That post no longer exists.'; end if;
  if f.author_kind <> 'staff' or lower(f.author_email) <> private.current_email() then raise exception 'You can only change what you wrote.'; end if;
  if not exists (select 1 from public.lms_classrooms where id = f.classroom_id and status = 'active') then raise exception 'This classroom is archived, so its feed can''t change.'; end if;
  return f;
end $$;
create or replace function public.instructor_feed_edit(p_id bigint, p jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare f public.lms_feed := private.my_feed_row(p_id); a jsonb;
begin
  a := private.feed_parts(jsonb_build_object('links', coalesce(p -> 'links', f.links), 'files', coalesce(p -> 'files', f.files)), f.classroom_id, f.files);
  if trim(coalesce(p ->> 'body', f.body)) = '' and a = '{"links": [], "files": []}'::jsonb and f.media is null then raise exception 'Write a message or attach something.'; end if;
  update public.lms_feed set body = trim(coalesce(p ->> 'body', f.body)), links = a -> 'links', files = a -> 'files' where id = f.id;
end $$;
create or replace function public.instructor_feed_remove(p_id bigint) returns void language plpgsql security definer set search_path = '' as $$
declare f public.lms_feed := private.my_feed_row(p_id);
begin update public.lms_feed set removed_at = now() where id = f.id; end $$;

-- 5. Files: published materials and feed attachments of their classrooms, and their own uploads to the feed.
create or replace function private.instructor_file(p_path text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.lms_resources x where x.file_path = p_path and x.classroom_id is not null and (x.status = 'published' or (x.status = 'scheduled' and x.publish_at <= now())) and private.my_room(x.classroom_id))
    or exists (select 1 from public.lms_feed f where f.removed_at is null and f.files @> jsonb_build_array(jsonb_build_object('path', p_path)) and private.my_room(f.classroom_id)) $$;
create or replace function private.file_ok(p_path text) returns boolean language sql stable security definer set search_path = '' as $$
  select (private.is_reviewer() and private.reviewer_file(p_path)) or (private.is_instructor() and private.instructor_file(p_path)) $$;

alter policy "instructor files" on storage.objects using ((not (select private.is_instructor())) or bucket_id = 'chat-files'
  or (bucket_id = 'materials' and (private.file_ok(name) or (owner_id = (select auth.uid())::text and private.feed_path_mine(name) and not private.feed_file_used(name)))));
alter policy "instructors add no files" on storage.objects with check ((not (select private.is_instructor())) or bucket_id = 'chat-files' or (bucket_id = 'materials' and private.feed_path_mine(name)));
alter policy "instructors delete no files" on storage.objects using ((not (select private.is_instructor())) or bucket_id = 'chat-files'
  or (bucket_id = 'materials' and owner_id = (select auth.uid())::text and private.feed_path_mine(name) and not private.feed_file_used(name)));
drop policy if exists "instructors open class files" on storage.objects;
create policy "instructors open class files" on storage.objects for select to authenticated using (bucket_id = 'materials' and (select private.is_instructor())
  and (private.file_ok(name) or (owner_id = (select auth.uid())::text and private.feed_path_mine(name) and not private.feed_file_used(name))));
drop policy if exists "instructors add feed files" on storage.objects;
create policy "instructors add feed files" on storage.objects for insert to authenticated with check (bucket_id = 'materials' and private.feed_path_mine(name));
drop policy if exists "instructors take back feed files" on storage.objects;
create policy "instructors take back feed files" on storage.objects for delete to authenticated using (bucket_id = 'materials' and owner_id = (select auth.uid())::text and private.feed_path_mine(name) and not private.feed_file_used(name));

do $$ declare f text; begin
  foreach f in array array['private.my_room(bigint)', 'private.feed_path_mine(text)', 'private.feed_file_used(text)', 'private.file_ok(text)', 'public.instructor_lms()', 'public.instructor_room(bigint)', 'public.reviewer_room(bigint)',
    'public.instructor_feed_add(bigint,jsonb)', 'public.instructor_feed_edit(bigint,jsonb)', 'public.instructor_feed_remove(bigint)', 'public.class_roster()'] loop
    execute format('revoke all on function %s from public, anon; grant execute on function %s to authenticated, service_role', f, f); end loop;
  -- used only inside the functions above; they have no check of their own
  foreach f in array array['private.room_view(bigint)', 'private.feed_parts(jsonb,bigint,jsonb)', 'private.my_feed_row(bigint)', 'private.instructor_file(text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f); end loop;
end $$;
notify pgrst, 'reload schema';
