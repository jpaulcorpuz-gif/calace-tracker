-- A quiz can wait for a date and time. While it waits it stays a draft with publish_at set, so nothing that reads quizzes
-- (Student Portal, instructors, CDPH reviewers) shows it early. Each minute private.quiz_publish_due() publishes the ones whose time has come.
alter table public.quizzes add column if not exists publish_at timestamptz;

create or replace function private.quiz_publish_due() returns integer
language plpgsql security definer set search_path to '' as $f$
declare n int;
begin
  with due as (
    update public.quizzes set status = 'published', publish_at = null
     where status = 'draft' and not archived and publish_at <= now() returning id),
  cards as (
    update public.lms_resources r set status = 'published', publish_at = null from due where r.quiz_id = due.id returning 1)
  select count(*) into n from due;
  return n;
end $f$;
revoke all on function private.quiz_publish_due() from public, anon, authenticated;

-- A new classroom copies the Library quiz's date with it.
do $m$
declare d text := pg_get_functiondef('public.lms_copy_content(bigint,bigint,bigint,bigint)'::regprocedure); n text;
begin
  if position('q.publish_at' in d) = 0 then
    n := replace(d, 'show_answers, status, lms_program_id, classroom_id, copied_from)', 'show_answers, status, publish_at, lms_program_id, classroom_id, copied_from)');
    n := replace(n, 'q.show_answers, q.status, p_to_program', 'q.show_answers, q.status, q.publish_at, p_to_program');
    if n not like '%status, publish_at, lms_program_id%' or n not like '%q.status, q.publish_at, p_to_program%' then raise exception 'lms_copy_content has changed: update this migration'; end if;
    execute n;
  end if;
end $m$;

select cron.schedule('quiz-publish', '* * * * *', 'select private.quiz_publish_due()');
