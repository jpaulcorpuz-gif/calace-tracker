-- LMS follow-up (Dec 24, 2026), classrooms group:
--  * lms_copy_materials(): "Copy to classrooms" in the Program Library. Copies chosen materials (never quizzes) into chosen
--    classrooms of the same program. Each copy is the classroom's own. Repeating it adds nothing twice.
--  * quiz_questions.image_path / image_alt: an optional picture per question, kept in the private "materials" bucket.
-- Safe to run more than once.
begin;

alter table public.quiz_questions add column if not exists image_path text;
alter table public.quiz_questions add column if not exists image_alt text;

-- Copying a whole program or classroom brings each question's picture along.
do $$ declare d text; n text; begin
  d := pg_get_functiondef('public.lms_copy_content(bigint,bigint,bigint,bigint)'::regprocedure);
  if position('image_path' in d) = 0 then
    n := replace(d, 'insert into public.quiz_questions (quiz_id, seq, prompt, choices, answer, points, feedback)', 'insert into public.quiz_questions (quiz_id, seq, prompt, choices, answer, points, feedback, image_path, image_alt)');
    n := replace(n, 'select new_quiz, seq, prompt, choices, answer, points, feedback from public.quiz_questions', 'select new_quiz, seq, prompt, choices, answer, points, feedback, image_path, image_alt from public.quiz_questions');
    if n not like '%points, feedback, image_path, image_alt)%' or n not like '%points, feedback, image_path, image_alt from%' then raise exception 'lms_copy_content has changed: update this migration.'; end if;
    execute n;
  end if;
end $$;

-- p_items: material ids of one Library program. p_rooms: active classrooms of that program.
-- p_places: where a material goes when the classroom has no matching module: [{"room": 5, "topic": <the material's own topic id>, "to": <classroom topic id, or 0 for Program Resources>}].
-- Answers with one row per classroom: which materials were copied, were already there, or could not be copied and why.
create or replace function public.lms_copy_materials(p_items bigint[], p_rooms bigint[], p_publish boolean default false, p_places jsonb default '[]'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare rm record; r record; v_prog bigint; v_room bigint; v_to bigint; v_place bigint; v_had text; v_item jsonb; v_list jsonb; out jsonb := '[]'::jsonb; n int;
begin
  if private.is_instructor() or (select private.perm('training')) is distinct from 2 then raise exception 'You need edit access to Attendance & exams to copy materials.'; end if;
  if coalesce(cardinality(p_items), 0) = 0 then raise exception 'Pick at least one material.'; end if;
  if coalesce(cardinality(p_rooms), 0) = 0 then raise exception 'Pick at least one classroom.'; end if;
  if (select count(distinct program_id) <> 1 or bool_or(program_id is null) from public.lms_resources where id = any (p_items)) is distinct from false then
    raise exception 'Those materials aren''t in one Library program any more. Reload the page and try again.'; end if;
  select program_id into v_prog from public.lms_resources where id = any (p_items) limit 1;
  for v_room in select distinct x from unnest(p_rooms) x order by x loop
    -- One copy at a time per classroom, so a double click or a retry can't add anything twice.
    select id, name, status, program_id into rm from public.lms_classrooms where id = v_room for update;
    if rm.id is null or rm.status <> 'active' or rm.program_id <> v_prog then
      out := out || jsonb_build_object('room', v_room, 'name', coalesce(rm.name, 'Classroom'), 'error', case when rm.id is null then 'This classroom no longer exists.' when rm.status <> 'active' then 'This classroom isn''t active.' else 'This classroom belongs to another program.' end, 'items', '[]'::jsonb);
      continue;
    end if;
    v_list := '[]'::jsonb; n := 0;
    for r in select x.*, t.title as t_title, t.module as t_module from public.lms_resources x join public.lms_topics t on t.id = x.topic_id where x.id = any (p_items) order by t.sort, t.id, x.sort, x.id loop
      v_item := jsonb_build_object('id', r.id, 'title', r.title); v_had := null; v_to := null;
      begin
        if r.kind = 'quiz' then raise exception using errcode = 'P0001', message = 'Quizzes aren''t copied here.'; end if;
        -- Already there: a copy of it (or a copy of a copy), or the same title with the same content.
        with recursive fam as (select r.id as id union select c.id from public.lms_resources c join fam on c.copied_from = fam.id)
        select x.status into v_had from public.lms_resources x where x.classroom_id = rm.id and x.kind <> 'quiz'
          and (x.id in (select id from fam) or (lower(trim(x.title)) = lower(trim(r.title)) and x.url is not distinct from r.url and x.file_path is not distinct from r.file_path and x.description is not distinct from r.description)) limit 1;
        if v_had is not null then v_list := v_list || (v_item || jsonb_build_object('result', 'exists', 'status', v_had)); continue; end if;
        if r.file_path is not null and not exists (select 1 from storage.objects o where o.bucket_id = 'materials' and o.name = r.file_path) then
          raise exception using errcode = 'P0001', message = 'Its file is missing. Upload it again in the Library first.'; end if;
        -- The matching module: the same module number, or the same name for topics without one.
        select t.id into v_to from public.lms_topics t where t.classroom_id = rm.id
          and case when r.t_module is not null then t.module = r.t_module else t.module is null and lower(trim(t.title)) = lower(trim(r.t_title)) end order by t.sort, t.id limit 1;
        if v_to is null then
          select (p->>'to')::bigint into v_place from jsonb_array_elements(coalesce(p_places, '[]'::jsonb)) p where (p->>'room')::bigint = rm.id and (p->>'topic')::bigint = r.topic_id limit 1;
          if v_place > 0 then select t.id into v_to from public.lms_topics t where t.id = v_place and t.classroom_id = rm.id; end if;
          if v_to is null and (v_place = 0 or (r.t_module is null and lower(trim(r.t_title)) = 'program resources')) then
            select t.id into v_to from public.lms_topics t where t.classroom_id = rm.id and t.module is null and lower(trim(t.title)) = 'program resources' order by t.sort, t.id limit 1;
            if v_to is null then insert into public.lms_topics (classroom_id, title, sort) values (rm.id, 'Program Resources', coalesce((select min(t.sort) from public.lms_topics t where t.classroom_id = rm.id), 1) - 1) returning id into v_to; end if;
          end if;
          if v_to is null then raise exception using errcode = 'P0001', message = 'This classroom has no matching module. Pick where it goes.'; end if;
        end if;
        insert into public.lms_resources (classroom_id, topic_id, kind, title, description, url, file_path, file_name, file_size, sort, status, copied_from)
        values (rm.id, v_to, r.kind, r.title, r.description, r.url, r.file_path, r.file_name, r.file_size,
          coalesce((select max(x.sort) from public.lms_resources x where x.topic_id = v_to), 0) + 1, case when p_publish then 'published' else 'draft' end, r.id);
        n := n + 1;
        v_list := v_list || (v_item || jsonb_build_object('result', 'copied', 'to', (select coalesce('Module ' || t.module || ': ', '') || t.title from public.lms_topics t where t.id = v_to)));
      exception when others then
        v_list := v_list || (v_item || jsonb_build_object('result', 'failed', 'why', case when sqlstate = 'P0001' then sqlerrm else 'Something went wrong with this one. Try it again.' end));
      end;
    end loop;
    -- Anything asked for that isn't in the Library any more.
    v_list := v_list || coalesce((select jsonb_agg(jsonb_build_object('id', x, 'title', 'A deleted material', 'result', 'failed', 'why', 'It was deleted from the Library.')) from (select distinct unnest(p_items) x) q where not exists (select 1 from public.lms_resources z where z.id = q.x)), '[]'::jsonb);
    if n > 0 then insert into public.activity_log (user_email, action, details) values (private.actor(), 'LMS materials copied', (select name from public.lms_programs where id = v_prog) || ' → ' || rm.name || ' · ' || n || case when n = 1 then ' material' else ' materials' end || case when p_publish then ' · published' else ' · draft' end); end if;
    out := out || jsonb_build_object('room', rm.id, 'name', rm.name, 'items', v_list);
  end loop;
  return jsonb_build_object('rooms', out);
end $$;
revoke all on function public.lms_copy_materials(bigint[], bigint[], boolean, jsonb) from public, anon;
grant execute on function public.lms_copy_materials(bigint[], bigint[], boolean, jsonb) to authenticated;

-- Instructors who can read a quiz can also see its pictures.
create or replace function private.file_ok(p_path text) returns boolean language sql stable security definer set search_path = '' as $$
  select ((private.is_instructor() or private.is_reviewer()) and exists (select 1 from public.materials m where m.file_path = p_path and private.material_ok(private.current_email(), m)))
      or (private.is_instructor() and private.roles_on() and exists (select 1 from public.quiz_questions x join public.quizzes q on q.id = x.quiz_id
            where x.image_path = p_path and q.status = 'published' and not q.archived and q.lms_program_id is null
              and case when q.classroom_id is null then private.my_program(q.program) else exists (select 1 from public.lms_classrooms r where r.id = q.classroom_id and private.my_class(r.cohort_id, r.track)) end)) $$;

commit;
