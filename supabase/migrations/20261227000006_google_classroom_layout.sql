-- Student Management > Google Classroom: the order of the class cards and which are pinned, one arrangement shared by all staff.
-- Only this list in strmera changes; Google Classroom itself is never touched. Ids are Google course ids. New classes, which are in
-- neither list, show first. Same people as the page itself: Training view sees it, Training edit changes it, never instructors.
create table if not exists public.google_classroom_layout (
  id int primary key default 1 check (id = 1),
  pinned text[] not null default '{}' check (cardinality(pinned) <= 1000),
  sort text[] not null default '{}' check (cardinality(sort) <= 1000),
  updated_by text,
  updated_at timestamptz not null default now()
);
insert into public.google_classroom_layout (id) values (1) on conflict (id) do nothing;
alter table public.google_classroom_layout enable row level security;
revoke all on public.google_classroom_layout from anon, authenticated;
grant select on public.google_classroom_layout to authenticated;
grant update (pinned, sort) on public.google_classroom_layout to authenticated;
drop policy if exists "read google_classroom_layout" on public.google_classroom_layout;
create policy "read google_classroom_layout" on public.google_classroom_layout for select to authenticated
  using ((select private.perm('training')) >= 1 and not (select private.is_instructor()));
drop policy if exists "change google_classroom_layout" on public.google_classroom_layout;
create policy "change google_classroom_layout" on public.google_classroom_layout for update to authenticated
  using ((select private.perm('training')) = 2 and not (select private.is_instructor()))
  with check ((select private.perm('training')) = 2 and not (select private.is_instructor()));

create or replace function private.stamp_google_classroom_layout() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_by := private.actor(); new.updated_at := now(); return new; end $$;
drop trigger if exists stamp_google_classroom_layout on public.google_classroom_layout;
create trigger stamp_google_classroom_layout before update on public.google_classroom_layout
  for each row execute function private.stamp_google_classroom_layout();
