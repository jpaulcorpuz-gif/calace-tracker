-- LMS v2 Part 3: the Class Feed.
--  * lms_feed: one row per post, announcement or comment in a classroom's feed.
--    A post or announcement has no post_id. A comment points at its post (post_id) and, when it is a reply,
--    at the comment it answers (reply_to).
--  * Posts can carry links (Google Drive, YouTube, web) and uploaded files (private "materials" bucket,
--    lms/feed/c<classroom>/...). Comments can carry photos and one sticker or GIF (media, e.g. "gif:wow").
--  * Only the author edits the text. Staff with Attendance & exams edit access can remove anything (moderation).
--    Nothing is hard-deleted: a removed entry keeps its place and shows "removed", so replies still make sense.
--  * Students post later through the Student Portal (part 7), via the server, as author_kind 'student'.
-- Reading: "Attendance & exams" (training) view. Posting and changing: training edit. Safe to run more than once.

create table if not exists public.lms_feed (
  id bigint generated always as identity primary key,
  classroom_id bigint not null references public.lms_classrooms (id) on delete cascade,
  post_id bigint references public.lms_feed (id) on delete cascade,
  reply_to bigint references public.lms_feed (id) on delete cascade,
  kind text not null default 'post' check (kind in ('post', 'announcement', 'comment')),
  body text not null default '' check (length(body) <= 10000),
  links jsonb not null default '[]'::jsonb check (jsonb_typeof(links) = 'array' and jsonb_array_length(links) <= 10),
  files jsonb not null default '[]'::jsonb check (jsonb_typeof(files) = 'array' and jsonb_array_length(files) <= 10),
  media text check (media ~ '^(sticker|gif):[a-z0-9-]{1,40}$'),
  pinned boolean not null default false,
  author_kind text not null default 'staff' check (author_kind in ('staff', 'student')),
  author_email text not null default private.actor(),
  author_name text not null default '',
  author_student_id uuid references public.students (id) on delete set null,
  edited_at timestamptz,
  removed_at timestamptz,
  removed_by text,
  created_at timestamptz not null default now(),
  check ((kind = 'comment') = (post_id is not null)),
  check (reply_to is null or kind = 'comment'),
  check (not pinned or kind = 'announcement'),
  check (removed_at is not null or length(trim(body)) > 0 or jsonb_array_length(links) > 0 or jsonb_array_length(files) > 0 or media is not null)
);
create index if not exists lms_feed_room on public.lms_feed (classroom_id, created_at desc) where post_id is null;
create index if not exists lms_feed_post on public.lms_feed (post_id, created_at) where post_id is not null;

-- Who wrote it comes from the sign-in, not the browser. Only the author edits the words; moderators only remove.
create or replace function private.guard_lms_feed() returns trigger
language plpgsql security definer set search_path = '' as $$
declare me text := private.actor(); p record;
begin
  if tg_op = 'INSERT' then
    if (select private.is_staff()) then
      new.author_kind := 'staff'; new.author_email := me; new.author_student_id := null;
      new.author_name := coalesce((select nullif(trim(s.full_name), '') from public.staff s where s.email = me), me);
    end if;
    new.edited_at := null; new.removed_at := null; new.removed_by := null; new.created_at := now();
    if new.post_id is not null then
      select * into p from public.lms_feed where id = new.post_id;
      if p.id is null or p.post_id is not null then raise exception 'That post no longer exists.'; end if;
      if p.removed_at is not null then raise exception 'That post was removed, so it can''t take new comments.'; end if;
      new.classroom_id := p.classroom_id;
      if new.reply_to is not null and not exists (select 1 from public.lms_feed c where c.id = new.reply_to and c.post_id = new.post_id and c.removed_at is null) then
        raise exception 'That comment no longer exists.';
      end if;
    end if;
    return new;
  end if;
  -- UPDATE
  if new.classroom_id <> old.classroom_id or new.post_id is distinct from old.post_id or new.reply_to is distinct from old.reply_to
     or new.kind <> old.kind or new.author_kind <> old.author_kind or new.author_email <> old.author_email
     or new.author_student_id is distinct from old.author_student_id or new.created_at <> old.created_at then
    raise exception 'Only the words, attachments, pin and removal can change.';
  end if;
  if old.removed_at is not null and new.removed_at is not null and (new.body, new.links, new.files, new.media, new.pinned) is distinct from (old.body, old.links, old.files, old.media, old.pinned) then
    raise exception 'This was removed and can''t be changed.';
  end if;
  if (new.body, new.links, new.files, new.media) is distinct from (old.body, old.links, old.files, old.media) then
    if old.author_email <> me then raise exception 'Only the person who wrote it can edit it.'; end if;
    new.edited_at := now();
  end if;
  if new.removed_at is not null and old.removed_at is null then new.removed_at := now(); new.removed_by := me; new.pinned := false;
  elsif new.removed_at is null and old.removed_at is not null then new.removed_by := null;
  end if;
  return new;
end $$;
drop trigger if exists lms_feed_guard on public.lms_feed;
create trigger lms_feed_guard before insert or update on public.lms_feed for each row execute function private.guard_lms_feed();

-- Log announcements, pins and removals in the Logs page (ordinary posts and comments aren't logged).
create or replace function private.log_lms_feed() returns trigger
language plpgsql security definer set search_path = '' as $$
declare room text := (select name from public.lms_classrooms where id = new.classroom_id); what text;
begin
  if tg_op = 'INSERT' then
    if new.kind <> 'announcement' then return null; end if; what := 'LMS announcement posted';
  elsif new.removed_at is not null and old.removed_at is null then
    what := 'LMS ' || case new.kind when 'comment' then 'comment' when 'announcement' then 'announcement' else 'post' end || ' removed'
      || case when new.author_email <> new.removed_by then ' (by a moderator, written by ' || new.author_name || ')' else '' end;
  elsif new.removed_at is null and old.removed_at is not null then what := 'LMS feed entry restored';
  elsif new.pinned <> old.pinned then what := case when new.pinned then 'LMS announcement pinned' else 'LMS announcement unpinned' end;
  else return null;
  end if;
  insert into public.activity_log (user_email, action, details) values (private.actor(), what, room || ' · ' || left(regexp_replace(new.body, '\s+', ' ', 'g'), 120));
  return null;
end $$;
drop trigger if exists lms_feed_log on public.lms_feed;
create trigger lms_feed_log after insert or update on public.lms_feed for each row execute function private.log_lms_feed();

alter table public.lms_feed enable row level security;
drop policy if exists "read lms_feed" on public.lms_feed;
create policy "read lms_feed" on public.lms_feed for select to authenticated using ((select private.perm('training')) >= 1);
drop policy if exists "add lms_feed" on public.lms_feed;
create policy "add lms_feed" on public.lms_feed for insert to authenticated with check ((select private.perm('training')) = 2);
drop policy if exists "change lms_feed" on public.lms_feed;
create policy "change lms_feed" on public.lms_feed for update to authenticated using ((select private.perm('training')) = 2) with check ((select private.perm('training')) = 2);
-- (no delete policy: removing is a status, so threads keep their shape)
