-- Project1 catch-up: brings strmera up to date from the copy of Project1 in public.project1_staging.
-- Add-only. It never deletes anything and never unticks anything.
--   * backs up the tables it touches into schema "backup" first
--   * adds students, sign-ups, leads and removed emails that strmera does not have yet
--   * turns on ticks and adds payments that are ticked in Project1 only
--   * copies other Project1 changes only for fields nobody has edited in strmera since the Nov 24 import
--   * anything changed in both places, and Project1-only withdrawals, go to private.project1_review for staff
-- Run in the SQL Editor:  select private.project1_catchup();

create schema if not exists backup;
revoke all on schema backup from anon, authenticated;

create table if not exists private.project1_review (
  id bigint generated always as identity primary key,
  run_at timestamptz not null default now(),
  area text not null,
  record_id text,
  name text,
  field text,
  strmera_value text,
  project1_value text,
  resolved boolean not null default false
);

create or replace function private.project1_catchup() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  since timestamptz := ((select value ->> 'at' from public.settings where key = 'last_import'))::timestamptz;
  pulled timestamptz := (select max(pulled_at) from public.project1_staging);
  plans jsonb := (select value from public.settings where key = 'pay_plans');
  sfx text := to_char(now() at time zone 'America/Los_Angeles', 'YYYYMMDD_HH24MI');
  t text;
  out jsonb := '{}';
  cnt int;
begin
  if since is null then raise exception 'No earlier Project1 import found.'; end if;
  if pulled is null or pulled < now() - interval '3 hours' then
    raise exception 'The Project1 copy is older than 3 hours. Refresh it first, then run this again.';
  end if;

  -- 1. Backup
  foreach t in array array['students','payments','student_files','email_sends','rna_hha_registrations',
                           'bls_registrations','ceu_registrations','leads','removed_students'] loop
    execute format('create table backup.%I as table public.%I', t || '_' || sfx, t);
  end loop;
  out := out || jsonb_build_object('backup_suffix', sfx);

  -- 2. Project1 students, matched to strmera by Student ID (or email when there is no ID)
  create temp table p on commit drop as
  select g.row_num as n, g.data as s,
         case when private.v(g.data, 'Program') ilike 'in%person%' then 'in_person' else 'hybrid' end as program,
         private.parse_sheet_date(private.v(g.data, 'Start Date'), 2026) as start_date,
         case lower(coalesce(private.v(g.data, 'Clinical Preference'), '')) when 'weekend' then 'weekend' when 'weekday' then 'weekday' end as sched,
         private.v(g.data, 'Clinical Location') as site_raw,
         lower(private.v(g.data, 'Email')) as email,
         private.v(g.data, 'Student ID') as code,
         null::uuid as sid, false as is_new
  from public.project1_staging g
  where g.tab = 'Students' and coalesce(private.v(g.data, 'Last Name'), private.v(g.data, 'First Name')) is not null
    and coalesce(private.v(g.data, 'Student ID'), private.v(g.data, 'Email')) is not null;

  update p set sid = x.id from public.students x where p.code is not null and x.student_code = p.code;
  update p set sid = x.id from public.students x where p.sid is null and p.code is null and lower(x.email) = p.email;
  -- a Project1 row that appears twice: keep the first
  delete from p where n in (select n from (select n, row_number() over (partition by coalesce(code, email) order by n) rn from p) z where rn > 1);

  alter table p add column end_date date, add column cohort_id bigint, add column site_id bigint;
  update p set end_date = case when e < start_date then (e + interval '1 year')::date else e end
  from (select n as n2, private.parse_sheet_date(private.v(s, 'End Date'), coalesce(extract(year from start_date)::int, 2026)) as e from p) z
  where z.n2 = p.n;
  update p set cohort_id = (select c.id from public.cohorts c where c.program = p.program and c.start_date = p.start_date limit 1),
               site_id = (select x.id from public.sites x where x.name = p.site_raw or private.site_key(x.name) = private.site_key(p.site_raw)
                          order by (x.name = p.site_raw) desc, x.active desc, x.id limit 1);

  -- 3. New students
  update p set is_new = true where sid is null;
  insert into public.students (
    source_row, student_code, program, pay_plan, first_name, last_name, email, phone, address, date_of_birth, gender,
    emergency_name, emergency_phone, cohort_id, schedule, site_id, end_date, waitlist, withdrawn, dropped,
    waiver_minor, form_283b, live_scan, tb_test, physical_exam, onboarding, valid_id, orientation, skills_checklist,
    theory_attendance, clinical_attendance, quizzes, final_exam, evaluation,
    oasys_status, english_score, notes, notes_by, portal_invite, lead_stage, lead_follow_up)
  select p.n, p.code, p.program,
    case when p.program = 'in_person' then 'in_person'
         when private.v(s, 'Pay Plan') ilike '%promo%' or coalesce(private.v(s, 'Registration Comment'), '') ~ '\$\s*5[01](\.\d+)?\M' then 'promo_50'
         else 'standard' end,
    coalesce(private.v(s, 'First Name'), ''), coalesce(private.v(s, 'Last Name'), ''),
    case when exists (select 1 from public.students x where lower(x.email) = p.email) then null else p.email end,
    private.v(s, 'Contact Number'), private.v(s, 'Address'), private.parse_sheet_date(private.v(s, 'Date of Birth')),
    private.v(s, 'Gender'), private.v(s, 'Emergency Contact Name'), private.v(s, 'Emergency Contact Number'),
    p.cohort_id, p.sched, p.site_id, p.end_date,
    private.b(s, 'Waitlist'), private.b(s, 'Withdrawn'), private.b(s, 'Dropped'),
    private.b(s, 'WAIVER (FOR MINORS)'), private.b(s, '283b Form'), private.b(s, 'Live Scan'), private.b(s, 'TB Test'),
    private.b(s, 'Physical Exam'), private.b(s, 'Onboarding'), private.v(s, 'Valid ID File') is not null,
    private.b(s, 'Attended Orientation'), private.b(s, 'Skills Checklist'),
    private.b(s, 'Theory Attendance'), private.b(s, 'Clinical Attendance'), private.b(s, 'Quizzes'), private.b(s, 'Final Exam'),
    private.b(s, 'Evaluation'),
    case upper(coalesce(private.v(s, 'OASYS'), '')) when 'TRUE' then 'Submitted' when 'FALSE' then 'Not started' when '' then null else private.v(s, 'OASYS') end,
    private.v(s, 'English Assessment'),
    nullif(concat_ws(E'\n',
      private.v(s, 'Notes'),
      case when exists (select 1 from public.students x where lower(x.email) = p.email) then 'Project1: email ' || p.email || ' is already on another student, so it was left off this record.' end,
      case when not private.b(s, 'Registration $200') and private.v(s, 'Registration Comment') is not null then 'Project1 registration note (box not ticked): ' || private.v(s, 'Registration Comment') end,
      case when not private.b(s, '1st Partial') and private.v(s, '1st Partial Comment') is not null then 'Project1 1st partial note (box not ticked): ' || private.v(s, '1st Partial Comment') end,
      case when not private.b(s, '2nd Partial') and private.v(s, '2nd Partial Comment') is not null then 'Project1 final payment note (box not ticked): ' || private.v(s, '2nd Partial Comment') end
    ), ''),
    private.v(s, 'Notes By'),
    nullif(nullif(private.v(s, 'Portal Invite'), 'FALSE'), 'TRUE'),
    private.v(s, 'Lead Stage'), private.v(s, 'Lead Follow-up')
  from p where p.is_new;
  get diagnostics cnt = row_count;
  out := out || jsonb_build_object('students_added', cnt);
  update p set sid = x.id from public.students x where p.is_new and x.source_row = p.n and x.created_at >= now() - interval '1 minute'
    and coalesce(x.student_code, '') = coalesce(p.code, '');
  insert into private.project1_review (area, record_id, name, field, strmera_value, project1_value)
  select 'new student', p.sid::text, private.v(s, 'Last Name') || ', ' || private.v(s, 'First Name'), 'email',
         'left blank: already used by another student', p.email
  from p where p.is_new and p.email is not null and not exists (select 1 from public.students x where x.id = p.sid and x.email is not null);

  -- 4. Existing students: turn on ticks that are on in Project1 only (never untick)
  update public.students x set
    waiver_minor = x.waiver_minor or private.b(p.s, 'WAIVER (FOR MINORS)'),
    form_283b = x.form_283b or private.b(p.s, '283b Form'),
    live_scan = x.live_scan or private.b(p.s, 'Live Scan'),
    tb_test = x.tb_test or private.b(p.s, 'TB Test'),
    physical_exam = x.physical_exam or private.b(p.s, 'Physical Exam'),
    onboarding = x.onboarding or private.b(p.s, 'Onboarding'),
    valid_id = x.valid_id or private.v(p.s, 'Valid ID File') is not null,
    orientation = x.orientation or private.b(p.s, 'Attended Orientation'),
    skills_checklist = x.skills_checklist or private.b(p.s, 'Skills Checklist'),
    theory_attendance = x.theory_attendance or private.b(p.s, 'Theory Attendance'),
    clinical_attendance = x.clinical_attendance or private.b(p.s, 'Clinical Attendance'),
    quizzes = x.quizzes or private.b(p.s, 'Quizzes'),
    final_exam = x.final_exam or private.b(p.s, 'Final Exam'),
    evaluation = x.evaluation or private.b(p.s, 'Evaluation')
  from p
  where p.sid = x.id and not p.is_new and (
    (not x.waiver_minor and private.b(p.s, 'WAIVER (FOR MINORS)')) or (not x.form_283b and private.b(p.s, '283b Form')) or
    (not x.live_scan and private.b(p.s, 'Live Scan')) or (not x.tb_test and private.b(p.s, 'TB Test')) or
    (not x.physical_exam and private.b(p.s, 'Physical Exam')) or (not x.onboarding and private.b(p.s, 'Onboarding')) or
    (not x.valid_id and private.v(p.s, 'Valid ID File') is not null) or (not x.orientation and private.b(p.s, 'Attended Orientation')) or
    (not x.skills_checklist and private.b(p.s, 'Skills Checklist')) or (not x.theory_attendance and private.b(p.s, 'Theory Attendance')) or
    (not x.clinical_attendance and private.b(p.s, 'Clinical Attendance')) or (not x.quizzes and private.b(p.s, 'Quizzes')) or
    (not x.final_exam and private.b(p.s, 'Final Exam')) or (not x.evaluation and private.b(p.s, 'Evaluation')));
  get diagnostics cnt = row_count;
  out := out || jsonb_build_object('students_ticks_added', cnt);

  -- Fields staff edited in strmera since the import (one pass over the log)
  create temp table ed on commit drop as
  select distinct student_id, student_name, field from public.activity_log
  where at > since and user_email <> 'system' and action = 'Field changed';
  create index on ed (student_id, field);
  create index on ed (student_name, field);
  analyze p;

  -- 5. Existing students: other details. Take Project1's value unless that field was edited in strmera since the import.
  create temp table prop on commit drop as
  select p.sid, p.s, x.first_name || ' ' || x.last_name as nm, v.k, v.val, to_jsonb(x) -> v.k as cur,
         exists (select 1 from ed where ed.student_id = x.id and ed.field = v.k) as edited
  from p join public.students x on x.id = p.sid
  cross join lateral (values
    ('first_name', to_jsonb(private.v(p.s, 'First Name'))), ('last_name', to_jsonb(private.v(p.s, 'Last Name'))),
    ('email', to_jsonb(p.email)), ('phone', to_jsonb(private.v(p.s, 'Contact Number'))), ('address', to_jsonb(private.v(p.s, 'Address'))),
    ('date_of_birth', to_jsonb(private.parse_sheet_date(private.v(p.s, 'Date of Birth')))), ('gender', to_jsonb(private.v(p.s, 'Gender'))),
    ('emergency_name', to_jsonb(private.v(p.s, 'Emergency Contact Name'))), ('emergency_phone', to_jsonb(private.v(p.s, 'Emergency Contact Number'))),
    ('cohort_id', to_jsonb(p.cohort_id)), ('schedule', to_jsonb(p.sched)), ('site_id', to_jsonb(p.site_id)), ('end_date', to_jsonb(p.end_date)),
    ('english_score', to_jsonb(private.v(p.s, 'English Assessment'))), ('notes_by', to_jsonb(private.v(p.s, 'Notes By'))),
    ('notes', to_jsonb(case when private.v(p.s, 'Notes') is not null and position(private.v(p.s, 'Notes') in coalesce(x.notes, '')) = 0 then
       nullif(concat_ws(E'\n', private.v(p.s, 'Notes'),
         (select string_agg(l, E'\n') from regexp_split_to_table(coalesce(x.notes, ''), E'\n') l where l like 'Project1%')), '') end))
  ) v(k, val)
  where not p.is_new and v.val is not null and v.val <> 'null'::jsonb and (to_jsonb(x) -> v.k) is distinct from v.val;

  -- emails that clash with another student, or students who already have a portal login, are left for staff
  update prop set edited = true where k = 'email' and (
    exists (select 1 from public.students y where lower(y.email) = prop.val ->> 0 and y.id <> prop.sid)
    or exists (select 1 from public.students y where y.id = prop.sid and y.auth_user_id is not null));

  insert into private.project1_review (area, record_id, name, field, strmera_value, project1_value)
  select 'student', sid::text, nm, k, cur #>> '{}', val #>> '{}' from prop where edited;
  out := out || jsonb_build_object('student_fields_for_review', (select count(*) from prop where edited));

  update public.students x set
    first_name = r.first_name, last_name = r.last_name, email = r.email, phone = r.phone, address = r.address,
    date_of_birth = r.date_of_birth, gender = r.gender, emergency_name = r.emergency_name, emergency_phone = r.emergency_phone,
    cohort_id = r.cohort_id, schedule = r.schedule, site_id = r.site_id, end_date = r.end_date,
    english_score = r.english_score, notes_by = r.notes_by, notes = r.notes
  from (select q.sid, rec.*
        from (select sid, jsonb_object_agg(k, val) patch from prop where not edited group by sid) q
        join public.students s0 on s0.id = q.sid
        cross join lateral jsonb_populate_record(null::public.students, to_jsonb(s0) || q.patch) rec) r
  where x.id = r.sid;
  out := out || jsonb_build_object('student_fields_updated', (select count(*) from prop where not edited),
                                   'students_details_updated', (select count(distinct sid) from prop where not edited));

  -- Project1-only withdrawals/drops change billing, so staff confirm them
  insert into private.project1_review (area, record_id, name, field, strmera_value, project1_value)
  select 'student', x.id::text, x.first_name || ' ' || x.last_name, f.k, 'false', 'true'
  from p join public.students x on x.id = p.sid
  cross join lateral (values ('withdrawn', private.b(p.s, 'Withdrawn') and not x.withdrawn), ('dropped', private.b(p.s, 'Dropped') and not x.dropped)) f(k, d)
  where not p.is_new and f.d;

  -- 6. Payments ticked in Project1 that strmera does not have (plan amount, like the first import)
  insert into public.payments (student_id, stage, amount, method, paid_on, note, source, created_by)
  select x.id, t.stage, (plans -> x.pay_plan ->> t.stage)::numeric,
         private.parse_pay_method(t.cmt), private.parse_pay_date(t.cmt, c.start_date),
         left(coalesce(t.cmt, 'Ticked in Project1'), 500), 'import', 'Project1 catch-up'
  from p join public.students x on x.id = p.sid
  left join public.cohorts c on c.id = x.cohort_id
  cross join lateral (values
    ('registration',  private.b(p.s, 'Registration $200'), private.v(p.s, 'Registration Comment')),
    ('reg_balance',   private.b(p.s, 'Reg Balance $150'),  private.v(p.s, '1st Partial Comment')),
    ('first_partial', private.b(p.s, '1st Partial'),       private.v(p.s, '1st Partial Comment')),
    ('final',         private.b(p.s, '2nd Partial'),       private.v(p.s, '2nd Partial Comment'))
  ) as t(stage, ticked, cmt)
  where t.ticked and coalesce((plans -> x.pay_plan ->> t.stage)::numeric, 0) > 0
    and not exists (select 1 from public.payments y where y.student_id = x.id and y.stage = t.stage and y.status in ('confirmed', 'pending'));
  get diagnostics cnt = row_count;
  out := out || jsonb_build_object('payments_added', cnt,
    'payments_added_total', (select coalesce(sum(amount), 0) from public.payments where created_by = 'Project1 catch-up' and created_at >= now() - interval '1 minute'));

  -- 7. Email-sent dates and Drive file links that strmera does not have yet
  insert into public.email_sends (student_id, kind, sent_at, sent_by)
  select x.id, k.kind,
         (private.parse_sheet_date(private.v(p.s, k.col), coalesce(extract(year from c.start_date)::int, 2026))::timestamp) at time zone 'America/Los_Angeles',
         'Project1'
  from p join public.students x on x.id = p.sid
  left join public.cohorts c on c.id = x.cohort_id
  cross join lateral (values
    ('283b_office', '283b Office Sent'), ('283b_student', '283b Student Sent'), ('live_scan_office', 'Live Scan Office Sent'),
    ('welcome', 'Welcome Sent'), ('welcome_letter', 'Welcome Letter Sent'),
    ('theory_certificate', 'Theory Certificate Sent'), ('cna_completion', 'CNA Completion Sent')
  ) as k(kind, col)
  where private.v(p.s, k.col) is not null and upper(private.v(p.s, k.col)) <> 'FALSE'
    and not exists (select 1 from public.email_sends e where e.student_id = x.id and e.kind = k.kind);
  get diagnostics cnt = row_count;
  out := out || jsonb_build_object('email_sends_added', cnt);

  insert into public.student_files (student_id, kind, url, file_name, uploaded_by)
  select x.id, k.kind, u.url, k.label || ' (from Project1)', 'Project1'
  from p join public.students x on x.id = p.sid
  cross join lateral (values
    ('283b_signed', '283b Signed File', 'Signed 283B'), ('live_scan', 'Live Scan File', 'Live Scan'),
    ('283b_unsigned', '283b Unsigned File', 'Blank 283B'), ('photo', 'Student Photo', 'Photo'),
    ('tb_test', 'TB Test File', 'TB test'), ('physical_exam', 'Physical Exam File', 'Physical exam'),
    ('valid_id', 'Valid ID File', 'Valid ID'), ('theory_certificate', 'Theory Certificate File', 'Theory certificate'),
    ('cna_completion', 'CNA Completion File', 'CNA completion')
  ) as k(kind, col, label)
  cross join lateral (select (regexp_match(private.v(p.s, k.col), 'https?://\S+'))[1] as url) u
  where u.url is not null
    and not exists (select 1 from public.student_files f where f.student_id = x.id and f.url = u.url);
  get diagnostics cnt = row_count;
  out := out || jsonb_build_object('files_added', cnt);

  -- 8. Removed students
  insert into public.removed_students (email, removed_by)
  select distinct lower(btrim(private.v(data, 'Email'))), 'Project1'
  from public.project1_staging where tab = 'Removed Students' and btrim(coalesce(private.v(data, 'Email'), '')) ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'
  on conflict do nothing;
  get diagnostics cnt = row_count;
  out := out || jsonb_build_object('removed_added', cnt);

  -- 9. RNA/HHA, BLS, CEU sign-ups and leads. Rows are matched by their Project1 row number.
  insert into public.rna_hha_registrations (source_row, program, full_name, email, phone, data)
  select g.row_num, private.v(g.data, 'Program'), private.v(g.data, 'Full Name'), lower(private.v(g.data, 'Email')), private.v(g.data, 'Phone'), g.data - '_row'
  from public.project1_staging g
  where g.tab = 'RNA-HHA Registrations' and coalesce(private.v(g.data, 'Full Name'), private.v(g.data, 'Email')) is not null
    and not exists (select 1 from public.rna_hha_registrations r where r.source_row = g.row_num);
  get diagnostics cnt = row_count; out := out || jsonb_build_object('rna_hha_added', cnt);

  insert into public.bls_registrations (source_row, full_name, email, phone, data)
  select g.row_num, private.v(g.data, 'Full Name'), lower(private.v(g.data, 'Email')), private.v(g.data, 'Phone Number'), g.data - '_row'
  from public.project1_staging g
  where g.tab = 'BLS' and coalesce(private.v(g.data, 'Full Name'), private.v(g.data, 'Email')) is not null
    and not exists (select 1 from public.bls_registrations r where r.source_row = g.row_num);
  get diagnostics cnt = row_count; out := out || jsonb_build_object('bls_added', cnt);

  insert into public.ceu_registrations (source_row, full_name, email, phone, data)
  select g.row_num, coalesce(private.v(g.data, 'Name'), nullif(concat_ws(' ', private.v(g.data, 'First Name'), private.v(g.data, 'Last Name')), '')),
         lower(private.v(g.data, 'Your Email')), private.v(g.data, 'Your Phone number'), g.data - '_row'
  from public.project1_staging g
  where g.tab = 'CEU Registrations' and coalesce(private.v(g.data, 'Name'), private.v(g.data, 'Last Name'), private.v(g.data, 'Your Email')) is not null
    and not exists (select 1 from public.ceu_registrations r where r.source_row = g.row_num);
  get diagnostics cnt = row_count; out := out || jsonb_build_object('ceu_added', cnt);

  insert into public.leads (source_row, created, full_name, email, phone, stage, next_follow_up, data)
  select g.row_num, private.v(g.data, 'Created'), private.v(g.data, 'Name'), lower(private.v(g.data, 'Email')), private.v(g.data, 'Phone'),
         private.v(g.data, 'Stage'), private.v(g.data, 'Next Follow-up'), g.data - '_row'
  from public.project1_staging g
  where g.tab = 'Leads' and coalesce(private.v(g.data, 'Name'), private.v(g.data, 'Email'), private.v(g.data, 'Phone')) is not null
    and not exists (select 1 from public.leads r where r.source_row = g.row_num);
  get diagnostics cnt = row_count; out := out || jsonb_build_object('leads_added', cnt);

  -- Changed sign-ups: take Project1's value for each field nobody edited in strmera since the import
  create temp table sub on commit drop as
  select 'rna_hha' as tb, r.id, r.full_name, coalesce(r.data ->> 'Program', 'RNA/HHA') as label, r.data as cur, g.data - '_row' as p1
  from public.rna_hha_registrations r join public.project1_staging g on g.tab = 'RNA-HHA Registrations' and g.row_num = r.source_row
  where r.data <> g.data - '_row'
  union all
  select 'bls', r.id, r.full_name, 'BLS', r.data, g.data - '_row'
  from public.bls_registrations r join public.project1_staging g on g.tab = 'BLS' and g.row_num = r.source_row
  where r.data <> g.data - '_row'
  union all
  select 'ceu', r.id, r.full_name, 'CEU', r.data, g.data - '_row'
  from public.ceu_registrations r join public.project1_staging g on g.tab = 'CEU Registrations' and g.row_num = r.source_row
  where r.data <> g.data - '_row';

  create temp table subk on commit drop as
  select sub.tb, sub.id, sub.full_name, k, sub.cur -> k as cur, sub.p1 -> k as val,
         exists (select 1 from ed where ed.student_name = sub.full_name and ed.field = sub.label || ': ' || k) as edited
  from sub cross join lateral jsonb_object_keys(sub.p1) k
  where (sub.cur -> k) is distinct from (sub.p1 -> k);

  insert into private.project1_review (area, record_id, name, field, strmera_value, project1_value)
  select tb, id::text, full_name, k, cur #>> '{}', val #>> '{}' from subk where edited;

  update public.rna_hha_registrations r set data = r.data || q.patch
  from (select id, jsonb_object_agg(k, val) patch from subk where tb = 'rna_hha' and not edited group by id) q where r.id = q.id;
  update public.bls_registrations r set data = r.data || q.patch
  from (select id, jsonb_object_agg(k, val) patch from subk where tb = 'bls' and not edited group by id) q where r.id = q.id;
  update public.ceu_registrations r set data = r.data || q.patch
  from (select id, jsonb_object_agg(k, val) patch from subk where tb = 'ceu' and not edited group by id) q where r.id = q.id;
  out := out || jsonb_build_object('signups_updated', (select count(distinct (tb, id)) from subk where not edited),
                                   'signup_fields_for_review', (select count(*) from subk where edited));

  -- Changed leads go to staff (strmera keeps its own lead stage)
  insert into private.project1_review (area, record_id, name, field, strmera_value, project1_value)
  select 'lead', r.id::text, r.full_name, k, r.data ->> k, g.data ->> k
  from public.leads r join public.project1_staging g on g.tab = 'Leads' and g.row_num = r.source_row
  cross join lateral jsonb_object_keys(g.data - '_row') k
  where (r.data -> k) is distinct from (g.data -> k);

  out := out || jsonb_build_object('review_items', (select count(*) from private.project1_review where run_at = now()));

  insert into public.settings (key, value) values ('last_catchup', jsonb_build_object('at', now(), 'summary', out))
  on conflict (key) do update set value = excluded.value, updated_at = now();
  insert into public.activity_log (user_email, action, details) values (private.actor(), 'Project1 catch-up', out::text);
  return out;
end $$;

revoke all on function private.project1_catchup() from public, anon, authenticated;
