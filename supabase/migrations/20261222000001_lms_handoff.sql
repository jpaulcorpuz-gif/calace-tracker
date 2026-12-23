-- LMS handoff (Dec 22, 2026): final score edits with history, text-only materials, and instructor access to classroom scores.

-- ---------- 1. Materials: a text-only item is allowed, and "material" is a type
do $$ declare c record; begin
  for c in select conname from pg_constraint where conrelid = 'public.lms_resources'::regclass and contype = 'c'
    and (pg_get_constraintdef(oid) like '%file_path IS NOT NULL%' or pg_get_constraintdef(oid) like '%''lesson''%') loop
    execute format('alter table public.lms_resources drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.lms_resources
  add constraint lms_resources_kind_check check (kind in ('slides', 'reading', 'video', 'lesson', 'link', 'file', 'material', 'quiz')),
  add constraint lms_resources_content_check check (kind = 'quiz' or url is not null or file_path is not null or length(trim(coalesce(description, ''))) > 0);

-- ---------- 2. Score edits. An edited score is final (pinned) until staff change or remove it, whatever the student retakes.
alter table public.quiz_attempts add column if not exists pinned boolean not null default false;

create table if not exists public.quiz_score_edits (
  id bigint generated always as identity primary key,
  attempt_id bigint not null references public.quiz_attempts(id) on delete cascade,
  quiz_id bigint not null, student_id uuid not null, attempt_no int not null,
  original_score numeric, from_score numeric, to_score numeric,
  action text not null check (action in ('edit', 'remove', 'void')),
  reason text not null check (length(trim(reason)) > 0),
  edited_by text not null, edited_at timestamptz not null default now());
create index if not exists quiz_score_edits_student on public.quiz_score_edits (student_id, quiz_id);
alter table public.quiz_score_edits enable row level security;
revoke all on public.quiz_score_edits from anon, authenticated;
grant select on public.quiz_score_edits to authenticated;
grant all on public.quiz_score_edits to service_role;
drop policy if exists "read quiz_score_edits" on public.quiz_score_edits;
create policy "read quiz_score_edits" on public.quiz_score_edits for select to authenticated using (
  (select private.perm('training')) >= 1 and ((not (select private.is_instructor())) or private.my_student(student_id)));

-- Admins, staff with "Can edit quiz scores", and instructors for the students in their own classes.
create or replace function private.can_edit_scores(p_student uuid) returns boolean
language sql stable security definer set search_path to '' as $f$
  select private.is_admin()
    or (not private.is_instructor() and private.flag('edit_scores') and private.perm('training') = 2)
    or (private.is_instructor() and private.my_student(p_student)) $f$;

create or replace function private.guard_quiz_attempt() returns trigger
language plpgsql security definer set search_path to '' as $function$
declare s public.students; q public.quizzes; v_from numeric; v_to numeric;
begin
  if coalesce(private.current_email(), '') = '' then return new; end if;   -- the student function (service role)
  if (new.quiz_id, new.student_id, new.attempt_no, new.snapshot, new.answers, new.started_at, new.submitted_at, new.score, new.correct, new.total, new.points_earned, new.points_total)
     is distinct from (old.quiz_id, old.student_id, old.attempt_no, old.snapshot, old.answers, old.started_at, old.submitted_at, old.score, old.correct, old.total, old.points_earned, old.points_total) then
    raise exception 'Answers and scores can''t be changed. Edit the score with a reason instead.';
  end if;
  if new.adjusted_score is distinct from old.adjusted_score or new.status is distinct from old.status then
    if not private.can_edit_scores(new.student_id) then raise exception 'You don''t have permission to edit quiz scores.'; end if;
    if coalesce(trim(new.adjusted_reason), '') = '' then raise exception 'Add a reason for the change.'; end if;
    new.pinned := new.adjusted_score is not null and new.status = 'submitted';
    new.adjusted_by := private.actor(); new.adjusted_at := now();
    v_from := coalesce(old.adjusted_score, old.score); v_to := coalesce(new.adjusted_score, new.score);
    select * into s from public.students where id = new.student_id;
    select * into q from public.quizzes where id = new.quiz_id;
    insert into public.quiz_score_edits (attempt_id, quiz_id, student_id, attempt_no, original_score, from_score, to_score, action, reason, edited_by)
    values (new.id, new.quiz_id, new.student_id, new.attempt_no, old.score, v_from, v_to,
      case when new.status = 'voided' and old.status <> 'voided' then 'void' when new.adjusted_score is null then 'remove' else 'edit' end, trim(new.adjusted_reason), private.actor());
    insert into public.activity_log (user_email, action, student_id, student_name, details)
    values (private.actor(), case when new.status = 'voided' and old.status <> 'voided' then 'Quiz attempt voided' when new.adjusted_score is null then 'Quiz score edit removed' else 'Quiz score edited' end,
      new.student_id, s.last_name || ', ' || s.first_name,
      q.title || ' · attempt ' || new.attempt_no || ' · ' || coalesce(trunc(v_from, 2)::text, '–') || '% → ' || coalesce(trunc(v_to, 2)::text, '–') || '% · ' || new.adjusted_reason);
  else
    new.pinned := old.pinned;
  end if;
  return new;
end $function$;

-- The official score: an edited score first; else the better of the first two attempts; else the first later passing one.
-- Same rule as qzOfficial (app.js) and officialOf (student and lms functions).
create or replace function private.quiz_official(p_student uuid, p_quiz bigint) returns numeric
language sql stable security definer set search_path to '' as $f$
  with a as (select t.attempt_no, t.pinned, t.adjusted_at, coalesce(t.adjusted_score, t.score, 0) eff, row_number() over (order by t.attempt_no) n
    from public.quiz_attempts t where t.student_id = p_student and t.status = 'submitted'
      and t.quiz_id in (select q.id from public.quizzes q where q.id = p_quiz union select q.copied_from from public.quizzes q where q.id = p_quiz and q.copied_from is not null)),
  best as (select max(eff) eff from a where n <= 2)
  select coalesce((select eff from a where pinned order by adjusted_at desc limit 1),
    (select eff from best where eff >= 79), (select eff from a where n > 2 and eff >= 79 order by attempt_no limit 1), (select eff from best)) $f$;

-- Edit, remove an edit, or void. p_quiz is the quiz shown in the gradebook (an attempt may be on the quiz it was copied from).
create or replace function public.quiz_score_change(p_action text, p_quiz bigint, p_attempt bigint, p_points numeric, p_reason text) returns jsonb
language plpgsql security definer set search_path to '' as $function$
declare a public.quiz_attempts; q public.quizzes; v_max numeric; v_new numeric; was numeric; now_ numeric; n int;
begin
  select * into a from public.quiz_attempts where id = p_attempt for update;
  select * into q from public.quizzes where id = p_quiz;
  if a.id is null or q.id is null or (a.quiz_id <> q.id and a.quiz_id is distinct from q.copied_from) then raise exception 'That attempt wasn''t found.'; end if;
  if not private.can_edit_scores(a.student_id) then raise exception 'You don''t have permission to edit quiz scores.'; end if;
  if a.status <> 'submitted' then raise exception 'Only a submitted attempt can be changed.'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Add a reason for the change.'; end if;
  was := private.quiz_official(a.student_id, q.id);
  if p_action = 'edit' then
    v_max := coalesce(nullif(a.points_total, 0), nullif(a.total, 0), 100);
    if p_points is null or p_points < 0 or p_points > v_max then raise exception 'Enter a score from 0 to %.', trim(to_char(v_max, 'FM999990.##'), '.'); end if;
    v_new := trunc(p_points / v_max * 100, 5);
    update public.quiz_attempts set adjusted_score = null, adjusted_reason = 'Replaced by an edit on attempt ' || a.attempt_no
      where student_id = a.student_id and id <> a.id and pinned and quiz_id in (q.id, coalesce(q.copied_from, q.id));
    update public.quiz_attempts set adjusted_score = v_new, adjusted_reason = trim(p_reason) where id = a.id;
  elsif p_action = 'remove' then
    if a.adjusted_score is null then raise exception 'This score hasn''t been edited.'; end if;
    update public.quiz_attempts set adjusted_score = null, adjusted_reason = trim(p_reason) where id = a.id;
  elsif p_action = 'void' then
    update public.quiz_attempts set status = 'voided', adjusted_reason = trim(p_reason) where id = a.id;
  else raise exception 'Unknown change.'; end if;
  now_ := private.quiz_official(a.student_id, q.id);
  -- Keep the student record's Quizzes / Final exam boxes right when the change crosses the passing line.
  if coalesce(was, 0) >= 79 and coalesce(now_, 0) < 79 then
    if q.is_final then update public.students set final_exam = false where id = a.student_id and final_exam;
    else update public.students set quizzes = false where id = a.student_id and quizzes; end if;
  elsif coalesce(was, 0) < 79 and coalesce(now_, 0) >= 79 then
    if q.is_final then update public.students set final_exam = true where id = a.student_id and not coalesce(final_exam, false);
    else
      select count(distinct z.module) into n from public.quizzes z
        where z.classroom_id is not distinct from q.classroom_id and z.lms_program_id is not distinct from q.lms_program_id and (q.classroom_id is not null or z.program in (q.program, 'all'))
          and z.status = 'published' and not z.archived and not z.is_final and z.module between 1 and 17 and private.quiz_official(a.student_id, z.id) >= 79;
      if n = 17 then update public.students set quizzes = true where id = a.student_id and not coalesce(quizzes, false); end if;
    end if;
  end if;
  return jsonb_build_object('official', now_, 'passed', coalesce(now_, 0) >= 79);
end $function$;
revoke all on function public.quiz_score_change(text, bigint, bigint, numeric, text) from public, anon;
grant execute on function public.quiz_score_change(text, bigint, bigint, numeric, text) to authenticated;

-- ---------- 3. Instructors read their own classes' classrooms and published classroom quizzes (Scores). They still change nothing here.
drop policy if exists "not for instructors" on public.lms_classrooms;
drop policy if exists "instructor reads" on public.lms_classrooms;
drop policy if exists "instructor adds" on public.lms_classrooms;
drop policy if exists "instructor changes" on public.lms_classrooms;
create policy "instructor reads" on public.lms_classrooms as restrictive for select to authenticated using ((not (select private.is_instructor())) or private.my_class(cohort_id, track));
create policy "instructor adds" on public.lms_classrooms as restrictive for insert to authenticated with check (not (select private.is_instructor()));
create policy "instructor changes" on public.lms_classrooms as restrictive for update to authenticated using (not (select private.is_instructor())) with check (not (select private.is_instructor()));
drop policy if exists "instructor reads" on public.quizzes;
create policy "instructor reads" on public.quizzes as restrictive for select to authenticated using ((not (select private.is_instructor())) or (status = 'published' and not archived and lms_program_id is null
  and case when classroom_id is null then private.my_program(program) else exists (select 1 from public.lms_classrooms r where r.id = classroom_id and private.my_class(r.cohort_id, r.track)) end));
