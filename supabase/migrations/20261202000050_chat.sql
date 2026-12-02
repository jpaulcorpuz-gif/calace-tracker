-- Chat (LMS Part 8): live messaging between students and staff, in the Student Portal and the tracker.
--  * Conversations: one group per start date and schedule ("cohort"), one per start date, schedule and clinical facility
--    ("clinical"), direct messages between any two people ("dm"), and each student's "School Support" thread with staff.
--  * Who can see what is decided here, in the database:
--      - groups: the paid, active students of that start date (and clinical facility), students added by hand in
--        LMS > Members, and staff;
--      - School Support: that student and staff;
--      - direct messages: only the two people in them (staff can't read other people's direct messages; a reported
--        message is copied into the report).
--  * Text only for now: messages, emoji, "stickers" (styled text, no images), reactions, replies, forwarding,
--    edit and unsend, pins, read receipts. Typing and online dots use Realtime channels and aren't stored.
--  * Staff can lock a group so only staff can post, remove any message in a group or School Support, and handle reports.
--    Edits, unsends and removals keep the earlier text in chat_history (admins only).
--  * Everything changes through the chat_* functions below; the tables are read-only to signed-in users (and Realtime).
-- Safe to run more than once.

-- ---------------------------------------------------------------- tables
create table if not exists public.chat_people (
  id bigint generated always as identity primary key,
  email text not null unique,
  kind text not null check (kind in ('staff', 'student')),
  name text not null,
  updated_at timestamptz not null default now()
);
create table if not exists public.chat_conversations (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('cohort', 'clinical', 'dm', 'support')),
  room uuid not null default gen_random_uuid(),          -- the typing / online channel; only people in the conversation see it
  cohort_id bigint references public.cohorts (id) on delete cascade,
  track text check (track in ('weekday', 'weekend', 'in_person')),
  site_id bigint references public.sites (id) on delete cascade,
  person_a bigint references public.chat_people (id) on delete cascade,   -- dm: the lower id; support: the student
  person_b bigint references public.chat_people (id) on delete cascade,   -- dm: the higher id
  title text,
  locked boolean not null default false,
  locked_by text,
  last_at timestamptz not null default now(),
  last_text text,
  last_sender bigint,
  created_at timestamptz not null default now()
);
create unique index if not exists chat_conv_cohort on public.chat_conversations (cohort_id, track) where kind = 'cohort';
create unique index if not exists chat_conv_clinical on public.chat_conversations (cohort_id, track, site_id) where kind = 'clinical';
create unique index if not exists chat_conv_dm on public.chat_conversations (person_a, person_b) where kind = 'dm';
create unique index if not exists chat_conv_support on public.chat_conversations (person_a) where kind = 'support';

create table if not exists public.chat_members (
  conversation_id bigint not null references public.chat_conversations (id) on delete cascade,
  person_id bigint not null references public.chat_people (id) on delete cascade,
  last_read bigint not null default 0,
  muted boolean not null default false,
  joined_at timestamptz not null default now(),
  primary key (conversation_id, person_id)
);
create index if not exists chat_members_person on public.chat_members (person_id);

create table if not exists public.chat_messages (
  id bigint generated always as identity primary key,
  conversation_id bigint not null references public.chat_conversations (id) on delete cascade,
  sender_id bigint not null references public.chat_people (id),
  body text not null default '' check (char_length(body) <= 4000),
  sticker text,
  reply_to bigint references public.chat_messages (id) on delete set null,
  forwarded boolean not null default false,
  reactions jsonb not null default '{}'::jsonb,          -- {"👍": [person ids]}
  created_at timestamptz not null default now(),
  edited_at timestamptz,
  deleted_at timestamptz,
  deleted_by text,
  pinned_at timestamptz,
  pinned_by text
);
create index if not exists chat_messages_conv on public.chat_messages (conversation_id, id desc);

create table if not exists public.chat_history (
  id bigint generated always as identity primary key,
  message_id bigint not null references public.chat_messages (id) on delete cascade,
  action text not null check (action in ('edit', 'unsend', 'remove')),
  body text,
  reason text,
  by_email text not null,
  at timestamptz not null default now()
);
create table if not exists public.chat_reports (
  id bigint generated always as identity primary key,
  message_id bigint not null references public.chat_messages (id) on delete cascade,
  conversation_id bigint not null references public.chat_conversations (id) on delete cascade,
  reporter_id bigint not null references public.chat_people (id),
  sender_id bigint not null references public.chat_people (id),
  body text,                                             -- the message as it was when reported
  reason text not null,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by text,
  resolution text check (resolution in ('removed', 'dismissed'))
);

alter table public.chat_people enable row level security;
alter table public.chat_conversations enable row level security;
alter table public.chat_members enable row level security;
alter table public.chat_messages enable row level security;
alter table public.chat_history enable row level security;
alter table public.chat_reports enable row level security;

-- ---------------------------------------------------------------- who is asking
create or replace function private.chat_me() returns bigint
language sql stable security definer set search_path = '' as $$
  select id from public.chat_people where email = private.current_email()
$$;
-- The track a student's class days are on (same rule as the tracker).
create or replace function private.chat_track(p_program text, p_schedule text) returns text
language sql immutable set search_path = '' as $$
  select case when p_program = 'in_person' then 'in_person' when p_schedule = 'weekend' then 'weekend' else 'weekday' end
$$;
-- Can the signed-in person see this conversation?
create or replace function private.chat_access(p_conv bigint) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare c public.chat_conversations; me bigint := private.chat_me(); em text := private.current_email();
begin
  if em = '' then return false; end if;
  select * into c from public.chat_conversations where id = p_conv;
  if c.id is null then return false; end if;
  if c.kind = 'dm' then return me is not null and me in (c.person_a, c.person_b); end if;
  if c.kind = 'support' then return (me is not null and me = c.person_a) or private.is_staff(); end if;
  if private.is_staff() then return true; end if;
  return exists (
    select 1 from public.students s
    where lower(s.email) = em and not coalesce(s.withdrawn, false) and not coalesce(s.dropped, false)
      and ((s.cohort_id = c.cohort_id and private.chat_track(s.program, s.schedule) = c.track
            and exists (select 1 from public.payments p where p.student_id = s.id and p.status = 'confirmed' and p.amount > 0))
        or exists (select 1 from public.lms_members m where m.student_id = s.id and m.kind = 'student' and m.removed_at is null
                   and m.cohort_id = c.cohort_id and (m.track is null or m.track = c.track)))
      and (c.kind = 'cohort' or s.site_id = c.site_id));
end $$;
grant execute on function private.chat_me(), private.chat_access(bigint) to authenticated;

-- ---------------------------------------------------------------- read access (writes only through the functions below)
drop policy if exists "read chat people" on public.chat_people;
create policy "read chat people" on public.chat_people for select to authenticated using (email = (select private.current_email()) or (select private.is_staff()));
drop policy if exists "read chat conversations" on public.chat_conversations;
create policy "read chat conversations" on public.chat_conversations for select to authenticated using ((select private.chat_access(id)));
drop policy if exists "read chat members" on public.chat_members;
create policy "read chat members" on public.chat_members for select to authenticated using ((select private.chat_access(conversation_id)));
drop policy if exists "read chat messages" on public.chat_messages;
create policy "read chat messages" on public.chat_messages for select to authenticated using ((select private.chat_access(conversation_id)));
drop policy if exists "read chat history" on public.chat_history;
create policy "read chat history" on public.chat_history for select to authenticated using ((select private.is_admin()));
drop policy if exists "read chat reports" on public.chat_reports;
create policy "read chat reports" on public.chat_reports for select to authenticated using ((select private.is_staff()));

-- ---------------------------------------------------------------- helpers
create or replace function private.chat_need_me() returns bigint
language plpgsql stable security definer set search_path = '' as $$
declare me bigint := private.chat_me();
begin
  if me is null then raise exception 'Open Chat again to sign in to it.'; end if;
  return me;
end $$;
create or replace function private.chat_join(p_conv bigint, p_person bigint) returns void
language sql security definer set search_path = '' as $$
  insert into public.chat_members (conversation_id, person_id, last_read)
  values (p_conv, p_person, coalesce((select max(id) from public.chat_messages where conversation_id = p_conv), 0))
  on conflict do nothing
$$;
-- Start-date and clinical groups for every running or recent start date that has paid students.
create or replace function private.chat_groups() returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.chat_conversations (kind, cohort_id, track, title)
  select distinct 'cohort', s.cohort_id, private.chat_track(s.program, s.schedule),
    case when s.program = 'in_person' then 'CNA In-Person' else 'CNA Hybrid' end || ' · ' || to_char(c.start_date, 'Mon FMDD, YYYY')
      || case when s.program = 'in_person' then '' when s.schedule = 'weekend' then ' · Weekend' else ' · Weekday' end
  from public.students s join public.cohorts c on c.id = s.cohort_id
  where not coalesce(s.withdrawn, false) and not coalesce(s.dropped, false)
    and coalesce(greatest(c.weekday_end, c.weekend_end), c.start_date + 60) >= current_date - 60
    and exists (select 1 from public.payments p where p.student_id = s.id and p.status = 'confirmed' and p.amount > 0)
  on conflict do nothing;
  insert into public.chat_conversations (kind, cohort_id, track, site_id, title)
  select distinct 'clinical', s.cohort_id, private.chat_track(s.program, s.schedule), s.site_id,
    coalesce(nullif(t.short_name, ''), t.name) || ' · ' || to_char(c.start_date, 'Mon FMDD, YYYY')
      || case when s.program = 'in_person' then '' when s.schedule = 'weekend' then ' · Weekend' else ' · Weekday' end
  from public.students s join public.cohorts c on c.id = s.cohort_id join public.sites t on t.id = s.site_id
  where not coalesce(s.withdrawn, false) and not coalesce(s.dropped, false)
    and coalesce(greatest(c.weekday_end, c.weekend_end), c.start_date + 60) >= current_date - 60
    and exists (select 1 from public.payments p where p.student_id = s.id and p.status = 'confirmed' and p.amount > 0)
  on conflict do nothing;
end $$;

-- ---------------------------------------------------------------- the functions the apps call
-- Sign in to Chat: makes or refreshes the caller's chat identity. Returns { id, kind, name }.
create or replace function public.chat_hello() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare em text := private.current_email(); nm text; k text; me bigint;
begin
  if em = '' then raise exception 'Please sign in.'; end if;
  if private.is_staff() then select 'staff', coalesce(nullif(trim(full_name), ''), email) into k, nm from public.staff where email = em;
  else
    select 'student', trim(s.first_name || ' ' || s.last_name) into k, nm from public.students s
    where lower(s.email) = em and not coalesce(s.withdrawn, false) and not coalesce(s.dropped, false) order by s.created_at desc limit 1;
  end if;
  if k is null then raise exception 'Chat is for current students and staff.'; end if;
  insert into public.chat_people (email, kind, name) values (em, k, nm)
  on conflict (email) do update set kind = excluded.kind, name = excluded.name, updated_at = now() returning id into me;
  return jsonb_build_object('id', me, 'kind', k, 'name', nm);
end $$;

-- The caller's conversations, newest first, with unread counts.
create or replace function public.chat_inbox() returns jsonb
language plpgsql security definer set search_path = '' as $$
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
      'joined', m.person_id is not null, 'muted', coalesce(m.muted, false), 'last_read', coalesce(m.last_read, 0),
      'has_messages', c.last_sender is not null,
      'unread', case
        when m.person_id is not null then (select count(*) from public.chat_messages x where x.conversation_id = c.id and x.id > m.last_read and x.sender_id <> me and x.deleted_at is null)
        when c.kind = 'support' then (select count(*) from public.chat_messages x where x.conversation_id = c.id and x.sender_id = c.person_a and x.deleted_at is null
                                      and x.id > coalesce((select max(y.id) from public.chat_messages y join public.chat_people q on q.id = y.sender_id where y.conversation_id = c.id and q.kind = 'staff'), 0))
        else 0 end) as x
    from public.chat_conversations c
    left join public.chat_members m on m.conversation_id = c.id and m.person_id = me
    where case c.kind when 'dm' then me in (c.person_a, c.person_b)
                      when 'support' then (staff and c.last_sender is not null) or c.person_a = me
                      else private.chat_access(c.id) end) t(x);
  return out;
end $$;

-- Open a conversation: join it (staff join groups and support threads the first time they open them) and get its people.
create or replace function public.chat_open(p_conv bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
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
           'last_read', (select m.last_read from public.chat_members m where m.conversation_id = p_conv and m.person_id = r.id))), '[]'::jsonb)
    into people from roster r;
  return jsonb_build_object('id', c.id, 'kind', c.kind, 'room', c.room, 'locked', c.locked, 'me', me, 'people', people,
    'last_read', (select last_read from public.chat_members where conversation_id = p_conv and person_id = me));
end $$;

-- Send a message. Returns the new message.
create or replace function public.chat_send(p_conv bigint, p_body text, p_reply bigint default null, p_sticker text default null, p_forwarded boolean default false)
returns public.chat_messages language plpgsql security definer set search_path = '' as $$
declare me bigint := private.chat_need_me(); c public.chat_conversations; b text := trim(coalesce(p_body, '')); r public.chat_messages; n int;
begin
  if not private.chat_access(p_conv) then raise exception 'You can''t post in this conversation.'; end if;
  select * into c from public.chat_conversations where id = p_conv;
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
  update public.chat_members set last_read = r.id where conversation_id = p_conv and person_id = me;
  -- The other person in a direct message is a member from the start.
  if c.kind = 'dm' then perform private.chat_join(p_conv, case when c.person_a = me then c.person_b else c.person_a end); end if;
  return r;
end $$;

create or replace function public.chat_edit(p_msg bigint, p_body text) returns public.chat_messages
language plpgsql security definer set search_path = '' as $$
declare me bigint := private.chat_need_me(); m public.chat_messages; b text := trim(coalesce(p_body, ''));
begin
  select * into m from public.chat_messages where id = p_msg for update;
  if m.id is null or m.sender_id <> me then raise exception 'You can only edit your own messages.'; end if;
  if m.deleted_at is not null or m.sticker is not null then raise exception 'This message can''t be edited.'; end if;
  if m.created_at < now() - interval '24 hours' then raise exception 'Messages can be edited for 24 hours.'; end if;
  if b = '' then raise exception 'Type a message, or unsend it instead.'; end if;
  if char_length(b) > 4000 then raise exception 'That message is too long (4,000 characters at most).'; end if;
  if b = m.body then return m; end if;
  insert into public.chat_history (message_id, action, body, by_email) values (m.id, 'edit', m.body, private.current_email());
  update public.chat_messages set body = b, edited_at = now() where id = p_msg returning * into m;
  return m;
end $$;

-- Unsend your own message (anyone), or remove one as staff (groups and School Support), with a reason.
create or replace function public.chat_delete(p_msg bigint, p_reason text default null) returns public.chat_messages
language plpgsql security definer set search_path = '' as $$
declare me bigint := private.chat_need_me(); m public.chat_messages; c public.chat_conversations; own boolean; s public.chat_people;
begin
  select * into m from public.chat_messages where id = p_msg for update;
  if m.id is null or not private.chat_access(m.conversation_id) then raise exception 'That message isn''t there any more.'; end if;
  if m.deleted_at is not null then return m; end if;
  select * into c from public.chat_conversations where id = m.conversation_id;
  own := m.sender_id = me;
  if not own then
    if not private.is_staff() or c.kind = 'dm' then raise exception 'You can only unsend your own messages.'; end if;
    if coalesce(trim(p_reason), '') = '' then raise exception 'Add a reason for removing it.'; end if;
  end if;
  insert into public.chat_history (message_id, action, body, reason, by_email) values (m.id, case when own then 'unsend' else 'remove' end, m.body, nullif(trim(coalesce(p_reason, '')), ''), private.current_email());
  update public.chat_messages set body = '', sticker = null, reactions = '{}'::jsonb, pinned_at = null, pinned_by = null, deleted_at = now(), deleted_by = case when own then 'sender' else 'staff' end
  where id = p_msg returning * into m;
  if not own then
    select * into s from public.chat_people where id = m.sender_id;
    insert into public.activity_log (user_email, action, details) values (private.current_email(), 'Chat message removed', coalesce(c.title, c.kind) || ' · from ' || s.name || ' · ' || trim(p_reason));
  end if;
  return m;
end $$;

-- Add or take back a reaction. Returns the message.
create or replace function public.chat_react(p_msg bigint, p_emoji text) returns public.chat_messages
language plpgsql security definer set search_path = '' as $$
declare me bigint := private.chat_need_me(); m public.chat_messages; e text := trim(coalesce(p_emoji, '')); cur jsonb;
begin
  if e = '' or char_length(e) > 16 then raise exception 'Pick an emoji.'; end if;
  select * into m from public.chat_messages where id = p_msg for update;
  if m.id is null or m.deleted_at is not null or not private.chat_access(m.conversation_id) then raise exception 'That message isn''t there any more.'; end if;
  cur := coalesce(m.reactions -> e, '[]'::jsonb);
  if cur @> to_jsonb(me) then cur := (select coalesce(jsonb_agg(v), '[]'::jsonb) from jsonb_array_elements(cur) v where v <> to_jsonb(me));
  else
    if (select count(*) from jsonb_object_keys(m.reactions)) >= 20 and not m.reactions ? e then raise exception 'This message has enough reactions.'; end if;
    cur := cur || to_jsonb(me);
  end if;
  update public.chat_messages set reactions = case when jsonb_array_length(cur) = 0 then reactions - e else jsonb_set(reactions, array[e], cur) end
  where id = p_msg returning * into m;
  return m;
end $$;

-- Pin or unpin: staff in groups; either person in a direct message; the student or staff in School Support.
create or replace function public.chat_pin(p_msg bigint, p_on boolean) returns public.chat_messages
language plpgsql security definer set search_path = '' as $$
declare m public.chat_messages; c public.chat_conversations;
begin
  perform private.chat_need_me();
  select * into m from public.chat_messages where id = p_msg for update;
  if m.id is null or m.deleted_at is not null or not private.chat_access(m.conversation_id) then raise exception 'That message isn''t there any more.'; end if;
  select * into c from public.chat_conversations where id = m.conversation_id;
  if c.kind in ('cohort', 'clinical') and not private.is_staff() then raise exception 'Only staff can pin messages in groups.'; end if;
  update public.chat_messages set pinned_at = case when p_on then now() end, pinned_by = case when p_on then private.current_email() end where id = p_msg returning * into m;
  return m;
end $$;

create or replace function public.chat_read(p_conv bigint, p_upto bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare me bigint := private.chat_need_me();
begin
  if not private.chat_access(p_conv) then return; end if;
  perform private.chat_join(p_conv, me);
  update public.chat_members set last_read = greatest(last_read, least(p_upto, coalesce((select max(id) from public.chat_messages where conversation_id = p_conv), 0)))
  where conversation_id = p_conv and person_id = me and last_read < p_upto;
end $$;

create or replace function public.chat_mute(p_conv bigint, p_on boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare me bigint := private.chat_need_me();
begin
  if not private.chat_access(p_conv) then raise exception 'You can''t open this conversation.'; end if;
  perform private.chat_join(p_conv, me);
  update public.chat_members set muted = coalesce(p_on, false) where conversation_id = p_conv and person_id = me;
end $$;

create or replace function public.chat_lock(p_conv bigint, p_on boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare c public.chat_conversations;
begin
  if not private.is_staff() then raise exception 'Only staff can lock a group.'; end if;
  select * into c from public.chat_conversations where id = p_conv;
  if c.kind not in ('cohort', 'clinical') then raise exception 'Only groups can be locked.'; end if;
  update public.chat_conversations set locked = coalesce(p_on, false), locked_by = case when p_on then private.current_email() end where id = p_conv;
  insert into public.activity_log (user_email, action, details) values (private.current_email(), case when p_on then 'Chat group locked' else 'Chat group unlocked' end, c.title);
end $$;

create or replace function public.chat_report(p_msg bigint, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare me bigint := private.chat_need_me(); m public.chat_messages;
begin
  if coalesce(trim(p_reason), '') = '' then raise exception 'Say what''s wrong with it.'; end if;
  select * into m from public.chat_messages where id = p_msg;
  if m.id is null or not private.chat_access(m.conversation_id) then raise exception 'That message isn''t there any more.'; end if;
  if m.sender_id = me then raise exception 'You can unsend your own message instead.'; end if;
  if exists (select 1 from public.chat_reports where message_id = p_msg and reporter_id = me and resolved_at is null) then return; end if;
  insert into public.chat_reports (message_id, conversation_id, reporter_id, sender_id, body, reason) values (m.id, m.conversation_id, me, m.sender_id, m.body, left(trim(p_reason), 1000));
end $$;

create or replace function public.chat_resolve(p_report bigint, p_remove boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.chat_reports; c public.chat_conversations;
begin
  if not private.is_staff() then raise exception 'Only staff can handle reports.'; end if;
  select * into r from public.chat_reports where id = p_report for update;
  if r.id is null or r.resolved_at is not null then return; end if;
  if p_remove then
    select * into c from public.chat_conversations where id = r.conversation_id;
    if c.kind = 'dm' then
      -- Staff can't open other people's direct messages, so remove it here.
      insert into public.chat_history (message_id, action, body, reason, by_email) select id, 'remove', body, 'Reported: ' || r.reason, private.current_email() from public.chat_messages where id = r.message_id and deleted_at is null;
      update public.chat_messages set body = '', sticker = null, reactions = '{}'::jsonb, pinned_at = null, pinned_by = null, deleted_at = now(), deleted_by = 'staff' where id = r.message_id and deleted_at is null;
    else perform public.chat_delete(r.message_id, 'Reported: ' || r.reason);
    end if;
  end if;
  update public.chat_reports set resolved_at = now(), resolved_by = private.current_email(), resolution = case when p_remove then 'removed' else 'dismissed' end
  where message_id = r.message_id and resolved_at is null;
  insert into public.activity_log (user_email, action, details) values (private.current_email(), 'Chat report ' || case when p_remove then 'upheld, message removed' else 'dismissed' end, left(r.reason, 200));
end $$;

-- People the caller can start a direct message with: staff and current students (2+ letters of a name).
create or replace function public.chat_people_search(p_q text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare q text := '%' || lower(trim(coalesce(p_q, ''))) || '%'; em text := private.current_email(); out jsonb;
begin
  perform private.chat_need_me();
  if char_length(trim(coalesce(p_q, ''))) < 2 then return '[]'::jsonb; end if;
  select coalesce(jsonb_agg(x), '[]'::jsonb) into out from (
    select jsonb_build_object('key', md5(st.email), 'name', coalesce(nullif(trim(st.full_name), ''), st.email), 'kind', 'staff', 'label', 'Staff') as x
    from public.staff st where st.active and st.email <> em and lower(coalesce(st.full_name, st.email)) like q
    union all
    select jsonb_build_object('key', md5(lower(s.email)), 'name', trim(s.first_name || ' ' || s.last_name), 'kind', 'student',
      'label', 'Student' || coalesce(' · ' || case when s.program = 'in_person' then 'CNA In-Person' else 'CNA Hybrid' end || ' ' || to_char(c.start_date, 'Mon YYYY'), ''))
    from (select distinct on (lower(s.email)) s.* from public.students s
          where s.email is not null and lower(s.email) <> em and not coalesce(s.withdrawn, false) and not coalesce(s.dropped, false)
            and lower(s.first_name || ' ' || s.last_name) like q
            and lower(s.email) not in (select email from public.staff)
            and exists (select 1 from public.payments p where p.student_id = s.id and p.status = 'confirmed' and p.amount > 0)
          order by lower(s.email), s.created_at desc) s
    left join public.cohorts c on c.id = s.cohort_id
    where c.id is null or coalesce(greatest(c.weekday_end, c.weekend_end), c.start_date + 60) >= current_date - 180
    limit 25) t;
  return out;
end $$;

-- Open (or start) a direct message with someone from chat_people_search. Returns the conversation id.
create or replace function public.chat_dm(p_key text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare me bigint := private.chat_need_me(); em text; nm text; k text; other bigint; a bigint; b bigint; cid bigint;
begin
  select email, coalesce(nullif(trim(full_name), ''), email), 'staff' into em, nm, k from public.staff where active and md5(email) = p_key;
  if em is null then
    select lower(s.email), trim(s.first_name || ' ' || s.last_name), 'student' into em, nm, k from public.students s
    where s.email is not null and md5(lower(s.email)) = p_key and not coalesce(s.withdrawn, false) and not coalesce(s.dropped, false)
    order by s.created_at desc limit 1;
  end if;
  if em is null then raise exception 'That person isn''t available in Chat.'; end if;
  insert into public.chat_people (email, kind, name) values (em, k, nm) on conflict (email) do update set name = excluded.name returning id into other;
  if other = me then raise exception 'That''s you.'; end if;
  a := least(me, other); b := greatest(me, other);
  insert into public.chat_conversations (kind, person_a, person_b) values ('dm', a, b) on conflict do nothing;
  select id into cid from public.chat_conversations where kind = 'dm' and person_a = a and person_b = b;
  perform private.chat_join(cid, me);
  return cid;
end $$;

-- A staff member opens a student's School Support thread (from the student's name), making it if needed.
create or replace function public.chat_support_for(p_student uuid) returns bigint
language plpgsql security definer set search_path = '' as $$
declare em text; nm text; pid bigint; cid bigint;
begin
  if not private.is_staff() then raise exception 'Only staff can do this.'; end if;
  perform private.chat_need_me();
  select lower(email), trim(first_name || ' ' || last_name) into em, nm from public.students where id = p_student;
  if em is null then raise exception 'This student has no email address.'; end if;
  insert into public.chat_people (email, kind, name) values (em, 'student', nm) on conflict (email) do update set name = excluded.name returning id into pid;
  insert into public.chat_conversations (kind, person_a, title) values ('support', pid, 'School Support') on conflict do nothing;
  select id into cid from public.chat_conversations where kind = 'support' and person_a = pid;
  perform private.chat_join(cid, private.chat_me());
  return cid;
end $$;

do $$
declare f text;
begin
  foreach f in array array['chat_hello()', 'chat_inbox()', 'chat_open(bigint)', 'chat_send(bigint, text, bigint, text, boolean)', 'chat_edit(bigint, text)',
    'chat_delete(bigint, text)', 'chat_react(bigint, text)', 'chat_pin(bigint, boolean)', 'chat_read(bigint, bigint)', 'chat_mute(bigint, boolean)',
    'chat_lock(bigint, boolean)', 'chat_report(bigint, text)', 'chat_resolve(bigint, boolean)', 'chat_people_search(text)', 'chat_dm(text)', 'chat_support_for(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- Live updates in both apps.
do $$
declare t text;
begin
  foreach t in array array['chat_messages', 'chat_conversations', 'chat_members', 'chat_reports'] loop
    begin execute format('alter publication supabase_realtime add table public.%I', t); exception when duplicate_object then null; when undefined_object then null; end;
  end loop;
end $$;
