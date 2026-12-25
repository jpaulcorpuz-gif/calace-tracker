-- Chat: honest receipts, Mark as unread and Leave group (Dec 24 2026 LMS follow-up, part 9).
--  * chat_members.seen_upto: the last message this person really had open on screen. "Seen" uses only this.
--    last_read stays what the unread badge counts from. Before, joining a chat set last_read to the newest message, so a
--    message showed "Seen" as soon as it was sent, and its receiver got no unread badge.
--  * chat_marks: "Mark as unread", readable only by the person who set it.
--  * chat_members.left_at: people who left a class group stay out, whatever their classes say, until staff add them back.
begin;
alter table public.chat_members add column if not exists seen_upto bigint not null default 0;
alter table public.chat_members add column if not exists left_at timestamptz;
-- Older receipts are kept only where the person read on after joining; the rest were never really seen, as far as we know.
update public.chat_members m set seen_upto = m.last_read
where m.seen_upto = 0 and m.last_read > coalesce((select max(x.id) from public.chat_messages x where x.conversation_id = m.conversation_id and x.created_at <= m.joined_at), 0);

create table if not exists public.chat_marks (
  conversation_id bigint not null references public.chat_conversations (id) on delete cascade,
  person_id bigint not null references public.chat_people (id) on delete cascade,
  marked boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key (conversation_id, person_id));
alter table public.chat_marks enable row level security;
revoke all on public.chat_marks from anon, authenticated;
grant select on public.chat_marks to authenticated;
drop policy if exists "read own chat marks" on public.chat_marks;
create policy "read own chat marks" on public.chat_marks for select to authenticated using (person_id = (select private.chat_me()));
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'chat_marks') then alter publication supabase_realtime add table public.chat_marks; end if;
end $$;
-- Your own row stays readable after you leave, so your other open windows hear about it.
drop policy if exists "read own chat membership" on public.chat_members;
create policy "read own chat membership" on public.chat_members for select to authenticated using (person_id = (select private.chat_me()));

CREATE OR REPLACE FUNCTION private.chat_access(p_conv bigint)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c public.chat_conversations; me bigint := private.chat_me(); em text := private.current_email();
begin
  if em = '' then return false; end if;
  select * into c from public.chat_conversations where id = p_conv;
  if c.id is null then return false; end if;
  if c.kind = 'dm' then return me is not null and me in (c.person_a, c.person_b); end if;
  if c.kind = 'support' then return (me is not null and me = c.person_a) or private.is_school_staff(); end if;
  if private.is_school_staff() then return true; end if;
  if exists (select 1 from public.chat_members m where m.conversation_id = p_conv and m.person_id = me and m.left_at is not null) then return false; end if;
  if private.is_instructor() then return private.class_ok(em, c.cohort_id, c.track); end if;
  return exists (
    select 1 from public.students s
    where lower(s.email) = em and not coalesce(s.withdrawn, false) and not coalesce(s.dropped, false)
      and ((s.cohort_id = c.cohort_id and private.chat_track(s.program, s.schedule) = c.track
            and exists (select 1 from public.payments p where p.student_id = s.id and p.status = 'confirmed' and p.amount > 0))
        or exists (select 1 from public.lms_members m where m.student_id = s.id and m.kind = 'student' and m.removed_at is null
                   and m.cohort_id = c.cohort_id and (m.track is null or m.track = c.track)))
      and (c.kind = 'cohort' or s.site_id = c.site_id));
end $function$;

-- Joining a group starts from now. In a direct or School Support chat everything is new to the person it's for.
CREATE OR REPLACE FUNCTION private.chat_join(p_conv bigint, p_person bigint)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  insert into public.chat_members (conversation_id, person_id, last_read)
  values (p_conv, p_person, case
    when exists (select 1 from public.chat_conversations c where c.id = p_conv and p_person in (c.person_a, c.person_b)) then 0
    else coalesce((select max(id) from public.chat_messages where conversation_id = p_conv), 0) end)
  on conflict do nothing
$function$;

-- Called only while the chat is open, on screen, in the window being used.
CREATE OR REPLACE FUNCTION public.chat_read(p_conv bigint, p_upto bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me bigint := private.chat_need_me(); t bigint;
begin
  if not private.chat_access(p_conv) then return; end if;
  perform private.chat_join(p_conv, me);
  t := least(p_upto, coalesce((select max(id) from public.chat_messages where conversation_id = p_conv), 0));
  update public.chat_members set last_read = greatest(last_read, t), seen_upto = greatest(seen_upto, t)
  where conversation_id = p_conv and person_id = me and left_at is null and (last_read < t or seen_upto < t);
  update public.chat_marks set marked = false, updated_at = now() where conversation_id = p_conv and person_id = me and marked;
end $function$;

CREATE OR REPLACE FUNCTION public.chat_send(p_conv bigint, p_body text, p_reply bigint DEFAULT NULL::bigint, p_sticker text DEFAULT NULL::text, p_forwarded boolean DEFAULT false)
 RETURNS chat_messages
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me bigint := private.chat_need_me(); c public.chat_conversations; b text := trim(coalesce(p_body, '')); r public.chat_messages; n int;
begin
  if not private.chat_access(p_conv) then raise exception 'You can''t post in this conversation.'; end if;
  select * into c from public.chat_conversations where id = p_conv;
  if exists (select 1 from public.chat_members where conversation_id = p_conv and person_id = me and left_at is not null) then raise exception 'You left this group. Rejoin it to post.'; end if;
  if c.locked and not private.is_staff() then raise exception 'Only staff can post in this group right now.'; end if;
  if p_sticker is not null and p_sticker not in ('future_cna', 'quiz_passed', 'great_job', 'calace_proud', 'thank_you', 'see_you') then raise exception 'Unknown sticker.'; end if;
  if b = '' and p_sticker is null then raise exception 'Type a message first.'; end if;
  if char_length(b) > 4000 then raise exception 'That message is too long (4,000 characters at most).'; end if;
  select count(*) into n from public.chat_messages where sender_id = me and created_at > now() - interval '1 minute';
  if n >= 20 then raise exception 'You''re sending messages very fast. Wait a moment and try again.'; end if;
  if p_reply is not null and not exists (select 1 from public.chat_messages where id = p_reply and conversation_id = p_conv) then p_reply := null; end if;
  perform private.chat_join(p_conv, me);
  insert into public.chat_messages (conversation_id, sender_id, body, sticker, reply_to, forwarded) values (p_conv, me, b, p_sticker, p_reply, coalesce(p_forwarded, false)) returning * into r;
  update public.chat_conversations set last_at = r.created_at, last_sender = me,
    last_text = case when p_sticker is not null then 'Sticker' else left(b, 140) end where id = p_conv;
  if not coalesce(p_forwarded, false) then update public.chat_members set last_read = r.id where conversation_id = p_conv and person_id = me; end if;   -- forwarding here doesn't mean it was opened
  -- The other person in a direct message is a member from the start.
  if c.kind = 'dm' then perform private.chat_join(p_conv, case when c.person_a = me then c.person_b else c.person_a end); end if;
  return r;
end $function$;

CREATE OR REPLACE FUNCTION public.chat_send_files(p_conv bigint, p_body text DEFAULT ''::text, p_files jsonb DEFAULT '[]'::jsonb, p_reply bigint DEFAULT NULL::bigint, p_forward bigint DEFAULT NULL::bigint)
 RETURNS chat_messages
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me bigint := private.chat_need_me(); c public.chat_conversations; b text := trim(coalesce(p_body, '')); r public.chat_messages; src public.chat_messages; f jsonb; o record; out jsonb := '[]'::jsonb; nm text; ext text; n int; pics int;
begin
  if not private.messages_on() then raise exception 'Photos and files in Chat aren''t available yet.'; end if;
  if not private.chat_access(p_conv) then raise exception 'You can''t post in this conversation.'; end if;
  select * into c from public.chat_conversations where id = p_conv;
  if exists (select 1 from public.chat_members where conversation_id = p_conv and person_id = me and left_at is not null) then raise exception 'You left this group. Rejoin it to post.'; end if;
  if c.locked and not private.is_staff() then raise exception 'Only staff can post in this group right now.'; end if;
  if char_length(b) > 4000 then raise exception 'That message is too long (4,000 characters at most).'; end if;
  select count(*) into n from public.chat_messages where sender_id = me and created_at > now() - interval '1 minute';
  if n >= 20 then raise exception 'You''re sending messages very fast. Wait a moment and try again.'; end if;
  if p_forward is not null then
    select * into src from public.chat_messages where id = p_forward;
    if src.id is null or src.deleted_at is not null or src.files is null or not private.chat_access(src.conversation_id) then raise exception 'That message isn''t there any more.'; end if;
    out := src.files; b := src.body; p_reply := null;
  else
    if p_files is null or jsonb_typeof(p_files) <> 'array' or jsonb_array_length(p_files) = 0 then raise exception 'Choose a photo or file first.'; end if;
    if jsonb_array_length(p_files) > 5 then raise exception 'Send up to 5 files at a time.'; end if;
    for f in select * from jsonb_array_elements(p_files) loop
      select x.name, x.metadata into o from storage.objects x where x.bucket_id = 'chat-files' and x.name = f ->> 'path' and x.owner_id = (select auth.uid())::text and split_part(x.name, '/', 1) = p_conv::text;
      if o.name is null or private.chat_file_used(o.name) or out @> jsonb_build_array(jsonb_build_object('path', o.name)) then raise exception 'That file didn''t upload. Try again.'; end if;
      ext := substring(o.name from '\.([a-z]+)$');
      nm := left(trim(regexp_replace(coalesce(f ->> 'name', ''), '[[:cntrl:]/\\<>"]', '', 'g')), 120);
      if nm = '' then nm := 'File'; end if;
      if lower(nm) not like '%.' || ext then nm := nm || '.' || ext; end if;
      out := out || jsonb_build_array(jsonb_build_object('path', o.name, 'name', nm, 'type', coalesce(o.metadata ->> 'mimetype', ''), 'size', coalesce((o.metadata ->> 'size')::bigint, 0)));
    end loop;
  end if;
  if p_reply is not null and not exists (select 1 from public.chat_messages where id = p_reply and conversation_id = p_conv) then p_reply := null; end if;
  select count(*) into pics from jsonb_array_elements(out) e where e ->> 'type' like 'image/%';
  perform private.chat_join(p_conv, me);
  insert into public.chat_messages (conversation_id, sender_id, body, reply_to, forwarded, files) values (p_conv, me, b, p_reply, p_forward is not null, out) returning * into r;
  update public.chat_conversations set last_at = r.created_at, last_sender = me, last_text = case when b <> '' then left(b, 140)
    when pics = jsonb_array_length(out) then case when pics = 1 then 'Photo' else pics || ' photos' end when jsonb_array_length(out) = 1 then out -> 0 ->> 'name' else jsonb_array_length(out) || ' files' end where id = p_conv;
  if not (p_forward is not null) then update public.chat_members set last_read = r.id where conversation_id = p_conv and person_id = me; end if;   -- forwarding here doesn't mean it was opened
  if c.kind = 'dm' then perform private.chat_join(p_conv, case when c.person_a = me then c.person_b else c.person_a end); end if;
  return r;
end $function$;

CREATE OR REPLACE FUNCTION public.chat_inbox()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me bigint := private.chat_need_me(); staff boolean := private.is_staff(); out jsonb;
begin
  perform private.chat_groups();
  if not staff then
    -- Join the student's groups, and make sure they have a School Support thread.
    perform private.chat_join(c.id, me) from public.chat_conversations c where c.kind in ('cohort', 'clinical') and private.chat_access(c.id);
    insert into public.chat_conversations (kind, person_a, title) values ('support', me, 'School Support') on conflict do nothing;
    perform private.chat_join(c.id, me) from public.chat_conversations c where c.kind = 'support' and c.person_a = me;
  end if;
  select coalesce(jsonb_agg(x order by x->>'last_at' desc), '[]'::jsonb) into out from (
    select jsonb_build_object(
      'id', c.id, 'kind', c.kind, 'room', c.room, 'locked', c.locked, 'cohort_id', c.cohort_id, 'track', c.track, 'site_id', c.site_id,
      'title', case when c.kind = 'dm' then (select p.name from public.chat_people p where p.id = case when c.person_a = me then c.person_b else c.person_a end)
                    when c.kind = 'support' and staff then 'Support · ' || (select p.name from public.chat_people p where p.id = c.person_a)
                    else c.title end,
      'other', case when c.kind = 'dm' then (select jsonb_build_object('id', p.id, 'kind', p.kind) from public.chat_people p where p.id = case when c.person_a = me then c.person_b else c.person_a end) end,
      'last_at', c.last_at, 'last_text', c.last_text,
      'last_sender', (select p.name from public.chat_people p where p.id = c.last_sender),
      'joined', m.person_id is not null, 'left', m.left_at is not null, 'marked', coalesce(k.marked, false), 'muted', coalesce(m.muted, false), 'last_read', coalesce(m.last_read, 0),
      'has_messages', c.last_sender is not null,
      'unread', case when m.left_at is not null then 0 else greatest(coalesce(k.marked, false)::int, case
        when m.person_id is not null then (select count(*) from public.chat_messages x where x.conversation_id = c.id and x.id > m.last_read and x.sender_id <> me and x.deleted_at is null)
        when c.kind = 'support' then (select count(*) from public.chat_messages x where x.conversation_id = c.id and x.sender_id = c.person_a and x.deleted_at is null
                                      and x.id > coalesce((select max(y.id) from public.chat_messages y join public.chat_people q on q.id = y.sender_id where y.conversation_id = c.id and q.kind = 'staff'), 0))
        else 0 end) end) as x
    from public.chat_conversations c
    left join public.chat_members m on m.conversation_id = c.id and m.person_id = me
    left join public.chat_marks k on k.conversation_id = c.id and k.person_id = me
    where case c.kind when 'dm' then me in (c.person_a, c.person_b)
                      when 'support' then (staff and not private.is_instructor() and c.last_sender is not null) or c.person_a = me
                      else private.chat_access(c.id) end) t(x);
  return out;
end $function$;

CREATE OR REPLACE FUNCTION public.chat_open(p_conv bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me bigint := private.chat_need_me(); c public.chat_conversations; people jsonb;
begin
  if not private.chat_access(p_conv) then raise exception 'You can''t open this conversation.'; end if;
  select * into c from public.chat_conversations where id = p_conv;
  perform private.chat_join(p_conv, me);
  -- Everyone who can be in it now, plus anyone who has written in it.
  with roster as (
    select p.id, trim(s.first_name || ' ' || s.last_name) as name, 'student' as kind
    from public.students s left join public.chat_people p on p.email = lower(s.email)
    where c.kind in ('cohort', 'clinical') and not coalesce(s.withdrawn, false) and not coalesce(s.dropped, false)
      and ((s.cohort_id = c.cohort_id and private.chat_track(s.program, s.schedule) = c.track
            and exists (select 1 from public.payments x where x.student_id = s.id and x.status = 'confirmed' and x.amount > 0))
        or exists (select 1 from public.lms_members m where m.student_id = s.id and m.kind = 'student' and m.removed_at is null and m.cohort_id = c.cohort_id and (m.track is null or m.track = c.track)))
      and (c.kind = 'cohort' or s.site_id = c.site_id)
    union
    select p.id, p.name, p.kind from public.chat_people p
    where p.id in (select sender_id from public.chat_messages where conversation_id = p_conv)
       or p.id in (select person_id from public.chat_members where conversation_id = p_conv)
       or p.id in (c.person_a, c.person_b))
  select coalesce(jsonb_agg(distinct jsonb_build_object('id', r.id, 'name', r.name, 'kind', r.kind,
           'last_read', (select m.seen_upto from public.chat_members m where m.conversation_id = p_conv and m.person_id = r.id),   -- the last message they had on screen
           'left', exists (select 1 from public.chat_members m where m.conversation_id = p_conv and m.person_id = r.id and m.left_at is not null))), '[]'::jsonb)
    into people from roster r;
  return jsonb_build_object('id', c.id, 'kind', c.kind, 'room', c.room, 'locked', c.locked, 'me', me, 'people', people,
    'last_read', (select last_read from public.chat_members where conversation_id = p_conv and person_id = me),
    'seen', (select seen_upto from public.chat_members where conversation_id = p_conv and person_id = me),
    'left', exists (select 1 from public.chat_members where conversation_id = p_conv and person_id = me and left_at is not null));
end $function$;

create or replace function public.chat_unread(p_conv bigint) returns void language plpgsql security definer set search_path = '' as $$
declare me bigint := private.chat_need_me();
begin
  if not private.chat_access(p_conv) then raise exception 'You can''t open this conversation.'; end if;
  perform private.chat_join(p_conv, me);
  insert into public.chat_marks (conversation_id, person_id) values (p_conv, me) on conflict (conversation_id, person_id) do update set marked = true, updated_at = now();
end $$;

-- Leaving changes nothing about the class: not enrollment, not assignments, not what others see.
create or replace function public.chat_leave(p_conv bigint) returns void language plpgsql security definer set search_path = '' as $$
declare me bigint := private.chat_need_me(); c public.chat_conversations;
begin
  if not private.chat_access(p_conv) then raise exception 'You can''t open this conversation.'; end if;
  select * into c from public.chat_conversations where id = p_conv;
  if c.kind not in ('cohort', 'clinical') then raise exception 'Only group chats can be left.'; end if;
  perform private.chat_join(p_conv, me);
  update public.chat_members set left_at = now() where conversation_id = p_conv and person_id = me and left_at is null;
  if not found then return; end if;
  update public.chat_marks set marked = false, updated_at = now() where conversation_id = p_conv and person_id = me and marked;
  -- A new room for typing and online dots, which only members are told about.
  update public.chat_conversations set room = gen_random_uuid() where id = p_conv;
  insert into public.activity_log (user_email, action, details) values (private.current_email(), 'Left a chat group', c.title);
end $$;

-- Staff add someone back (or rejoin themselves).
create or replace function public.chat_add_back(p_conv bigint, p_person bigint) returns void language plpgsql security definer set search_path = '' as $$
declare me bigint := private.chat_need_me(); c public.chat_conversations; nm text;
begin
  if not private.is_school_staff() then raise exception 'Only staff can add someone back.'; end if;
  select * into c from public.chat_conversations where id = p_conv;
  select name into nm from public.chat_people where id = p_person;
  update public.chat_members set left_at = null, last_read = coalesce((select max(id) from public.chat_messages where conversation_id = p_conv), 0)
  where conversation_id = p_conv and person_id = p_person and left_at is not null;
  if not found then return; end if;
  update public.chat_conversations set room = gen_random_uuid() where id = p_conv;
  insert into public.activity_log (user_email, action, details) values (private.current_email(), 'Added back to a chat group', c.title || ' · ' || nm);
end $$;
revoke all on function public.chat_unread(bigint), public.chat_leave(bigint), public.chat_add_back(bigint, bigint) from public, anon;
grant execute on function public.chat_unread(bigint), public.chat_leave(bigint), public.chat_add_back(bigint, bigint) to authenticated, service_role;
commit;
notify pgrst, 'reload schema';
