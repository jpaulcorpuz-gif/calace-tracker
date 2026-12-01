-- LMS Part 2: Academic Workspace — curriculum templates and each start date's Program Schedule.
--  * A curriculum template is a reusable, approved list of curriculum items (module, item code, topic, hours)
--    numbered by instructional day per kind: theory day 1, 2, 3… and clinical day 1, 2, 3…
--    Approved templates are locked; to change one, make a new version (a draft copy with version + 1).
--  * A Program Schedule belongs to one start date and schedule (weekday / weekend / in-person). Applying a template
--    places each item on the matching class day from Class Configuration (theory day 3 → the 3rd theory day).
--    Staff can then edit items, add instructors and publish. Publishing saves a snapshot that students see;
--    later edits stay private until the next publish.
-- Private to staff with the "Attendance & exams" (training) permission: view to see, edit to change.
-- Safe to run more than once.

create table if not exists public.curriculum_templates (
  id bigint generated always as identity primary key,
  name text not null,
  program text not null check (program in ('hybrid', 'in_person')),
  format text not null default 'any' check (format in ('weekday', 'weekend', 'in_person', 'any')),
  status text not null default 'draft' check (status in ('draft', 'approved', 'archived')),
  version int not null default 1 check (version > 0),
  notes text,
  created_by text not null default private.actor(),
  updated_by text,
  approved_by text,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.curriculum_items (
  id bigint generated always as identity primary key,
  template_id bigint not null references public.curriculum_templates (id) on delete cascade,
  kind text not null check (kind in ('theory', 'clin')),
  day_no int not null check (day_no > 0),
  seq int not null default 0,
  module int check (module between 1 and 99),
  item_code text,
  topic text not null,
  hours numeric(5, 2) not null default 0 check (hours >= 0)
);
create index if not exists curriculum_items_tpl on public.curriculum_items (template_id, kind, day_no, seq);

create table if not exists public.program_schedules (
  id bigint generated always as identity primary key,
  cohort_id bigint not null references public.cohorts (id) on delete cascade,
  track text not null check (track in ('weekday', 'weekend', 'in_person')),
  template_id bigint references public.curriculum_templates (id) on delete set null,
  template_name text,
  version int not null default 0,              -- how many times it has been published
  published jsonb,                             -- what students see: the items as of the last publish
  published_at timestamptz,
  published_by text,
  updated_by text not null default private.actor(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (cohort_id, track)
);

create table if not exists public.program_schedule_items (
  id bigint generated always as identity primary key,
  schedule_id bigint not null references public.program_schedules (id) on delete cascade,
  kind text not null check (kind in ('theory', 'clin')),
  day date not null,
  seq int not null default 0,
  module int check (module between 1 and 99),
  item_code text,
  topic text not null,
  hours numeric(5, 2) not null default 0 check (hours >= 0),
  instructor text
);
create index if not exists program_schedule_items_day on public.program_schedule_items (schedule_id, day, seq);

-- Access: training view to read, training edit to change.
alter table public.curriculum_templates enable row level security;
alter table public.curriculum_items enable row level security;
alter table public.program_schedules enable row level security;
alter table public.program_schedule_items enable row level security;
do $$ declare t text; begin
  foreach t in array array['curriculum_templates', 'curriculum_items', 'program_schedules', 'program_schedule_items'] loop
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

-- Approved templates are locked: only their status can change (approved → archived, or back to draft by an admin).
create or replace function private.guard_curriculum() returns trigger
language plpgsql security definer set search_path = '' as $$
declare tpl public.curriculum_templates;
begin
  if tg_table_name = 'curriculum_templates' then
    if tg_op = 'UPDATE' then
      new.updated_at := now(); new.updated_by := private.actor();
      if old.status = 'approved' and new.status = 'approved' and (new.name, new.program, new.format, new.version, coalesce(new.notes, ''))
         is distinct from (old.name, old.program, old.format, old.version, coalesce(old.notes, '')) then
        raise exception 'This template is approved and locked. Make a new version to change it.';
      end if;
      if old.status = 'approved' and new.status = 'draft' and not private.is_admin() then
        raise exception 'Only an admin can unlock an approved template. Make a new version instead.';
      end if;
      if new.status = 'approved' and old.status <> 'approved' then new.approved_by := private.actor(); new.approved_at := now(); end if;
    end if;
    return new;
  end if;
  -- curriculum_items: refuse changes to items of an approved or archived template.
  select * into tpl from public.curriculum_templates where id = coalesce(new.template_id, old.template_id);
  if tpl.status <> 'draft' then raise exception 'This template is approved and locked. Make a new version to change it.'; end if;
  update public.curriculum_templates set updated_at = now(), updated_by = private.actor() where id = tpl.id;
  return coalesce(new, old);
end $$;
drop trigger if exists curriculum_templates_guard on public.curriculum_templates;
create trigger curriculum_templates_guard before update on public.curriculum_templates for each row execute function private.guard_curriculum();
drop trigger if exists curriculum_items_guard on public.curriculum_items;
create trigger curriculum_items_guard before insert or update or delete on public.curriculum_items for each row execute function private.guard_curriculum();

-- Any change to a schedule's items marks the schedule as changed (so "unpublished changes" shows).
create or replace function private.touch_program_schedule() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'program_schedules' then
    if new.version is distinct from old.version then
      -- Publishing: stamp it with the server's clock (so "unpublished changes" = updated after published_at) and log it.
      new.published_at := now(); new.published_by := private.actor(); new.updated_at := now();
      insert into public.activity_log (user_email, action, details)
      select private.actor(), 'Program schedule published',
        case c.program when 'in_person' then 'CNA In-Person' else 'CNA Hybrid' end || ' ' || to_char(c.start_date, 'Mon DD, YYYY')
          || ' · ' || initcap(replace(new.track, '_', '-')) || ' · version ' || new.version
      from public.cohorts c where c.id = new.cohort_id;
    else
      new.updated_at := now(); new.updated_by := private.actor();
    end if;
    return new;
  end if;
  update public.program_schedules set updated_at = now(), updated_by = private.actor() where id = coalesce(new.schedule_id, old.schedule_id);
  return coalesce(new, old);
end $$;
drop trigger if exists program_schedules_touch on public.program_schedules;
create trigger program_schedules_touch before update on public.program_schedules for each row execute function private.touch_program_schedule();
drop trigger if exists program_schedule_items_touch on public.program_schedule_items;
create trigger program_schedule_items_touch after insert or update or delete on public.program_schedule_items for each row execute function private.touch_program_schedule();
