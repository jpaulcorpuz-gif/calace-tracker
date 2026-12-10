-- Project1 → strmera: add NEW students only (from the copy in public.project1_staging; refresh it first with project1-preview).
-- Unlike private.project1_catchup() it never changes existing strmera students: no field updates, no ticks, nothing removed.
--   * backs up students, payments, student_files and email_sends into schema "backup" first
--   * new = no strmera student with the same Student ID, and no strmera student with the same email and name
--     (a Project1 row re-entered with a new Student ID is the same person: skipped and listed in private.project1_review)
--   * for the new students only: their ticked Project1 payments (plan amounts), Drive file links and sent-email dates
-- Run in the SQL Editor:  select private.project1_add_new_students();

create or replace function private.project1_add_new_students() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  pulled timestamptz := (select max(pulled_at) from public.project1_staging where tab = 'Students');
  plans jsonb := (select value from public.settings where key = 'pay_plans');
  sfx text := to_char(now() at time zone 'America/Los_Angeles', 'YYYYMMDD_HH24MI');
  t text;
  out jsonb := '{}';
  cnt int;
begin
  if pulled is null or pulled < now() - interval '3 hours' then
    raise exception 'The Project1 copy is older than 3 hours. Refresh it first, then run this again.';
  end if;

  create temp table p on commit drop as
  select g.row_num as n, g.data as s,
         case when private.v(g.data, 'Program') ilike 'in%person%' then 'in_person' else 'hybrid' end as program,
         private.parse_sheet_date(private.v(g.data, 'Start Date'), 2026) as start_date,
         case lower(coalesce(private.v(g.data, 'Clinical Preference'), '')) when 'weekend' then 'weekend' when 'weekday' then 'weekday' end as sched,
         private.v(g.data, 'Clinical Location') as site_raw,
         lower(private.v(g.data, 'Email')) as email,
         private.v(g.data, 'Student ID') as code,
         null::uuid as sid
  from public.project1_staging g
  where g.tab = 'Students' and coalesce(private.v(g.data, 'Last Name'), private.v(g.data, 'First Name')) is not null
    and coalesce(private.v(g.data, 'Student ID'), private.v(g.data, 'Email')) is not null;

  -- Already in strmera: same Student ID, or (no ID) same email
  delete from p where exists (select 1 from public.students x where (p.code is not null and x.student_code = p.code) or (p.code is null and lower(x.email) = p.email));
  -- Same person under a new Project1 Student ID: same email and same name. Skip, and list for staff.
  insert into private.project1_review (area, record_id, name, field, strmera_value, project1_value)
  select 'student', x.id::text, x.first_name || ' ' || x.last_name, 'student_code', x.student_code, p.code
  from p join public.students x on lower(x.email) = p.email
   and lower(btrim(x.first_name)) = lower(btrim(coalesce(private.v(p.s, 'First Name'), '')))
   and lower(btrim(x.last_name)) = lower(btrim(coalesce(private.v(p.s, 'Last Name'), '')));
  get diagnostics cnt = row_count;
  out := out || jsonb_build_object('skipped_same_person_new_id', cnt);
  delete from p where exists (select 1 from public.students x where lower(x.email) = p.email
    and lower(btrim(x.first_name)) = lower(btrim(coalesce(private.v(p.s, 'First Name'), '')))
    and lower(btrim(x.last_name)) = lower(btrim(coalesce(private.v(p.s, 'Last Name'), ''))));
  delete from p where n in (select n from (select n, row_number() over (partition by coalesce(code, email) order by n) rn from p) z where rn > 1);

  if not exists (select 1 from p) then
    return out || jsonb_build_object('students_added', 0);
  end if;

  foreach t in array array['students', 'payments', 'student_files', 'email_sends'] loop
    execute format('create table backup.%I as table public.%I', t || '_' || sfx, t);
  end loop;
  out := out || jsonb_build_object('backup_suffix', sfx);

  alter table p add column end_date date, add column cohort_id bigint, add column site_id bigint;
  update p set end_date = case when e < start_date then (e + interval '1 year')::date else e end
  from (select n as n2, private.parse_sheet_date(private.v(s, 'End Date'), coalesce(extract(year from start_date)::int, 2026)) as e from p) z
  where z.n2 = p.n;
  update p set cohort_id = (select c.id from public.cohorts c where c.program = p.program and c.start_date = p.start_date limit 1),
               site_id = (select x.id from public.sites x where x.name = p.site_raw or private.site_key(x.name) = private.site_key(p.site_raw)
                          order by (x.name = p.site_raw) desc, x.active desc, x.id limit 1);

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
  from p;
  get diagnostics cnt = row_count;
  out := out || jsonb_build_object('students_added', cnt);
  update p set sid = x.id from public.students x where x.source_row = p.n and x.created_at >= now() - interval '1 minute'
    and coalesce(x.student_code, '') = coalesce(p.code, '');

  insert into public.payments (student_id, stage, amount, method, paid_on, note, source, created_by)
  select x.id, t.stage, (plans -> x.pay_plan ->> t.stage)::numeric,
         private.parse_pay_method(t.cmt), private.parse_pay_date(t.cmt, c.start_date),
         left(coalesce(t.cmt, 'Ticked in Project1'), 500), 'import', 'Project1 new students'
  from p join public.students x on x.id = p.sid
  left join public.cohorts c on c.id = x.cohort_id
  cross join lateral (values
    ('registration',  private.b(p.s, 'Registration $200'), private.v(p.s, 'Registration Comment')),
    ('reg_balance',   private.b(p.s, 'Reg Balance $150'),  private.v(p.s, '1st Partial Comment')),
    ('first_partial', private.b(p.s, '1st Partial'),       private.v(p.s, '1st Partial Comment')),
    ('final',         private.b(p.s, '2nd Partial'),       private.v(p.s, '2nd Partial Comment'))
  ) as t(stage, ticked, cmt)
  where t.ticked and coalesce((plans -> x.pay_plan ->> t.stage)::numeric, 0) > 0;
  get diagnostics cnt = row_count;
  out := out || jsonb_build_object('payments_added', cnt,
    'payments_added_total', (select coalesce(sum(y.amount), 0) from public.payments y join p on p.sid = y.student_id));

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
  where private.v(p.s, k.col) is not null and upper(private.v(p.s, k.col)) <> 'FALSE';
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
  where u.url is not null;
  get diagnostics cnt = row_count;
  out := out || jsonb_build_object('files_added', cnt);

  insert into public.activity_log (user_email, action, details) values (private.actor(), 'Project1 new students added', out::text);
  return out;
end $$;

revoke all on function private.project1_add_new_students() from public, anon, authenticated;
