-- LMS Part 3: Program Materials and Reviewers.
--  * One row per learning material: a link (Google Drive, Slides, YouTube, any web page) or an uploaded file.
--  * Organized by section (Live Classes & Zoom, General Program Resources, Modules 1-17, Reviewers,
--    Final Examination, Additional Resources), with an optional topic inside a module.
--  * Belongs to a program and is shown to the whole program, to chosen start dates, or to chosen students.
--  * Draft (staff only), published, or scheduled to appear at a date and time.
--  * Reviewers are practice materials only. They are never graded and never count toward grades or E276C.
--  * Uploaded files go in the private "materials" storage bucket (25 MB each). Students get a short-lived link
--    from the student function, never the file path.
-- Uses the "Attendance & exams" (training) permission: view to see, edit to change. Safe to run more than once.

create table if not exists public.materials (
  id bigint generated always as identity primary key,
  program text not null check (program in ('hybrid', 'in_person', 'all')),
  section text not null check (section in ('live', 'general', 'module', 'reviewers', 'final', 'additional')),
  module int check (module between 1 and 99),
  topic text,
  kind text not null default 'link' check (kind in ('slides', 'reading', 'video', 'link', 'file')),
  title text not null,
  description text,
  url text,
  file_path text,
  file_name text,
  file_size bigint,
  sort int not null default 0,
  status text not null default 'draft' check (status in ('draft', 'published', 'scheduled')),
  publish_at timestamptz,
  audience text not null default 'program' check (audience in ('program', 'cohorts', 'students')),
  cohort_ids bigint[] not null default '{}',
  student_ids uuid[] not null default '{}',
  archived boolean not null default false,
  created_by text not null default private.actor(),
  updated_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (url is not null or file_path is not null),
  check (section <> 'module' or module is not null),
  check (status <> 'scheduled' or publish_at is not null)
);
create index if not exists materials_program on public.materials (program, section, module, sort) where not archived;

alter table public.materials enable row level security;
drop policy if exists "read materials" on public.materials;
create policy "read materials" on public.materials for select to authenticated using ((select private.perm('training')) >= 1);
drop policy if exists "add materials" on public.materials;
create policy "add materials" on public.materials for insert to authenticated with check ((select private.perm('training')) = 2);
drop policy if exists "change materials" on public.materials;
create policy "change materials" on public.materials for update to authenticated using ((select private.perm('training')) = 2) with check ((select private.perm('training')) = 2);
drop policy if exists "remove materials" on public.materials;
create policy "remove materials" on public.materials for delete to authenticated using ((select private.perm('training')) = 2);

-- Who changed it and when; log publishing and removal.
create or replace function private.touch_material() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    new.updated_at := now(); new.updated_by := private.actor();
    if new.status is distinct from old.status or new.archived is distinct from old.archived then
      insert into public.activity_log (user_email, action, details)
      values (private.actor(), case when new.archived and not old.archived then 'Material removed' when new.status = 'published' then 'Material published'
        when new.status = 'scheduled' then 'Material scheduled' else 'Material set to draft' end,
        new.title || coalesce(' · module ' || new.module, '') || case when new.status = 'scheduled' then ' · from ' || to_char(new.publish_at at time zone 'America/Los_Angeles', 'Mon DD, YYYY HH12:MI AM') else '' end);
    end if;
  end if;
  return new;
end $$;
drop trigger if exists materials_touch on public.materials;
create trigger materials_touch before update on public.materials for each row execute function private.touch_material();

-- Private file storage for uploaded materials (25 MB each).
insert into storage.buckets (id, name, public, file_size_limit)
values ('materials', 'materials', false, 26214400)
on conflict (id) do update set file_size_limit = excluded.file_size_limit, public = false;

drop policy if exists "staff read materials files" on storage.objects;
create policy "staff read materials files" on storage.objects
  for select to authenticated using (bucket_id = 'materials' and (select private.perm('training')) >= 1);
drop policy if exists "staff upload materials files" on storage.objects;
create policy "staff upload materials files" on storage.objects
  for insert to authenticated with check (bucket_id = 'materials' and (select private.perm('training')) = 2);
drop policy if exists "staff delete materials files" on storage.objects;
create policy "staff delete materials files" on storage.objects
  for delete to authenticated using (bucket_id = 'materials' and (select private.perm('training')) = 2);
