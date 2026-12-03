-- LMS v2 Part 1: Library and Classrooms.
--  * lms_programs: the Library. Each program is the template for its future classrooms (CNA Hybrid, CNA In-Person, …).
--    "program" links it to the tracker's programs, so its classrooms can match enrolled students.
--  * lms_classrooms: one classroom per start date + schedule + clinical site (the same unit as the Google Classroom
--    links in public.classrooms). It keeps its own name, dates, color and order. Its students come from enrollment
--    (paid, active, same start date, schedule and site) plus anyone added by hand in lms_members (classroom_id).
--  * Both have status active / archived / trash. prior_status remembers where a card came from, so Restore puts it back.
--    Nothing is ever hard-deleted from here: Trash is recoverable.
-- Reading: staff with the "Attendance & exams" (training) permission. Changing: admins only (the ⋯ menus are admin-only).
-- Safe to run more than once.

create table if not exists public.lms_programs (
  id bigint generated always as identity primary key,
  name text not null check (length(trim(name)) > 0),
  description text,
  program text not null default 'other' check (program in ('hybrid', 'in_person', 'other')),
  color text not null default '#117361' check (color ~ '^#[0-9a-fA-F]{6}$'),
  sort int not null default 0,
  status text not null default 'active' check (status in ('active', 'archived', 'trash')),
  prior_status text check (prior_status in ('active', 'archived')),
  copied_from bigint references public.lms_programs (id) on delete set null,
  created_by text not null default private.actor(),
  updated_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.lms_classrooms (
  id bigint generated always as identity primary key,
  program_id bigint not null references public.lms_programs (id) on delete restrict,
  cohort_id bigint not null references public.cohorts (id) on delete restrict,
  track text not null check (track in ('weekday', 'weekend', 'in_person')),
  site_id bigint references public.sites (id) on delete set null,
  name text not null check (length(trim(name)) > 0),
  start_date date not null,
  end_date date not null,
  color text not null default '#117361' check (color ~ '^#[0-9a-fA-F]{6}$'),
  sort int not null default 0,
  status text not null default 'active' check (status in ('active', 'archived', 'trash')),
  prior_status text check (prior_status in ('active', 'archived')),
  copied_from bigint references public.lms_classrooms (id) on delete set null,
  created_by text not null default private.actor(),
  updated_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_date >= start_date)
);
-- One live classroom per start date, schedule and site (a trashed one doesn't block making it again).
create unique index if not exists lms_classrooms_unit on public.lms_classrooms (cohort_id, track, coalesce(site_id, 0)) where status <> 'trash';
create index if not exists lms_classrooms_list on public.lms_classrooms (status, sort);

-- Students and instructors added by hand to one classroom.
alter table public.lms_members add column if not exists classroom_id bigint references public.lms_classrooms (id) on delete cascade;
create index if not exists lms_members_classroom on public.lms_members (classroom_id) where removed_at is null;

-- Stamp who changed it and when.
create or replace function private.touch_lms_card() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.updated_by := private.actor();
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists lms_programs_touch on public.lms_programs;
create trigger lms_programs_touch before update on public.lms_programs for each row execute function private.touch_lms_card();
drop trigger if exists lms_classrooms_touch on public.lms_classrooms;
create trigger lms_classrooms_touch before update on public.lms_classrooms for each row execute function private.touch_lms_card();

-- A program can't go to Trash while a classroom still uses it (archive it instead, which keeps the links).
create or replace function private.guard_lms_program() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'trash' and old.status <> 'trash'
     and exists (select 1 from public.lms_classrooms c where c.program_id = new.id and c.status <> 'trash') then
    raise exception 'This program has classrooms. Archive it instead, so their links are kept.';
  end if;
  return new;
end $$;
drop trigger if exists lms_programs_guard on public.lms_programs;
create trigger lms_programs_guard before update on public.lms_programs for each row execute function private.guard_lms_program();

-- Log every card change in the Logs page.
create or replace function private.log_lms_card() returns trigger
language plpgsql security definer set search_path = '' as $$
declare what text; kind text := case tg_table_name when 'lms_programs' then 'program' else 'classroom' end;
begin
  if tg_op = 'INSERT' then what := 'created' || case when new.copied_from is not null then ' (copy)' else '' end;
  elsif new.status <> old.status then what := case when new.status = 'trash' then 'moved to Trash' when old.status = 'trash' then 'restored from Trash' when new.status = 'archived' then 'archived' else 'restored' end;
  elsif new.name <> old.name then what := 'renamed from "' || old.name || '"';
  elsif new.color <> old.color then what := 'color changed';
  elsif new.sort <> old.sort then return null;   -- reordering isn't worth a log line per card
  else what := 'edited';
  end if;
  insert into public.activity_log (user_email, action, details) values (private.actor(), 'LMS ' || kind || ' ' || what, new.name);
  return null;
end $$;
drop trigger if exists lms_programs_log on public.lms_programs;
create trigger lms_programs_log after insert or update on public.lms_programs for each row execute function private.log_lms_card();
drop trigger if exists lms_classrooms_log on public.lms_classrooms;
create trigger lms_classrooms_log after insert or update on public.lms_classrooms for each row execute function private.log_lms_card();

alter table public.lms_programs enable row level security;
alter table public.lms_classrooms enable row level security;
do $$ declare t text; begin
  foreach t in array array['lms_programs', 'lms_classrooms'] loop
    execute format('drop policy if exists "read %1$s" on public.%1$I', t);
    execute format('create policy "read %1$s" on public.%1$I for select to authenticated using ((select private.perm(''training'')) >= 1)', t);
    execute format('drop policy if exists "add %1$s" on public.%1$I', t);
    execute format('create policy "add %1$s" on public.%1$I for insert to authenticated with check ((select private.is_admin()))', t);
    execute format('drop policy if exists "change %1$s" on public.%1$I', t);
    execute format('create policy "change %1$s" on public.%1$I for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()))', t);
  end loop;
end $$;
-- (no delete policy: Trash is a status, so nothing can be removed for good from the tracker)

-- The Library starts with the two CNA programs.
insert into public.lms_programs (name, description, program, color, sort, created_by)
select * from (values
  ('CNA Hybrid', 'Online theory and in-person clinical training', 'hybrid', '#117361', 1, 'setup'),
  ('CNA In-Person', 'Classroom theory and clinical training', 'in_person', '#b7791f', 2, 'setup')) v(name, description, program, color, sort, created_by)
where not exists (select 1 from public.lms_programs);
