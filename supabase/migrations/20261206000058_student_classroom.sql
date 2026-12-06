-- LMS v2 Part 7: the classroom in the Student Portal.
--  * settings 'lms_v2' = {"students": false, "preview": []}: students see their classroom only once "students" is true.
--    Before that, only the student emails in "preview" see it (to test with real accounts). Admins change it in the tracker.
--  * Students post and comment in the Class Feed through the "student" function (server side, as author_kind 'student').
--    The function checks the student owns what they edit or remove, so the feed guard trusts the server for those rows.
-- Safe to run more than once.

insert into public.settings (key, value) values ('lms_v2', '{"students": false, "preview": []}'::jsonb) on conflict (key) do nothing;

create or replace function private.guard_lms_feed() returns trigger
language plpgsql security definer set search_path = '' as $$
declare me text := private.actor(); srv boolean := private.actor() = 'system'; p record;
begin
  if tg_op = 'INSERT' then
    if (select private.is_staff()) then
      new.author_kind := 'staff'; new.author_email := me; new.author_student_id := null;
      new.author_name := coalesce((select nullif(trim(s.full_name), '') from public.staff s where s.email = me), me);
    elsif not srv or new.author_kind <> 'student' or new.author_student_id is null then
      raise exception 'Only staff and the student server can post here.';
    end if;
    new.edited_at := null; new.removed_at := null; new.removed_by := null; new.created_at := now();
    if new.author_kind = 'student' and (new.kind <> 'post' and new.kind <> 'comment' or new.pinned) then raise exception 'Students write posts and comments only.'; end if;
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
    if not srv and old.author_email <> me then raise exception 'Only the person who wrote it can edit it.'; end if;
    new.edited_at := now();
  end if;
  if new.removed_at is not null and old.removed_at is null then
    new.removed_at := now(); new.removed_by := case when srv then old.author_email else me end; new.pinned := false;
  elsif new.removed_at is null and old.removed_at is not null then new.removed_by := null;
  end if;
  return new;
end $$;
