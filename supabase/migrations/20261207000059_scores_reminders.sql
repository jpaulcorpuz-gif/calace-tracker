-- LMS v2 Part 8: scores by points and reminders by email or text.
--
-- quiz_attempts: points earned and possible, kept with each attempt (questions without points count 1).
-- lms_reminders: how it went out (email or text) and the classroom it was sent from.
-- Nothing existing changes: older attempts keep their score; email stays the default channel.

alter table public.quiz_attempts add column if not exists points_earned numeric;
alter table public.quiz_attempts add column if not exists points_total numeric;

alter table public.lms_reminders add column if not exists channel text not null default 'email';
alter table public.lms_reminders add column if not exists classroom_id bigint references public.lms_classrooms(id) on delete set null;
alter table public.lms_reminders drop constraint if exists lms_reminders_channel_check;
alter table public.lms_reminders add constraint lms_reminders_channel_check check (channel in ('email', 'sms'));
create index if not exists lms_reminders_classroom_idx on public.lms_reminders (classroom_id, sent_at desc);

-- Points are part of the recorded result: staff correct a score with a reason (adjusted_score), never the points.
create or replace function private.guard_quiz_attempt()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare s public.students; q public.quizzes;
begin
  if coalesce(private.current_email(), '') = '' then return new; end if;   -- the student function (service role)
  if (new.quiz_id, new.student_id, new.attempt_no, new.snapshot, new.answers, new.started_at, new.submitted_at, new.score, new.correct, new.total, new.points_earned, new.points_total)
     is distinct from (old.quiz_id, old.student_id, old.attempt_no, old.snapshot, old.answers, old.started_at, old.submitted_at, old.score, old.correct, old.total, old.points_earned, old.points_total) then
    raise exception 'Answers and scores can''t be changed. Correct the score with a reason instead.';
  end if;
  if new.adjusted_score is distinct from old.adjusted_score or new.status is distinct from old.status then
    if coalesce(trim(new.adjusted_reason), '') = '' then raise exception 'Add a reason for the change.'; end if;
    new.adjusted_by := private.actor(); new.adjusted_at := now();
    select * into s from public.students where id = new.student_id;
    select * into q from public.quizzes where id = new.quiz_id;
    insert into public.activity_log (user_email, action, student_id, student_name, details)
    values (private.actor(), case when new.status = 'voided' and old.status <> 'voided' then 'Quiz attempt voided' else 'Quiz score corrected' end,
      new.student_id, s.last_name || ', ' || s.first_name,
      q.title || ' · attempt ' || new.attempt_no || ' · ' || coalesce(trunc(old.adjusted_score, 2)::text, trunc(old.score, 2)::text, '–') || '% → '
        || coalesce(trunc(new.adjusted_score, 2)::text, trunc(new.score, 2)::text, '–') || '% · ' || new.adjusted_reason);
  end if;
  return new;
end $function$;
