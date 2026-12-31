-- STOP by text: a student who replies STOP gets no more automatic texts; START brings them back.
-- Quo blocks its own keywords (STOP, STOPALL, UNSUBSCRIBE, CANCEL, END, QUIT) by itself but tells strmera nothing, and it ignores
-- "please stop" or "stop texting me". Here both are read from the incoming texts the comms webhook saves.
alter table public.students add column if not exists text_stopped_at timestamptz;   -- replied STOP; only START clears it

create or replace function private.text_stop_word(t text) returns text language sql immutable set search_path to '' as $f$
  with x as (select trim(regexp_replace(regexp_replace(lower(coalesce(t, '')), '[''’`]', '', 'g'), '[^a-z]+', ' ', 'g')) w)
  select case
    when w in ('start', 'unstop') then 'start'
    when w in ('cancel', 'end', 'quit') then 'stop'
    when w ~ '^(please |pls )?(stop|stop all|stopall|unsubscribe|opt out|optout|revoke)( me)?( please| pls| thanks| thank you)?$' then 'stop'
    when w ~ '^(please |pls )?(stop|dont|do not) (texting|text|messaging|message|sending)( me| us| any| these| the| more| anymore| automatic| text| texts| message| messages| please| thanks| thank you)*$' then 'stop'
  end from x $f$;
revoke all on function private.text_stop_word(text) from public, anon, authenticated;

create or replace function private.phone10(p text) returns text language sql immutable set search_path to '' as $f$
  select case when length(d) >= 10 then right(d, 10) end from (select regexp_replace(coalesce(p, ''), '\D', '', 'g') d) x $f$;
revoke all on function private.phone10(text) from public, anon, authenticated;

-- Everyone on that number (a shared phone can be on more than one record), and their texts that haven't gone out yet.
create or replace function private.text_stop(p_phone text, p_student uuid) returns void language plpgsql security definer set search_path to '' as $f$
declare ids uuid[]; p text := private.phone10(p_phone);
begin
  select array_agg(id) into ids from public.students where id = p_student or private.phone10(phone) = p;
  update public.students set text_consent = false, text_consent_at = now(), text_stopped_at = now() where id = any(ids) and text_stopped_at is null;
  update public.text_queue set status = 'skipped', info = 'The student replied STOP.' where student_id = any(ids) and status in ('waiting', 'ready');
end $f$;
revoke all on function private.text_stop(text, uuid) from public, anon, authenticated;

create or replace function private.comm_text_stop() returns trigger language plpgsql security definer set search_path to '' as $f$
declare w text := private.text_stop_word(new.preview);
begin
  if w = 'stop' then perform private.text_stop(new.phone, null);
  elsif w = 'start' then
    update public.students set text_consent = true, text_consent_at = now(), text_stopped_at = null where text_stopped_at is not null and private.phone10(phone) = private.phone10(new.phone);
  end if;
  return null;
exception when others then raise warning 'text stop: %', sqlerrm; return null;   -- the student's message is always kept
end $f$;
revoke all on function private.comm_text_stop() from public, anon, authenticated;
drop trigger if exists comm_text_stop on public.comm_events;
create trigger comm_text_stop after insert on public.comm_events for each row
  when (new.source = 'quo' and new.kind = 'sms' and new.direction = 'incoming' and length(new.preview) <= 80) execute function private.comm_text_stop();

-- Quo refused an automatic text because the number opted out: an earlier STOP that never reached strmera.
create or replace function private.queue_text_stop() returns trigger language plpgsql security definer set search_path to '' as $f$
begin
  perform private.text_stop((select phone from public.students where id = new.student_id), new.student_id);
  return null;
end $f$;
revoke all on function private.queue_text_stop() from public, anon, authenticated;
drop trigger if exists queue_text_stop on public.text_queue;
create trigger queue_text_stop after update on public.text_queue for each row
  when (old.status = 'sending' and new.status = 'skipped' and new.info = 'The student replied STOP.') execute function private.queue_text_stop();

-- While stopped, nothing else can switch texts back on: not an open profile saved later, not signing up again.
create or replace function private.students_text_stop() returns trigger language plpgsql set search_path to '' as $f$
begin new.text_consent := false; return new; end $f$;
revoke all on function private.students_text_stop() from public, anon, authenticated;
drop trigger if exists students_text_stop on public.students;
create trigger students_text_stop before update on public.students for each row
  when (new.text_stopped_at is not null and new.text_consent is distinct from false) execute function private.students_text_stop();

-- Billing's own reminder texts (off today) skip students who said no. The email reminder still goes.
create or replace function private.reminder_text_ok() returns trigger language plpgsql security definer set search_path to '' as $f$
begin
  if exists (select 1 from public.students where id = new.student_id and text_consent = false) then return null; end if;
  return new;
end $f$;
revoke all on function private.reminder_text_ok() from public, anon, authenticated;
drop trigger if exists reminder_text_ok on public.billing_reminders;
create trigger reminder_text_ok before insert on public.billing_reminders for each row when (new.channel = 'sms') execute function private.reminder_text_ok();
