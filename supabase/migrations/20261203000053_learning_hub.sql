-- LMS v2 Part 2: the Learning Hub and the quiz builder.
--  * lms_topics: the modules / topics of a Library program (the template) or of one classroom (its own copy).
--  * lms_resources: the learning resources inside a topic: slides, reading, video, lesson, link, uploaded file, or a quiz.
--    Uploaded files go in the private "materials" bucket. A copy points at the same file; the file is removed only
--    when nothing uses it any more.
--  * Quizzes get an owner too (lms_program_id or classroom_id). Quizzes with no owner are the current LMS's quizzes and
--    keep working exactly as before. Questions get points and feedback (default 1 point, no feedback).
--  * lms_copy_content(): copies every topic, resource, quiz and question from a program or classroom into another one.
--    Used by Create Classroom, Copy and "Copy the program's curriculum". The copy is independent: editing it never
--    changes the source. Scores and attempts are never copied.
-- Reading: "Attendance & exams" (training) view. Changing: training edit. Safe to run more than once.

create table if not exists public.lms_topics (
  id bigint generated always as identity primary key,
  program_id bigint references public.lms_programs (id) on delete cascade,
  classroom_id bigint references public.lms_classrooms (id) on delete cascade,
  title text not null check (length(trim(title)) > 0),
  module int check (module between 1 and 99),
  sort int not null default 0,
  copied_from bigint,
  created_by text not null default private.actor(),
  updated_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((program_id is null) <> (classroom_id is null))
);
create index if not exists lms_topics_owner on public.lms_topics (coalesce(classroom_id, 0), coalesce(program_id, 0), sort);

create table if not exists public.lms_resources (
  id bigint generated always as identity primary key,
  program_id bigint references public.lms_programs (id) on delete cascade,
  classroom_id bigint references public.lms_classrooms (id) on delete cascade,
  topic_id bigint not null references public.lms_topics (id) on delete cascade,
  kind text not null default 'link' check (kind in ('slides', 'reading', 'video', 'lesson', 'link', 'file', 'quiz')),
  title text not null check (length(trim(title)) > 0),
  description text,
  url text,
  file_path text,
  file_name text,
  file_size bigint,
  quiz_id bigint references public.quizzes (id) on delete cascade,
  sort int not null default 0,
  status text not null default 'draft' check (status in ('draft', 'published', 'scheduled')),
  publish_at timestamptz,
  copied_from bigint,
  created_by text not null default private.actor(),
  updated_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((program_id is null) <> (classroom_id is null)),
  check (kind <> 'quiz' or quiz_id is not null),
  check (kind = 'quiz' or url is not null or file_path is not null),
  check (status <> 'scheduled' or publish_at is not null)
);
create index if not exists lms_resources_topic on public.lms_resources (topic_id, sort);

-- Quizzes: an owner and a topic; questions: points and feedback.
alter table public.quizzes add column if not exists lms_program_id bigint references public.lms_programs (id) on delete cascade;
alter table public.quizzes add column if not exists classroom_id bigint references public.lms_classrooms (id) on delete cascade;
alter table public.quizzes add column if not exists copied_from bigint;
alter table public.quiz_questions add column if not exists points numeric(6, 2) not null default 1 check (points > 0);
alter table public.quiz_questions add column if not exists feedback text;
-- One module quiz and one final exam per owner (the current LMS: per program; v2: per Library program or classroom).
drop index if exists public.quizzes_one_per_module;
drop index if exists public.quizzes_one_final;
create unique index if not exists quizzes_one_per_module2 on public.quizzes (program, coalesce(lms_program_id, 0), coalesce(classroom_id, 0), module) where not archived and not is_final;
create unique index if not exists quizzes_one_final2 on public.quizzes (program, coalesce(lms_program_id, 0), coalesce(classroom_id, 0)) where is_final and not archived;

-- Stamps.
drop trigger if exists lms_topics_touch on public.lms_topics;
create trigger lms_topics_touch before update on public.lms_topics for each row execute function private.touch_lms_card();
drop trigger if exists lms_resources_touch on public.lms_resources;
create trigger lms_resources_touch before update on public.lms_resources for each row execute function private.touch_lms_card();

alter table public.lms_topics enable row level security;
alter table public.lms_resources enable row level security;
do $$ declare t text; begin
  foreach t in array array['lms_topics', 'lms_resources'] loop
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

-- Copy everything from one owner (program or classroom) to another. Returns how many topics, resources and quizzes.
create or replace function public.lms_copy_content(p_from_program bigint, p_from_classroom bigint, p_to_program bigint, p_to_classroom bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare t record; r record; new_topic bigint; new_quiz bigint; v_kind text; n_t int := 0; n_r int := 0; n_q int := 0;
begin
  if not (select private.perm('training')) = 2 then raise exception 'You need edit access to Attendance & exams to copy curriculum.'; end if;
  if (p_from_program is null) = (p_from_classroom is null) or (p_to_program is null) = (p_to_classroom is null) then raise exception 'Pick one source and one destination.'; end if;
  v_kind := coalesce((select program from public.lms_programs where id = coalesce(p_to_program, (select program_id from public.lms_classrooms where id = p_to_classroom))), 'other');
  for t in select * from public.lms_topics where program_id is not distinct from p_from_program and classroom_id is not distinct from p_from_classroom order by sort, id loop
    insert into public.lms_topics (program_id, classroom_id, title, module, sort, copied_from)
    values (p_to_program, p_to_classroom, t.title, t.module, t.sort, t.id) returning id into new_topic;
    n_t := n_t + 1;
    for r in select * from public.lms_resources where topic_id = t.id order by sort, id loop
      new_quiz := null;
      if r.kind = 'quiz' then
        insert into public.quizzes (program, module, is_final, title, instructions, time_limit_min, shuffle, show_answers, status, lms_program_id, classroom_id, copied_from)
        select case when v_kind in ('hybrid', 'in_person') then v_kind else q.program end, q.module, q.is_final, q.title, q.instructions, q.time_limit_min, q.shuffle, q.show_answers, q.status, p_to_program, p_to_classroom, q.id
        from public.quizzes q where q.id = r.quiz_id and not q.archived returning id into new_quiz;
        if new_quiz is null then continue; end if;
        insert into public.quiz_questions (quiz_id, seq, prompt, choices, answer, points, feedback)
        select new_quiz, seq, prompt, choices, answer, points, feedback from public.quiz_questions where quiz_id = r.quiz_id order by seq, id;
        n_q := n_q + 1;
      end if;
      insert into public.lms_resources (program_id, classroom_id, topic_id, kind, title, description, url, file_path, file_name, file_size, quiz_id, sort, status, publish_at, copied_from)
      values (p_to_program, p_to_classroom, new_topic, r.kind, r.title, r.description, r.url, r.file_path, r.file_name, r.file_size, new_quiz, r.sort, r.status, r.publish_at, r.id);
      n_r := n_r + 1;
    end loop;
  end loop;
  insert into public.activity_log (user_email, action, details)
  values (private.actor(), 'LMS curriculum copied', coalesce((select name from public.lms_programs where id = p_from_program), (select name from public.lms_classrooms where id = p_from_classroom))
    || ' → ' || coalesce((select name from public.lms_programs where id = p_to_program), (select name from public.lms_classrooms where id = p_to_classroom))
    || ' · ' || n_t || ' topics, ' || n_r || ' resources, ' || n_q || ' quizzes');
  return jsonb_build_object('topics', n_t, 'resources', n_r, 'quizzes', n_q);
end $$;
revoke all on function public.lms_copy_content(bigint, bigint, bigint, bigint) from public, anon;
grant execute on function public.lms_copy_content(bigint, bigint, bigint, bigint) to authenticated;

-- The two CNA programs start with Program Resources, the 17 CDPH modules and the Final Examination.
do $$ declare p record; names text[] := array['Introduction', 'Patient Rights', 'Interpersonal Skills', 'Prevention and Management of Catastrophe and Unusual Occurrences',
  'Body Mechanics', 'Medical and Surgical Asepsis', 'Weights and Measures', 'Patient Care Skills', 'Patient Care Procedures', 'Vital Signs', 'Nutrition',
  'Emergency Procedures', 'Long-Term Care Patient', 'Rehabilitative Nursing', 'Observation and Charting', 'Death and Dying', 'Abuse']; i int;
begin
  for p in select id from public.lms_programs where program in ('hybrid', 'in_person') and status <> 'trash'
           and not exists (select 1 from public.lms_topics t where t.program_id = lms_programs.id) loop
    insert into public.lms_topics (program_id, title, module, sort, created_by) values (p.id, 'Program Resources', null, 0, 'setup');
    for i in 1..17 loop insert into public.lms_topics (program_id, title, module, sort, created_by) values (p.id, names[i], i, i, 'setup'); end loop;
    insert into public.lms_topics (program_id, title, module, sort, created_by) values (p.id, 'Final Examination', null, 18, 'setup');
  end loop;
end $$;
