-- "Delete permanently" for programs and classrooms that are already in Trash. Admins only.
-- p_go = false only tells what is inside and whether it can go; p_go = true deletes it.
-- Student records stay: anything with finished quiz scores, clinical attendance or signed clinical sheets is refused.
-- Returns the files nothing else uses any more, so the app can remove them from storage.
create or replace function public.lms_delete_forever(p_kind text, p_id bigint, p_go boolean default false) returns jsonb
language plpgsql security definer set search_path to '' as $f$
declare v_name text; v_status text; v_room bigint; v_prog bigint; n_scores int; n_att int := 0; n_sheets int := 0; n_rooms int := 0;
  v_block text; v_files text[]; j jsonb;
begin
  if not private.is_admin() then raise exception 'Only an admin can delete permanently.'; end if;
  if p_kind = 'program' then
    select name, status into v_name, v_status from public.lms_programs where id = p_id for update; v_prog := p_id;
  elsif p_kind = 'classroom' then
    select name, status into v_name, v_status from public.lms_classrooms where id = p_id for update; v_room := p_id;
  else raise exception 'Pick a program or a classroom.'; end if;
  if v_name is null then raise exception 'It was already deleted. Reload the page.'; end if;
  if v_status <> 'trash' then raise exception 'Move it to Trash first.'; end if;

  perform 1 from public.quizzes where classroom_id = v_room or lms_program_id = v_prog for update;
  select count(*) into n_scores from public.quiz_attempts a join public.quizzes q on q.id = a.quiz_id
    where (q.classroom_id = v_room or q.lms_program_id = v_prog) and a.status not in ('in_progress', 'voided');
  if v_room is not null then
    perform 1 from public.lms_clinical_sessions s join public.lms_clinical_groups g on g.id = s.group_id where g.classroom_id = v_room for update;
    select count(*) into n_att from public.lms_clinical_att a join public.lms_clinical_sessions s on s.id = a.session_id join public.lms_clinical_groups g on g.id = s.group_id where g.classroom_id = v_room;
    select count(*) into n_sheets from public.lms_clinical_sheets a join public.lms_clinical_sessions s on s.id = a.session_id join public.lms_clinical_groups g on g.id = s.group_id where g.classroom_id = v_room;
  else
    select count(*) into n_rooms from public.lms_classrooms where program_id = v_prog;
  end if;
  if n_rooms > 0 then
    v_block := format('%s %s made from this program. Delete %s permanently first (Archived Classrooms › Trash).', n_rooms, case when n_rooms = 1 then 'classroom was' else 'classrooms were' end, case when n_rooms = 1 then 'it' else 'them' end);
  elsif n_scores + n_att + n_sheets > 0 then
    v_block := 'It holds student records: ' || concat_ws(', ',
      case when n_scores > 0 then n_scores || case when n_scores = 1 then ' quiz score' else ' quiz scores' end end,
      case when n_att > 0 then n_att || case when n_att = 1 then ' clinical attendance record' else ' clinical attendance records' end end,
      case when n_sheets > 0 then n_sheets || case when n_sheets = 1 then ' signed clinical sheet' else ' signed clinical sheets' end end)
      || '. It stays in Trash so those records are kept.';
  end if;
  j := jsonb_build_object('name', v_name, 'block', v_block,
    'materials', (select count(*) from public.lms_resources where (classroom_id = v_room or program_id = v_prog) and kind <> 'quiz'),
    'quizzes', (select count(*) from public.quizzes where (classroom_id = v_room or lms_program_id = v_prog) and not archived),
    'posts', (select count(*) from public.lms_feed where classroom_id = v_room and removed_at is null),
    'groups', (select count(*) from public.lms_clinical_groups where classroom_id = v_room));
  if not coalesce(p_go, false) then return j; end if;
  if v_block is not null then raise exception '%', v_block; end if;

  select array_agg(distinct p) into v_files from (
    select file_path p from public.lms_resources where classroom_id = v_room or program_id = v_prog
    union all select x.image_path from public.quiz_questions x join public.quizzes q on q.id = x.quiz_id where q.classroom_id = v_room or q.lms_program_id = v_prog
    union all select e ->> 'path' from public.lms_feed f, jsonb_array_elements(f.files) e where f.classroom_id = v_room) z where p is not null;

  if v_room is not null then
    delete from public.lms_clinical_sessions where replaces is not null and group_id in (select id from public.lms_clinical_groups where classroom_id = v_room);
    delete from public.lms_clinical_sessions where group_id in (select id from public.lms_clinical_groups where classroom_id = v_room);
    delete from public.lms_clinical_assign where classroom_id = v_room;
    delete from public.lms_clinical_groups where classroom_id = v_room;
    delete from public.lms_classrooms where id = v_room;
  else
    delete from public.lms_programs where id = v_prog;
  end if;
  insert into public.activity_log (user_email, action, details) values (private.actor(), 'LMS ' || p_kind || ' deleted permanently', v_name);

  return j || jsonb_build_object('files', coalesce((select jsonb_agg(p) from unnest(v_files) p
    where not exists (select 1 from public.lms_resources where file_path = p)
      and not exists (select 1 from public.materials where file_path = p)
      and not exists (select 1 from public.quiz_questions where image_path = p)
      and not exists (select 1 from public.lms_feed where files @> jsonb_build_array(jsonb_build_object('path', p)))
      and not exists (select 1 from public.quiz_attempts where snapshot @> jsonb_build_array(jsonb_build_object('image_path', p)))), '[]'::jsonb));
end $f$;
revoke all on function public.lms_delete_forever(text, bigint, boolean) from public, anon;
grant execute on function public.lms_delete_forever(text, bigint, boolean) to authenticated;
