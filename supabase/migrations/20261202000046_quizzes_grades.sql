-- LMS Part 4: native quizzes, attempts and the gradebook.
--  * One quiz per module (1-17) per program, plus one final exam. Multiple-choice questions; the answer key never
--    leaves the server for students (they take quizzes through the student function).
--  * Every attempt is kept with a snapshot of the questions as they were shown, its answers, score and time.
--    Scores are percentages kept unrounded (e.g. 97.8823); 79 or more passes (78.99 does not).
--  * Official score: the higher of the first two attempts; if both fail, the first later passing attempt.
--  * Overall grade: the average of the 17 module quizzes' official scores (the final exam is pass/fail on its own).
--  * Deadline: 5 PM Pacific the day after the module's last theory day on the published Program Schedule
--    (final exam: the day after the last theory day). Staff can set another deadline for a start date or one student.
--  * Staff can correct a score with a reason; corrections are logged.
-- Uses the "Attendance & exams" (training) permission: view to see, edit to change. Safe to run more than once.

create table if not exists public.quizzes (
  id bigint generated always as identity primary key,
  program text not null check (program in ('hybrid', 'in_person', 'all')),
  module int check (module between 1 and 99),
  is_final boolean not null default false,
  title text not null,
  instructions text,
  time_limit_min int check (time_limit_min > 0),
  shuffle boolean not null default true,
  show_answers text not null default 'after_due' check (show_answers in ('after_due', 'never', 'now')),
  status text not null default 'draft' check (status in ('draft', 'published')),
  archived boolean not null default false,
  created_by text not null default private.actor(),
  updated_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (is_final or module is not null)
);
create unique index if not exists quizzes_one_per_module on public.quizzes (program, module) where not archived and not is_final;
create unique index if not exists quizzes_one_final on public.quizzes (program) where is_final and not archived;

create table if not exists public.quiz_questions (
  id bigint generated always as identity primary key,
  quiz_id bigint not null references public.quizzes (id) on delete cascade,
  seq int not null default 0,
  prompt text not null,
  choices jsonb not null check (jsonb_typeof(choices) = 'array' and jsonb_array_length(choices) between 2 and 8),
  answer int not null check (answer >= 0),
  created_at timestamptz not null default now()
);
create index if not exists quiz_questions_quiz on public.quiz_questions (quiz_id, seq);

-- Another deadline for a start date (and schedule), or for one student.
create table if not exists public.quiz_deadlines (
  id bigint generated always as identity primary key,
  quiz_id bigint not null references public.quizzes (id) on delete cascade,
  cohort_id bigint references public.cohorts (id) on delete cascade,
  track text check (track in ('weekday', 'weekend', 'in_person')),
  student_id uuid references public.students (id) on delete cascade,
  due_at timestamptz not null,
  reason text,
  set_by text not null default private.actor(),
  set_at timestamptz not null default now(),
  check (cohort_id is not null or student_id is not null),
  unique nulls not distinct (quiz_id, cohort_id, track, student_id)
);

create table if not exists public.quiz_attempts (
  id bigint generated always as identity primary key,
  quiz_id bigint not null references public.quizzes (id) on delete cascade,
  student_id uuid not null references public.students (id) on delete cascade,
  attempt_no int not null check (attempt_no > 0),
  snapshot jsonb not null,                 -- [{id, prompt, choices (as shown), answer (index as shown)}]
  answers jsonb not null default '{}',     -- {question id: chosen index as shown}
  started_at timestamptz not null default now(),
  submitted_at timestamptz,
  due_at timestamptz,
  late boolean not null default false,
  correct int,
  total int,
  score numeric(9, 5),
  adjusted_score numeric(9, 5) check (adjusted_score between 0 and 100),
  adjusted_reason text,
  adjusted_by text,
  adjusted_at timestamptz,
  status text not null default 'in_progress' check (status in ('in_progress', 'submitted', 'voided')),
  unique (quiz_id, student_id, attempt_no)
);
create index if not exists quiz_attempts_student on public.quiz_attempts (student_id, quiz_id);

alter table public.quizzes enable row level security;
alter table public.quiz_questions enable row level security;
alter table public.quiz_deadlines enable row level security;
alter table public.quiz_attempts enable row level security;
do $$ declare t text; begin
  foreach t in array array['quizzes', 'quiz_questions', 'quiz_deadlines'] loop
    execute format('drop policy if exists "read %1$s" on public.%1$I', t);
    execute format('create policy "read %1$s" on public.%1$I for select to authenticated using ((select private.perm(''training'')) >= 1)', t);
    execute format('drop policy if exists "add %1$s" on public.%1$I', t);
    execute format('create policy "add %1$s" on public.%1$I for insert to authenticated with check ((select private.perm(''training'')) = 2)', t);
    execute format('drop policy if exists "change %1$s" on public.%1$I', t);
    execute format('create policy "change %1$s" on public.%1$I for update to authenticated using ((select private.perm(''training'')) = 2) with check ((select private.perm(''training'')) = 2)', t);
    execute format('drop policy if exists "remove %1$s" on public.%1$I', t);
    execute format('create policy "remove %1$s" on public.%1$I for delete to authenticated using ((select private.perm(''training'')) = 2)', t);
  end loop;
end $$;
-- Attempts: staff read them and can correct or void them; only the student function creates and grades them.
drop policy if exists "read quiz_attempts" on public.quiz_attempts;
create policy "read quiz_attempts" on public.quiz_attempts for select to authenticated using ((select private.perm('training')) >= 1);
drop policy if exists "correct quiz_attempts" on public.quiz_attempts;
create policy "correct quiz_attempts" on public.quiz_attempts for update to authenticated using ((select private.perm('training')) = 2) with check ((select private.perm('training')) = 2);

create or replace function private.touch_quiz() returns trigger
language plpgsql security definer set search_path = '' as $$
begin new.updated_at := now(); new.updated_by := private.actor(); return new; end $$;
drop trigger if exists quizzes_touch on public.quizzes;
create trigger quizzes_touch before update on public.quizzes for each row execute function private.touch_quiz();

-- Staff may only correct (with a reason) or void an attempt; answers and scores stay as the student submitted them.
create or replace function private.guard_quiz_attempt() returns trigger
language plpgsql security definer set search_path = '' as $$
declare s public.students; q public.quizzes;
begin
  if coalesce(private.current_email(), '') = '' then return new; end if;   -- the student function (service role)
  if (new.quiz_id, new.student_id, new.attempt_no, new.snapshot, new.answers, new.started_at, new.submitted_at, new.score, new.correct, new.total)
     is distinct from (old.quiz_id, old.student_id, old.attempt_no, old.snapshot, old.answers, old.started_at, old.submitted_at, old.score, old.correct, old.total) then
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
end $$;
drop trigger if exists quiz_attempts_guard on public.quiz_attempts;
create trigger quiz_attempts_guard before update on public.quiz_attempts for each row execute function private.guard_quiz_attempt();

do $$ begin
  begin alter publication supabase_realtime add table public.quiz_attempts; exception when duplicate_object then null; when undefined_object then null; end;
end $$;
