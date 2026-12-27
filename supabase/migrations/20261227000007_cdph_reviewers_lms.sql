-- CDPH reviewers see the Learning Management System, view only, for every class (user's decision, 2026-12-27).
--  * They are still NOT staff and have no access to any table. Everything they see comes from the reviewer_* functions below,
--    which leave out: phone numbers, emails, addresses, payments, drafts, attendance notes, the reasons and names behind score
--    edits, and quiz questions and answers.
--  * They have their own switch (settings.features.reviewers), so opening access for CDPH changes nothing for instructors.
-- Safe to run again.

create or replace function private.reviewers_on() returns boolean language sql stable security definer set search_path = '' as $$
  select private.feature_state('reviewers') = 'on' $$;

create or replace function private.is_reviewer() returns boolean language sql stable security definer set search_path = '' as $$
  select private.reviewers_on() and not private.is_staff() and exists (select 1 from public.reviewers r where r.email = private.current_email() and r.active
    and not r.must_change_password and r.password_set_at is not null
    and (r.expires_on is null or r.expires_on >= (now() at time zone 'America/Los_Angeles')::date)) $$;

create or replace function public.reviewer_me() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare r public.reviewers; em text := private.current_email();
begin
  if private.is_staff() then return null; end if;
  select * into r from public.reviewers where email = em; if r.email is null then return null; end if;
  if not r.active or r.expires_on < (now() at time zone 'America/Los_Angeles')::date then return jsonb_build_object('closed', true); end if;
  return jsonb_build_object('email', r.email, 'name', r.full_name, 'expires_on', r.expires_on, 'must_change', r.must_change_password or r.password_set_at is null, 'on', private.reviewers_on());
end $$;

-- What a reviewer may open: classrooms and Library programs that aren't in the Trash.
create or replace function private.reviewer_owner_ok(p_program bigint, p_classroom bigint) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.lms_classrooms r where r.id = p_classroom and r.status <> 'trash') or exists (select 1 from public.lms_programs p where p.id = p_program and p.status <> 'trash') $$;

-- The files behind it: published Learning Hub files, Class Feed files and signed clinical sheets.
create or replace function private.reviewer_file(p_path text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.lms_resources x where x.file_path = p_path and (x.status = 'published' or (x.status = 'scheduled' and x.publish_at <= now())) and private.reviewer_owner_ok(x.program_id, x.classroom_id))
    or exists (select 1 from public.lms_feed f where f.removed_at is null and f.files @> jsonb_build_array(jsonb_build_object('path', p_path)) and private.reviewer_owner_ok(null, f.classroom_id))
    or exists (select 1 from public.lms_clinical_sheets h join public.lms_clinical_sessions s on s.id = h.session_id join public.lms_clinical_groups g on g.id = s.group_id where h.path = p_path and private.reviewer_owner_ok(null, g.classroom_id)) $$;

create or replace function private.file_ok(p_path text) returns boolean language sql stable security definer set search_path = '' as $$
  select (private.is_reviewer() and private.reviewer_file(p_path))
      or (private.is_instructor() and exists (select 1 from public.materials m where m.file_path = p_path and private.material_ok(private.current_email(), m)))
      or (private.is_instructor() and private.roles_on() and exists (select 1 from public.quiz_questions x join public.quizzes q on q.id = x.quiz_id
            where x.image_path = p_path and q.status = 'published' and not q.archived and q.lms_program_id is null
              and case when q.classroom_id is null then private.my_program(q.program) else exists (select 1 from public.lms_classrooms r where r.id = q.classroom_id and private.my_class(r.cohort_id, r.track)) end)) $$;

-- The published Learning Hub of a Library program or a classroom. Quizzes: title and size only.
create or replace function private.reviewer_hub(p_program bigint, p_classroom bigint) returns jsonb language sql stable security definer set search_path = '' as $$
  with qz as (select q.* from public.quizzes q where q.status = 'published' and not q.archived and case when p_classroom is not null then q.classroom_id = p_classroom else q.lms_program_id = p_program end)
  select jsonb_build_object(
    'topics', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'module', t.module, 'sort', t.sort) order by t.sort, t.id), '[]'::jsonb) from public.lms_topics t
      where case when p_classroom is not null then t.classroom_id = p_classroom else t.program_id = p_program end),
    'res', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'topic_id', x.topic_id, 'kind', x.kind, 'title', x.title, 'description', x.description, 'url', x.url, 'file_path', x.file_path, 'file_name', x.file_name, 'quiz_id', x.quiz_id, 'sort', x.sort, 'status', 'published') order by x.sort, x.id), '[]'::jsonb)
      from public.lms_resources x where case when p_classroom is not null then x.classroom_id = p_classroom else x.program_id = p_program end
        and case when x.kind = 'quiz' then x.quiz_id in (select id from qz) else x.status = 'published' or (x.status = 'scheduled' and x.publish_at <= now()) end),
    'quizzes', (select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'title', q.title, 'module', q.module, 'is_final', q.is_final, 'status', q.status, 'archived', false, 'time_limit_min', q.time_limit_min, 'copied_from', q.copied_from,
        'n', n.n, 'pts', n.pts) order by q.id), '[]'::jsonb) from qz q cross join lateral (select count(*) as n, coalesce(sum(coalesce(z.points, 0)), 0) as pts from public.quiz_questions z where z.quiz_id = q.id) n)) $$;

-- The lists: Library programs, classrooms, site names and the signed E276C records released to reviewers.
create or replace function public.reviewer_lms() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_reviewer() then raise exception 'Your reviewer access isn''t open.'; end if;
  return jsonb_build_object(
    'programs', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'description', p.description, 'program', p.program, 'color', p.color, 'sort', p.sort, 'status', p.status) order by p.sort, p.id), '[]'::jsonb) from public.lms_programs p where p.status <> 'trash'),
    'rooms', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'program_id', r.program_id, 'cohort_id', r.cohort_id, 'track', r.track, 'site_id', r.site_id, 'name', r.name, 'start_date', r.start_date, 'end_date', r.end_date, 'color', r.color, 'sort', r.sort, 'status', r.status) order by r.sort, r.id), '[]'::jsonb) from public.lms_classrooms r where r.status <> 'trash'),
    'sites', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'short_name', s.short_name) order by s.id), '[]'::jsonb) from public.sites s),
    'deadline', (select jsonb_build_object('deadline_days', value -> 'deadline_days', 'deadline_time', value -> 'deadline_time') from public.settings where key = 'lms'),
    'records', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'status', e.status, 'data', e.data, 'signer_name', e.signer_name, 'signed_at', e.signed_at, 'cohort_id', e.cohort_id, 'track', e.track, 'program', c.program, 'start_date', c.start_date) order by c.start_date desc, e.track, e.data ->> 'name'), '[]'::jsonb)
      from public.e276c_records e join public.e276c_releases x on x.record_id = e.id and x.signed_at = e.signed_at join public.cohorts c on c.id = e.cohort_id where e.status = 'final'));
end $$;

create or replace function public.reviewer_program(p_id bigint) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_reviewer() or not private.reviewer_owner_ok(p_id, null) then raise exception 'This program isn''t open to you.'; end if;
  return jsonb_build_object('hub', private.reviewer_hub(p_id, null));
end $$;

-- One classroom, all tabs. The roster follows the same rule as the staff page (lcRoster in app.js): paid and active on this
-- start date, schedule and site, plus anyone added by hand.
create or replace function public.reviewer_room(p_id bigint) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare r public.lms_classrooms; pk text; roster uuid[]; grp bigint[]; ses bigint[]; people uuid[]; qids bigint[];
begin
  if not private.is_reviewer() or not private.reviewer_owner_ok(null, p_id) then raise exception 'This classroom isn''t open to you.'; end if;
  select * into r from public.lms_classrooms where id = p_id;
  select program into pk from public.lms_programs where id = r.program_id;
  roster := array(select s.id from public.students s where not coalesce(s.withdrawn, false) and not coalesce(s.dropped, false) and (
      (s.cohort_id = r.cohort_id and (r.site_id is null or s.site_id = r.site_id) and (coalesce(pk, 'other') = 'other' or s.program = pk)
        and case when r.track = 'in_person' then s.program = 'in_person' else s.program <> 'in_person' and case when s.schedule = 'weekend' then 'weekend' else 'weekday' end = r.track end
        and (select sum(p.amount) from public.payments p where p.student_id = s.id and coalesce(p.status, 'confirmed') = 'confirmed') > 0)
      or exists (select 1 from public.lms_members m where m.classroom_id = r.id and m.kind = 'student' and m.removed_at is null and m.student_id = s.id)));
  grp := array(select id from public.lms_clinical_groups where classroom_id = r.id);
  ses := array(select id from public.lms_clinical_sessions where group_id = any (grp));
  people := array(select unnest(roster) union select student_id from public.lms_clinical_assign where classroom_id = r.id
    union select student_id from public.lms_clinical_sessions where group_id = any (grp) and student_id is not null);
  qids := array(select id from public.quizzes where classroom_id = r.id and status = 'published' and not archived union select copied_from from public.quizzes where classroom_id = r.id and status = 'published' and not archived and copied_from is not null);
  return jsonb_build_object(
    'roster', to_jsonb(roster),
    'students', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'student_code', s.student_code, 'first_name', s.first_name, 'last_name', s.last_name, 'program', s.program, 'schedule', s.schedule, 'cohort_id', s.cohort_id, 'site_id', s.site_id) order by s.last_name, s.first_name), '[]'::jsonb) from public.students s where s.id = any (people)),
    'members', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'classroom_id', m.classroom_id, 'kind', m.kind, 'student_id', m.student_id, 'name', m.name) order by m.added_at), '[]'::jsonb) from public.lms_members m where m.classroom_id = r.id and m.removed_at is null),
    'schedule', (select s.published from public.program_schedules s where s.cohort_id = r.cohort_id and s.track = r.track and s.version > 0),
    'feed', (select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'post_id', f.post_id, 'reply_to', f.reply_to, 'kind', f.kind, 'pinned', f.pinned, 'author_kind', f.author_kind, 'author_name', coalesce(nullif(case when f.author_name like '%@%' then '' else trim(f.author_name) end, ''), 'CAL ACE'),
        'created_at', f.created_at, 'edited_at', f.edited_at, 'removed_at', f.removed_at, 'body', case when f.removed_at is null then f.body else '' end, 'links', case when f.removed_at is null then f.links else '[]'::jsonb end,
        'files', case when f.removed_at is null then f.files else '[]'::jsonb end, 'media', case when f.removed_at is null then f.media end) order by f.created_at, f.id), '[]'::jsonb) from public.lms_feed f where f.classroom_id = r.id),
    'hub', private.reviewer_hub(null, r.id),
    'attempts', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'quiz_id', a.quiz_id, 'student_id', a.student_id, 'attempt_no', a.attempt_no, 'started_at', a.started_at, 'submitted_at', a.submitted_at, 'due_at', a.due_at, 'late', a.late, 'correct', a.correct, 'total', a.total,
        'points_earned', a.points_earned, 'points_total', a.points_total, 'score', a.score, 'adjusted_score', a.adjusted_score, 'pinned', a.pinned, 'status', a.status) order by a.id), '[]'::jsonb) from public.quiz_attempts a where a.student_id = any (roster) and a.quiz_id = any (qids)),
    'deadlines', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'quiz_id', d.quiz_id, 'cohort_id', d.cohort_id, 'track', d.track, 'student_id', d.student_id, 'due_at', d.due_at)), '[]'::jsonb) from public.quiz_deadlines d where d.quiz_id = any (qids) and (d.cohort_id = r.cohort_id or d.student_id = any (roster))),
    'theory', jsonb_build_object(
      'days', (select coalesce(jsonb_agg(d order by d), '[]'::jsonb) from (select a.day as d from public.attendance a where a.cohort_id = r.cohort_id and a.track = r.track and a.student_id = any (roster) and a.kind in ('theory', 'makeup')
        union select k.day from public.class_days k where k.cohort_id = r.cohort_id and k.track = r.track and k.kind = 'theory' and k.day <= (now() at time zone 'America/Los_Angeles')::date) q),
      'marks', (select coalesce(jsonb_agg(jsonb_build_object('student_id', a.student_id, 'day', a.day, 'session', a.session, 'status', a.status, 'hours', a.credited_hours, 'verified', a.verified_at is not null) order by a.day, a.session), '[]'::jsonb)
        from public.attendance a where a.cohort_id = r.cohort_id and a.track = r.track and a.student_id = any (roster) and a.kind in ('theory', 'makeup'))),
    'clin', jsonb_build_object(
      'fac', (select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'address', f.address, 'active', f.active) order by f.name), '[]'::jsonb) from public.lms_facilities f
        where f.id in (select facility_id from public.lms_clinical_groups where id = any (grp) union select facility_id from public.lms_clinical_moves where group_id = any (grp))),
      'groups', (select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'classroom_id', g.classroom_id, 'facility_id', g.facility_id, 'instructor', g.instructor, 'shift_start', g.shift_start, 'shift_end', g.shift_end, 'hours', g.hours, 'sort', g.sort) order by g.sort, g.id), '[]'::jsonb) from public.lms_clinical_groups g where g.id = any (grp)),
      'assign', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'student_id', a.student_id, 'group_id', a.group_id, 'effective', a.effective) order by a.effective), '[]'::jsonb) from public.lms_clinical_assign a where a.classroom_id = r.id),
      'moves', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'group_id', m.group_id, 'facility_id', m.facility_id, 'effective', m.effective) order by m.effective), '[]'::jsonb) from public.lms_clinical_moves m where m.group_id = any (grp)),
      'sess', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'group_id', s.group_id, 'day', s.day, 'shift_start', s.shift_start, 'shift_end', s.shift_end, 'hours', s.hours, 'makeup', s.makeup, 'student_id', s.student_id, 'replaces', s.replaces, 'instructor', s.instructor) order by s.day, s.shift_start), '[]'::jsonb) from public.lms_clinical_sessions s where s.id = any (ses)),
      'att', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'session_id', a.session_id, 'student_id', a.student_id, 'status', a.status, 'credited_hours', a.credited_hours)), '[]'::jsonb) from public.lms_clinical_att a where a.session_id = any (ses)),
      'sheets', (select coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'session_id', h.session_id, 'path', h.path, 'name', h.name, 'size', h.size, 'uploaded_at', h.uploaded_at, 'checked_at', h.checked_at) order by h.uploaded_at), '[]'::jsonb) from public.lms_clinical_sheets h where h.session_id = any (ses))));
end $$;

-- The switch: 'reviewers' is new. It is Off until an admin turns it on.
create or replace function public.set_feature(p_key text, p_state text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare old text := private.feature_state(p_key); v jsonb;
begin
  if not private.is_admin() then raise exception 'Only an admin can turn features on or off.'; end if;
  if p_key is null or p_key not in ('time_clock', 'shifts', 'availability', 'requirements', 'roles', 'reviewers', 'messages', 'quizzes') then raise exception 'Unknown feature.'; end if;
  if p_state is null or p_state not in ('off', 'admins', 'on') then raise exception 'Choose Off, Admins only or On.'; end if;
  if p_key in ('roles', 'reviewers') and p_state = 'admins' then raise exception 'Instructor and reviewer access is either Off or On.'; end if;
  if p_key = 'shifts' and p_state <> 'off' and private.feature_state('time_clock') = 'off' then raise exception 'Turn on the Time Clock first. Shifts are part of that page.'; end if;
  if p_key = 'availability' and p_state <> 'off' and private.feature_state('time_clock') = 'off' then raise exception 'Turn on the Time Clock first. Availability is part of that page.'; end if;
  insert into public.settings (key, value) values ('features', jsonb_build_object(p_key, p_state))
    on conflict (key) do update set value = public.settings.value || excluded.value, updated_at = now() returning value into v;
  if old <> p_state then
    insert into public.activity_log (user_email, action, field, old_value, new_value) values (private.actor(), 'Feature switch changed', p_key, old, p_state);
  end if;
  return v;
end $$;

do $$ declare f text; begin
  foreach f in array array['private.reviewers_on()', 'private.is_reviewer()', 'private.file_ok(text)', 'public.reviewer_me()', 'public.reviewer_lms()', 'public.reviewer_program(bigint)', 'public.reviewer_room(bigint)', 'public.set_feature(text,text)'] loop
    execute format('revoke all on function %s from public, anon; grant execute on function %s to authenticated, service_role', f, f); end loop;
  -- used only inside the functions above; they have no check of their own
  foreach f in array array['private.reviewer_hub(bigint,bigint)', 'private.reviewer_owner_ok(bigint,bigint)', 'private.reviewer_file(text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f); end loop;
end $$;
