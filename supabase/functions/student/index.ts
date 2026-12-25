// CAL ACE: the student dashboard (jpaulcorpuz-gif.github.io/student).
// Students never read tables directly. They sign in with Supabase Auth (password, or a 6-digit code by email);
// this function matches the signed-in email to their student record and returns only their own data.
//
//   POST start    { email }   make sure the student can sign in, and send a sign-in code (Gmail if connected)
//   POST master   { email, staff_email, password }   staff: open this student's dashboard with the master password
//   GET  me                   everything the dashboard shows
//   POST profile  { phone, address, emergency_name, emergency_phone }   the student's own contact details
//   POST upload   multipart: requirement, file   a requirement document into its Google Drive folder
//   POST receipt  multipart: file, amount, method, paid_on, note   a payment receipt into the Payment receipts folder
//   POST checkin              check in to today's online class (theory or make-up) and get the Zoom link
//   POST material { id }      open a program material: a one-hour link to an uploaded file, or its web link
//   POST my_file              open your own latest upload for a requirement (only while the Requirements update is on)
//   POST cert_283b            download the school-signed 283B (only after an admin released it in the tracker)
//   POST quiz_start { id }    start (or continue) a quiz attempt: its questions without the answers
//   POST quiz_save { attempt, answers }     save answers while working (the page saves as the student goes)
//   POST quiz_submit { attempt, answers }   grade it here; returns the score and the official score
//   POST quiz_review { id }   a passed quiz: the student's own answers, each marked correct or incorrect (never the answer key)
//   GET  room                 LMS v2: the student's classroom (clinicals, Learning Hub, members), once released to them
//   POST room_feed            the Class Feed;  room_post { post_id?, reply_to?, body, media? };  room_edit { id, body };  room_remove { id }
//   POST room_open { id } | { path }   a Learning Hub item or a feed attachment: a one-hour link
//   POST zoom_join { session }   the student's personal Zoom link for the morning (am) or evening (pm) theory session

import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const CLIENT_ID = Deno.env.get("GOOGLE_CLIENT_ID") ?? "";
const CLIENT_SECRET = Deno.env.get("GOOGLE_CLIENT_SECRET") ?? "";
const ALLOWED_ORIGINS = ["https://jpaulcorpuz-gif.github.io", "https://portal.calacenursingacademy.com", "https://calacenursingacademy.com", "http://localhost:5173"];
const TZ = "America/Los_Angeles";

const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }
function cors(req: Request): Record<string, string> {
  const o = req.headers.get("origin") ?? "";
  return { "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(o) ? o : ALLOWED_ORIGINS[0], "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Vary": "Origin" };
}
const json = (req: Request, body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const clean = (v: unknown, max = 200) => String(v ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const validEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);

// Stripe payment links (same as the Apps Script dashboard). Each stage has its own link.
const LINKS = {
  reg_200: "https://pay.calacenursingacademy.com/b/aEU01e2HfbUT8WkaEM",
  reg_50: "https://pay.calacenursingacademy.com/b/fZu8wQ3k54KwfCjdGdfw40F",
  day2_950: "https://pay.calacenursingacademy.com/b/8x200k4o9gte4XF45Dfw40G",     // $150 registration balance + $800 1st partial
  partial_800: "https://pay.calacenursingacademy.com/b/9AQcO0gy57ED3C0dQW",
  final_798: "https://pay.calacenursingacademy.com/b/4gw29m2Hf5wv3C05kr",
  full_1798: "https://pay.calacenursingacademy.com/b/fZe3dqchP9ML6OcbIN",
  balance_1598: "https://pay.calacenursingacademy.com/b/3cIfZibQBccYeyf1Xvfw40y",
};
// The Student Handbook for each program: the same files the two welcome emails attach. Shown only after the registration is paid.
const HANDBOOKS = "https://gtltpewsxxycrmnnhqum.supabase.co/storage/v1/object/public/email-assets/attachments/";
const handbookUrl = (program: unknown) => HANDBOOKS + (program === "in_person" ? "f51becb4-d64d-41b6-a421-b31a0ae649f4.pdf" : "57e40575-90a7-42e7-a3bc-052ed20bcbd5.pdf");
const ATT_KINDS = ["theory", "clin", "makeup", "cmk"];
const cardFee = (a: number) => Math.round(((a + 0.30) / (1 - 0.029) - a) * 100) / 100;
const REQS: [string, string, string][] = [
  ["form_283b", "CDPH 283B form", "Fill in and sign the Certified Nurse Assistant Initial Application on pdfFiller. The office receives it from there."],
  ["live_scan", "Live Scan", "Fingerprint background check."],
  ["tb_test", "TB test", "Tuberculosis test result."],
  ["physical_exam", "Physical exam", "Physical examination form signed by your provider."],
  ["onboarding", "Onboarding letter", "Read and sign every page of the Detailed Student Onboarding document on pdfFiller."],
  ["valid_id", "Valid photo ID", "Driver's license, state ID or passport."],
];
const ONBOARDING_IP = "Read and sign every page of the CNA In-Person Onboarding Letter on pdfFiller.";
const DOCS: Record<string, string> = { live_scan: "Live Scan", "283b_signed": "Signed 283B", physical_exam: "Physical exam", tb_test: "TB test", valid_id: "Valid ID", covid_card: "Covid vaccination card", oasys_proof: "OASYS screenshot" };
// Covid vaccination: only students at the Sacramento sites American River Center and Cedarwood (same rule as the tracker).
const COVID_REQ: [string, string, string] = ["covid_vaccine", "Covid vaccination card", "Your Covid-19 vaccination card or record. Required at your clinical site."];
const covidSite = (site: { name?: string | null; short_name?: string | null } | null) => !!site && /american river|cedarwood/i.test(`${site.name ?? ""} ${site.short_name ?? ""}`);

// The Onboarding letter's pdfFiller link. CNA In-Person has its own letter (settings.onboarding_link_in_person);
// everyone else gets Email Templates > Onboarding link. Only a web address is passed on.
async function onboardingLink(program: unknown): Promise<string | null> {
  const key = program === "in_person" ? "onboarding_link_in_person" : "onboarding_link";
  const { data } = await db.from("settings").select("value").eq("key", key).maybeSingle();
  const url = String(((data?.value ?? {}) as Record<string, unknown>).url ?? "");
  return /^https:\/\/[^\s"<>]+$/i.test(url) ? url : null;
}

// ---------------------------------------------------------------- who is signed in
async function me(req: Request) {
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!jwt) throw new HttpError(401, "Please sign in.");
  const { data } = await db.auth.getUser(jwt);
  const email = data?.user?.email?.toLowerCase();
  if (!email) throw new HttpError(401, "Your sign-in has expired. Please sign in again.");
  const { data: rows } = await db.from("students").select("*").ilike("email", email).order("created_at", { ascending: false });
  const s = (rows ?? []).find(r => !r.withdrawn && !r.dropped) ?? (rows ?? [])[0];
  if (!s) throw new HttpError(404, `We couldn't find a student record for ${email}. Text us at (408) 256-1347.`);
  return s;
}

// ---------------------------------------------------------------- sign-in codes
let gtoken: { value: string; exp: number; account: string } | null = null;
async function gmail(): Promise<{ value: string; account: string } | null> {
  const { data: rows } = await db.from("drive_connection").select("id, refresh_token, account_email, scopes");
  const c = (rows ?? []).find(r => r.id === 2) ?? (rows ?? []).find(r => r.id === 1 && String(r.scopes ?? "").includes("gmail.send"));
  if (!c?.refresh_token) return null;
  if (gtoken && gtoken.account === c.account_email && gtoken.exp > Date.now() + 60_000) return gtoken;
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, refresh_token: c.refresh_token, grant_type: "refresh_token" }) });
  const j = await r.json(); if (!r.ok) return null;
  gtoken = { value: j.access_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000, account: c.account_email };
  return gtoken;
}
const b64u = (s: string) => { const b = new TextEncoder().encode(s); let x = ""; for (const c of b) x += String.fromCharCode(c); return btoa(x).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
const b64 = (s: string) => { const b = new TextEncoder().encode(s); let x = ""; for (const c of b) x += String.fromCharCode(c); return btoa(x); };
async function sendCode(to: string, first: string, code: string, g: { value: string; account: string }) {
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;color:#1e252d"><p>Hi ${first || "there"},</p><p>Your CAL ACE student dashboard sign-in code is:</p>
    <p style="font-size:30px;font-weight:bold;letter-spacing:6px;color:#0F766E;margin:12px 0">${code}</p><p>It works for one hour. If you didn't ask for it, you can ignore this email.</p><p>CAL ACE Nursing Academy</p></div>`;
  const raw = [`From: =?UTF-8?B?${b64("CAL ACE Nursing Academy")}?= <${g.account}>`, `To: ${to}`, `Subject: =?UTF-8?B?${b64(`Your CAL ACE sign-in code: ${code}`)}?=`, "MIME-Version: 1.0",
    "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "", b64(html)].join("\r\n");
  const r = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", { method: "POST", headers: { Authorization: `Bearer ${g.value}`, "Content-Type": "application/json" }, body: JSON.stringify({ raw: b64u(raw) }) });
  if (!r.ok) throw new Error("gmail " + r.status);
}
async function start(req: Request) {
  const { email: e } = await req.json().catch(() => ({}));
  const email = clean(e, 160).toLowerCase();
  if (!validEmail(email)) throw new HttpError(400, "Enter the email you registered with.");
  const { data: rows } = await db.from("students").select("id, first_name").ilike("email", email).limit(1);
  const s = rows?.[0];
  if (!s) return json(req, { ok: true, mode: "none" });   // same answer as a real one, so emails can't be checked one by one
  // Students imported from Project1 have no sign-in yet: create one (no password until they set it).
  const { error: cErr } = await db.auth.admin.createUser({ email, email_confirm: true, user_metadata: { kind: "student" } });
  if (cErr && !/already|registered|exists/i.test(cErr.message)) console.error("createUser", cErr.message);
  const g = await gmail().catch(() => null);
  if (g) {
    const { data: link, error } = await db.auth.admin.generateLink({ type: "magiclink", email });
    const code = link?.properties?.email_otp;
    if (!error && code) { try { await sendCode(email, s.first_name, code, g); return json(req, { ok: true, mode: "code" }); } catch (err) { console.error(err); } }
  }
  return json(req, { ok: true, mode: "supabase" });   // no Gmail sending account: the page asks Supabase to email the code
}

// ---------------------------------------------------------------- the dashboard
// The student's class days. CNA Hybrid students doing clinicals with a later class (or not chosen yet) see theory days
// from their own class and clinical days from the clinical class.
type Day = { day: string; kind: string; label: string | null; detail: string | null };
async function classDays(s: Record<string, any>, track: string): Promise<{ data: Day[] }> {
  if (!s.cohort_id) return { data: [] };
  const q = async (id: number) => ((await db.from("class_days").select("day, kind, label, detail").eq("cohort_id", id).eq("track", track).order("day")).data ?? []) as Day[];
  const split = s.program === "hybrid" && (s.clinical_later || (s.clinical_cohort_id && s.clinical_cohort_id !== s.cohort_id));
  if (!split) return { data: await q(s.cohort_id) };
  const th = await q(s.cohort_id), last = th.filter(d => d.kind === "theory").map(d => d.day).sort().pop() ?? "";
  const theory = th.filter(d => d.kind === "theory" || d.kind === "makeup" || (d.kind === "hol" && d.day <= last));
  if (s.clinical_later) return { data: theory };
  const cl = await q(s.clinical_cohort_id), first = cl.filter(d => d.kind === "clin").map(d => d.day).sort()[0] ?? "9999-12-31";
  return { data: [...theory, ...cl.filter(d => d.kind === "clin" || d.kind === "cmk" || (d.kind === "hol" && d.day >= first))].sort((a, b) => a.day.localeCompare(b.day)) };
}

async function dashboard(req: Request) {
  const s = await me(req), t = today();
  const [{ data: cohort }, { data: site }, { data: pays }, { data: files }, { data: plans }, { data: ann }] = await Promise.all([
    s.cohort_id ? db.from("cohorts").select("id, program, start_date, weekday_end, weekend_end, calendar_title, calendar_note").eq("id", s.cohort_id).maybeSingle() : Promise.resolve({ data: null }),
    s.site_id ? db.from("sites").select("name, short_name, city, address, kind").eq("id", s.site_id).maybeSingle() : Promise.resolve({ data: null }),
    db.from("payments").select("stage, amount, method, paid_on, created_at").eq("student_id", s.id).eq("status", "confirmed").order("paid_on"),
    db.from("student_files").select("kind, file_name, uploaded_at, review_status, review_note, drive_file_id").eq("student_id", s.id).order("uploaded_at", { ascending: false }),
    db.from("settings").select("value").eq("key", "pay_plans").maybeSingle(),
    db.from("announcements").select("id, title, body, pinned, starts_on, created_at, program, cohort_id").lte("starts_on", t).order("pinned", { ascending: false }).order("created_at", { ascending: false }).limit(40),
  ]);
  const track = s.program === "in_person" ? "in_person" : s.schedule === "weekend" ? "weekend" : "weekday";
  const [{ data: days }, { data: room }] = await Promise.all([
    classDays(s, track),
    s.cohort_id && s.site_id && s.schedule ? db.from("classrooms").select("link, code").eq("cohort_id", s.cohort_id).eq("site_id", s.site_id).eq("schedule", s.schedule).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const [{ data: att }, { data: attCfg }, { data: prog }, { data: mats }] = await Promise.all([
    db.from("attendance").select("day, kind, status, source, checked_in_at, note").eq("student_id", s.id),   // empty until the attendance SQL is run
    db.from("settings").select("value").eq("key", "attendance").maybeSingle(),
    // The published Program Schedule for this start date and schedule (empty until the Academic Workspace SQL is run)
    s.cohort_id ? db.from("program_schedules").select("version, published, published_at").eq("cohort_id", s.cohort_id).eq("track", track).maybeSingle() : Promise.resolve({ data: null }),
    // Program Materials for this student's program (empty until the Program Materials SQL is run)
    db.from("materials").select("*").in("program", [s.program, "all"]).eq("archived", false).order("sort").order("id")]);
  const quizOn = await quizzesOn(s.id);   // Quizzes switch: off = "Coming soon" in the portal
  const quizzes = s.withdrawn || s.dropped || !quizOn ? [] : await quizSummary(s, track, (prog?.published as Record<string, unknown>[]) ?? []);
  const members = await membersFor(s, track, (prog?.published as Record<string, unknown>[]) ?? []);
  const zoomOn = s.withdrawn || s.dropped ? null : await zoomSessions(s, track);
  const { data: annEnds } = await db.from("announcements").select("id, ends_on");
  const endsOf = new Map((annEnds ?? []).map(a => [a.id, a.ends_on]));

  // Payments: what each stage costs on this student's plan, what's paid, and the next card link.
  const plan = ((plans?.value ?? {}) as Record<string, Record<string, number>>)[s.pay_plan] ?? {};
  const STAGES: [string, string][] = [["registration", "Registration"], ["reg_balance", "Registration balance"], ["first_partial", "1st partial payment"], ["final", "Final payment"]];
  const paidBy = (k: string) => (pays ?? []).filter(p => p.stage === k).reduce((t2, p) => t2 + Number(p.amount || 0), 0);
  const stages = STAGES.filter(([k]) => Number(plan[k] || 0) > 0).map(([k, label]) => { const due = Number(plan[k]), paid = paidBy(k); return { key: k, label, due, paid, open: Math.max(0, due - paid) }; });
  // Fees, add-ons, discounts and credits (Billing part 4) change what is owed; tuition and the plan stay the same.
  const { data: adj } = await db.from("billing_adjustments").select("kind, amount").eq("student_id", s.id).eq("status", "active");
  const adjNet = (adj ?? []).reduce((a, x) => a + (x.kind === "charge" ? 1 : -1) * Number(x.amount || 0), 0);
  const total = Math.round((stages.reduce((a, x) => a + x.due, 0) + adjNet) * 100) / 100, paidTotal = (pays ?? []).reduce((a, p) => a + Number(p.amount || 0), 0), balance = Math.max(0, Math.round((total - paidTotal) * 100) / 100);
  const next = stages.find(x => x.open > 0);
  const opts: { label: string; amount: number; link: string }[] = [];
  if (next && balance > 0) {
    const promo = s.pay_plan === "promo_50" || s.pay_plan === "in_person";
    if (next.key === "registration") opts.push({ label: "Registration fee", amount: next.due, link: next.due <= 50 ? LINKS.reg_50 : LINKS.reg_200 });
    else if ((next.key === "reg_balance" || next.key === "first_partial") && promo && paidBy("reg_balance") === 0 && paidBy("first_partial") === 0) opts.push({ label: "Registration balance + 1st partial", amount: 950, link: LINKS.day2_950 });
    else if (next.key === "first_partial") opts.push({ label: "1st partial payment", amount: 800, link: LINKS.partial_800 });
    else if (next.key === "final") opts.push({ label: "Final payment", amount: 798, link: LINKS.final_798 });
    if (paidTotal === 0 && total === 1798) opts.push({ label: "Pay in full", amount: 1798, link: LINKS.full_1798 });
    else if (s.pay_plan === "standard" && paidBy("registration") >= 200 && balance === 1598) opts.push({ label: "Pay the remaining balance", amount: 1598, link: LINKS.balance_1598 });
  }
  const withEmail = (u: string) => `${u}?prefilled_email=${encodeURIComponent(s.email ?? "")}`;
  // The Student Handbook opens once the registration payment is confirmed (the whole registration installment on the
  // student's plan; on a plan without one, any confirmed payment). The link is only sent to students who qualify.
  const reg = stages.find(x => x.key === "registration");
  const regPaid = reg ? reg.open <= 0.005 : paidTotal > 0;
  // Attendance: every theory / clinical / make-up day on the student's calendar, with what's recorded.
  // A past theory or clinical day with nothing recorded counts as absent.
  const recs = new Map((att ?? []).map(a => [`${a.day}|${a.kind}`, a]));
  const attDays = (days ?? []).filter(d => ATT_KINDS.includes(d.kind)).map(d => {
    const r = recs.get(`${d.day}|${d.kind}`), required = d.kind === "theory" || d.kind === "clin";
    return { day: d.day, kind: d.kind, label: d.label, status: r ? r.status : d.day < t ? (required ? "absent" : "none") : d.day === t ? "today" : "upcoming",
      self: r?.source === "student", at: r?.checked_in_at ?? null, note: r?.source === "staff" ? r.note : null };
  });
  const cfgA = (attCfg?.value ?? {}) as Record<string, unknown>;
  const todayOnline = attDays.find(x => x.day === t && (x.kind === "theory" || x.kind === "makeup"));
  const checkedIn = todayOnline?.status === "present";

  // Live Scan, TB test and Physical exam files the student uploaded wait for staff review (student_files.review_status).
  // With the Requirements update on (settings.features.requirements) that goes for every upload, and OASYS needs a number and a screenshot.
  const strict = await reqsOn(s.id);
  const fileOf = (k: string) => (files ?? []).find(f => f.kind === (k === "oasys" ? "oasys_proof" : REQ_TO_KIND[k]));
  const schoolCopy = (files ?? []).some(f => f.kind === "283b_final");
  const reviewOf = (k: string) => { const f = fileOf(k); return f?.review_status === "pending" ? "pending" : f?.review_status === "rejected" && !s[k] ? "rejected" : null; };
  const annList = (ann ?? []).filter(a => (!a.program || a.program === s.program) && (!a.cohort_id || a.cohort_id === s.cohort_id) && (!endsOf.get(a.id) || endsOf.get(a.id)! >= t))
    .map(a => ({ id: a.id, title: a.title, body: a.body, pinned: a.pinned, date: a.starts_on }));
  const end = s.end_date || (cohort ? (track === "weekend" ? cohort.weekend_end : cohort.weekday_end) : null);
  return json(req, {
    student: { first_name: s.first_name, last_name: s.last_name, email: s.email, phone: s.phone, address: s.address, date_of_birth: s.date_of_birth, gender: s.gender,
      emergency_name: s.emergency_name, emergency_phone: s.emergency_phone, program: s.program, schedule: s.schedule, waitlist: s.waitlist, withdrawn: s.withdrawn || s.dropped,
      student_code: s.student_code, oasys_status: s.oasys_status, oasys_number: s.oasys_number, orientation: s.orientation },
    cohort: cohort ? { start: cohort.start_date, end, title: cohort.calendar_title, note: cohort.calendar_note } : null,
    site: site ? { name: String(site.name || "").replace(/^Group\s+/i, "").replace(/\s+-\s+[^-]+$/, ""), address: site.address, city: site.city, kind: site.kind } : null,
    classroom: room && (room.link || room.code) ? room : null,
    onboarding_link: await onboardingLink(s.program),   // the pdfFiller letter for the student's program
    days: days ?? [], track,
    requirements: (covidSite(site) ? [...REQS, COVID_REQ] : REQS).map(([k, label, help]) => ({ key: k, label, help: k === "onboarding" && s.program === "in_person" ? ONBOARDING_IP : help, done: !!s[k], upload: k in REQ_TO_KIND && k !== "form_283b", file: fileOf(k)?.file_name ?? null,
      review: reviewOf(k), review_note: reviewOf(k) === "rejected" ? fileOf(k)?.review_note ?? null : null,
      ...(strict ? { view: !!fileOf(k)?.drive_file_id, ...(k === "form_283b" && s[k] && schoolCopy ? { upload: false } : {}) } : {}) })),
    // Only sent while the Requirements update is on: the dashboard then shows Not submitted / Pending review / Cleared.
    req_update: strict ? { oasys: { done: !!s.oasys && reviewOf("oasys") !== "pending", review: reviewOf("oasys"), review_note: reviewOf("oasys") === "rejected" ? fileOf("oasys")?.review_note ?? null : null,
      file: fileOf("oasys")?.file_name ?? null, view: !!fileOf("oasys")?.drive_file_id } } : null,
    progress: { theory: !!s.theory_attendance, clinical: !!s.clinical_attendance, quizzes: !!s.quizzes, final_exam: !!s.final_exam, skills: !!s.skills_checklist },
    payments: { stages, total, paid: paidTotal, balance, history: (pays ?? []).map(p => ({ stage: p.stage, amount: Number(p.amount), method: p.method, date: p.paid_on || String(p.created_at).slice(0, 10) })),
      options: opts.map(o => ({ ...o, card_fee: cardFee(o.amount), link: withEmail(o.link) })),
      receipts: (files ?? []).filter(f => f.kind === "receipt").map(f => ({ name: f.file_name, date: String(f.uploaded_at).slice(0, 10) })) },
    documents: (files ?? []).filter(f => f.kind !== "receipt" && f.kind !== "283b_final").map(f => ({ kind: DOCS[f.kind] ?? f.kind, name: f.file_name, date: String(f.uploaded_at).slice(0, 10), review: f.review_status === "approved" ? null : f.review_status })),
    announcements: annList,
    handbook: regPaid ? { url: handbookUrl(s.program) } : { locked: true, registration_due: reg ? Math.round(reg.open * 100) / 100 : null },
    attendance: { days: attDays, enabled: cfgA.checkin !== false && !(s.withdrawn || s.dropped),
      today: todayOnline ? { kind: todayOnline.kind, label: todayOnline.label, status: todayOnline.status, checked_in: checkedIn, zoom: checkedIn && !zoomOn ? zoomLinkFor(cfgA, s.program) : null, zoom_on: zoomLinkOn(cfgA, s.program) } : null,
      // Zoom attendance: AM and PM sessions with personal join links (POST zoom_join); replaces check-in for this start date.
      zoom: zoomOn ? { sessions: (["am", "pm"] as const).filter(x => zoomOn.includes(x)).map(x => ({ session: x, label: x === "am" ? "Morning session" : "Evening session", time: x === "am" ? "9:00 AM - 1:00 PM PT" : "5:00 PM - 9:00 PM PT" })) } : null },
    schedule: prog && prog.version > 0 && Array.isArray(prog.published) && !s.withdrawn && !s.dropped
      ? { version: prog.version, published_at: prog.published_at, items: prog.published } : null,
    // Only what's published (or scheduled and due) and meant for this student. Uploaded files open through POST material.
    materials: s.withdrawn || s.dropped ? [] : (mats ?? []).filter(m => materialFor(m, s)).map(m => ({ id: m.id, section: m.section, module: m.module, topic: m.topic,
      kind: m.kind, title: m.title, description: m.description, url: m.file_path ? null : m.url, file: m.file_path ? (m.file_name || "File") : null, size: m.file_size })),
    quizzes, quizzes_on: quizOn, quiz_pass: QZ_PASS, members,
    // Your 283B: what's left until the school can release the signed 283B, then a download once an admin releases it.
    cert_283b: s.withdrawn || s.dropped ? null : (() => {
      const missing = REQS.filter(([k]) => !s[k]).map(([k, l]) => reviewOf(k) === "pending" ? l + " (under review)" : l);
      const items = [
        { label: "Requirements", done: !missing.length, detail: missing.length ? "Missing " + missing.join(", ") : "" },
        { label: "Module quizzes", done: !!s.quizzes, detail: "" },
        { label: "Final exam", done: !!s.final_exam, detail: "" },
        { label: "Attendance", done: !!(s.theory_attendance && s.clinical_attendance), detail: !s.theory_attendance && !s.clinical_attendance ? "Theory and clinical" : !s.theory_attendance ? "Theory" : !s.clinical_attendance ? "Clinical" : "" },
        { label: "Skills checklist", done: !!s.skills_checklist, detail: "" },
        { label: "Payments", done: balance <= 0.005, detail: balance > 0.005 ? `$${balance.toFixed(2)} balance` : "" },
      ];
      const released = !!s.cert_283b_released_at && (files ?? []).some(f => f.kind === "283b_final");
      return { released, released_at: released ? s.cert_283b_released_at : null, items, complete: items.every(i => i.done) };
    })(),
    // The new menu and bell (Look and messages): off unless an admin turned it on.
    look: await lookOn(s.id),
    today: t,
  });
}

// ---------------------------------------------------------------- Your 283B
// The school-signed 283B, streamed from Google Drive, only after an admin has released it in the tracker.
async function cert283b(req: Request) {
  const s = await me(req);
  if (!s.cert_283b_released_at || s.withdrawn || s.dropped) throw new HttpError(403, "Your 283B isn't ready yet. We'll email you when it is.");
  const { data: f } = await db.from("student_files").select("drive_file_id, file_name").eq("student_id", s.id).eq("kind", "283b_final").order("uploaded_at", { ascending: false }).limit(1).maybeSingle();
  if (!f?.drive_file_id) throw new HttpError(404, "We couldn't find your 283B file. Text us at (408) 256-1347.");
  const r = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(f.drive_file_id)}?alt=media&supportsAllDrives=true`, { headers: { Authorization: `Bearer ${await driveToken()}` } });
  if (!r.ok) throw new HttpError(502, "We couldn't open your 283B right now. Please try again in a few minutes.");
  await db.from("activity_log").insert({ user_email: `Student: ${s.email}`, action: "Final 283B downloaded", student_id: s.id, student_name: `${s.last_name}, ${s.first_name}`, details: f.file_name ?? "" });
  return new Response(r.body, { headers: { ...cors(req), "Content-Type": r.headers.get("content-type") ?? "application/pdf",
    "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(f.file_name ?? "283B.pdf")}`, "Access-Control-Expose-Headers": "content-disposition", "Cache-Control": "private, no-store" } });
}

// ---------------------------------------------------------------- the Requirements update (Dec 14 handoff): off unless an admin turned it on
async function reqsOn(id: string): Promise<boolean> {
  const { data, error } = await db.rpc("student_reqs_on", { p_student: id });
  if (error) console.error("student_reqs_on", error.message);
  return data === true;
}
// The Quizzes switch (settings.features.quizzes): off unless an admin turned it on.
async function quizzesOn(id: string): Promise<boolean> {
  const { data, error } = await db.rpc("student_quizzes_on", { p_student: id });
  if (error) console.error("student_quizzes_on", error.message);
  return data === true;
}
async function quizGate(s: Record<string, unknown>) {
  if (!(await quizzesOn(String(s.id)))) throw new HttpError(403, "Quizzes are coming soon. They'll open here once CAL ACE turns them on.");
}
async function lookOn(id: string): Promise<boolean> {
  const { data, error } = await db.rpc("student_look", { p_student: id });
  if (error) console.error("student_look", error.message);
  return data === true;
}
// The student's own latest file for one requirement, streamed from Google Drive.
async function myFile(req: Request) {
  const s = await me(req);
  if (!await reqsOn(s.id)) throw new HttpError(403, "Opening your files here isn't available yet.");
  const d = await req.json().catch(() => ({})), k = String(d.requirement ?? ""), kind = k === "oasys" ? "oasys_proof" : Object.hasOwn(REQ_TO_KIND, k) ? REQ_TO_KIND[k] : null;
  if (!kind) throw new HttpError(400, "Choose a document to open.");
  const { data: f } = await db.from("student_files").select("drive_file_id, file_name").eq("student_id", s.id).eq("kind", kind).order("uploaded_at", { ascending: false }).limit(1).maybeSingle();
  if (!f) throw new HttpError(404, "There's no file for this yet.");
  if (!f.drive_file_id) throw new HttpError(404, "This copy is kept at the office. Text us at (408) 256-1347 if you need it.");
  const r = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(f.drive_file_id)}?alt=media&supportsAllDrives=true`, { headers: { Authorization: `Bearer ${await driveToken()}` } });
  if (!r.ok) { console.error("my_file", r.status); throw new HttpError(502, "We couldn't open your file right now. Please try again in a few minutes."); }
  return new Response(r.body, { headers: { ...cors(req), "Content-Type": r.headers.get("content-type") ?? "application/octet-stream",
    "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(f.file_name ?? "document")}`, "Access-Control-Expose-Headers": "content-disposition", "Cache-Control": "private, no-store" } });
}

// ---------------------------------------------------------------- requirement uploads
// Same as a staff upload from the tracker: the file goes into that document's Google Drive folder as
// "{First Last} - {Start Date}.ext", the database ticks the requirement (Live Scan, TB test and
// Physical exam wait for staff to approve them first), and the student's earlier file for it goes to Drive's trash.
const UPLOAD_KINDS: Record<string, string> = { live_scan: "Live Scan", "283b_signed": "Signed 283B", physical_exam: "Physical exam", tb_test: "TB test", valid_id: "Valid ID", covid_card: "Covid vaccination card" };
const REQ_TO_KIND: Record<string, string> = { live_scan: "live_scan", form_283b: "283b_signed", physical_exam: "physical_exam", tb_test: "tb_test", valid_id: "valid_id", covid_vaccine: "covid_card" };
// Covid cards go into a "Covid vaccination cards" folder made inside the TB test folder the first time (the tracker does the same).
// OASYS screenshots get an "OASYS screenshots" folder inside the Signed 283B folder, the same way.
async function subFolder(folders: Record<string, { id: string; name: string }>, key: "covid_card" | "oasys_proof"): Promise<{ id: string; name: string } | null> {
  const [inside, title] = key === "covid_card" ? ["tb_test", "Covid vaccination cards"] : ["283b_signed", "OASYS screenshots"];
  if (folders[key]?.id) return folders[key];
  if (!folders[inside]?.id) return null;
  const r = await fetch("https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&fields=id,name", { method: "POST", headers: { Authorization: `Bearer ${await driveToken()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ name: title, mimeType: "application/vnd.google-apps.folder", parents: [folders[inside].id] }) });
  if (!r.ok) { console.error("folder", key, r.status, await r.text().catch(() => "")); return null; }
  const g = await r.json(), made = { id: String(g.id), name: String(g.name || title) };
  const { data: now } = await db.from("settings").select("value").eq("key", "drive_folders").maybeSingle();
  await db.from("settings").upsert({ key: "drive_folders", value: { ...((now?.value ?? {}) as Record<string, unknown>), [key]: made } });
  return made;
}
const UP_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/heic", "image/heif", "image/webp"];
let dtoken: { value: string; exp: number } | null = null;
async function driveToken(): Promise<string> {
  if (dtoken && dtoken.exp > Date.now() + 60_000) return dtoken.value;
  const { data } = await db.from("drive_connection").select("refresh_token").eq("id", 1).maybeSingle();
  if (!data?.refresh_token) throw new HttpError(503, "Uploads are paused right now. Email your document to docs@cna.school instead.");
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, refresh_token: data.refresh_token, grant_type: "refresh_token" }) });
  const j = await r.json(); if (!r.ok) throw new HttpError(503, "Uploads are paused right now. Email your document to docs@cna.school instead.");
  dtoken = { value: j.access_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000 }; return dtoken.value;
}
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const long = (iso: string | null) => { if (!iso) return "No start date"; const [y, m, d] = iso.split("-").map(Number); return `${MONTHS[m - 1]} ${d}, ${y}`; };
const extOf = (name: string, type: string) => { const m = name.match(/\.([A-Za-z0-9]{1,5})$/); return m ? "." + m[1].toLowerCase() : ({ "application/pdf": ".pdf", "image/jpeg": ".jpg", "image/png": ".png", "image/heic": ".heic", "image/heif": ".heif", "image/webp": ".webp" } as Record<string, string>)[type] ?? ""; };
async function trash(token: string, id: string | null) { if (id) await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?supportsAllDrives=true`, { method: "PATCH", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ trashed: true }) }).catch(() => null); }
// Checks the file and saves it in that document's Drive folder. Returns Drive's answer (id, name, link, size).
async function toDrive(s: Row, kind: string, file: FormDataEntryValue | null) {
  if (!(file instanceof File) || !file.size) throw new HttpError(400, "Choose a file to upload.");
  if (file.size > 10 * 1024 * 1024) throw new HttpError(413, "Files can be up to 10 MB. Try a smaller photo or a PDF.");
  if (file.type && !UP_TYPES.includes(file.type)) throw new HttpError(415, "Upload a PDF or a photo (JPG, PNG or HEIC).");
  const { data: fs } = await db.from("settings").select("value").eq("key", "drive_folders").maybeSingle();
  const all = (fs?.value ?? {}) as Record<string, { id: string; name: string }>;
  const folder = kind === "covid_card" || kind === "oasys_proof" ? await subFolder(all, kind) : all[kind];
  if (!folder?.id) throw new HttpError(503, `Uploads for ${DOCS[kind]} aren't set up yet. Email it to docs@cna.school instead.`);
  const { data: c } = s.cohort_id ? await db.from("cohorts").select("start_date").eq("id", s.cohort_id).maybeSingle() : { data: null };
  const full = `${s.first_name} ${s.last_name}`.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim();
  const name = `${full} - ${long(c?.start_date ?? null)}${extOf(file.name, file.type)}`, type = file.type || "application/octet-stream";
  const token = await driveToken(), boundary = "calace" + crypto.randomUUID().replace(/-/g, "");
  const meta = JSON.stringify({ name, parents: [folder.id], mimeType: type, description: `Uploaded by the student (${s.email}) from the student dashboard${s.student_code ? " for " + s.student_code : ""}` });
  const up = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,name,webViewLink,size", {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": `multipart/related; boundary=${boundary}` },
    body: new Blob([`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: ${type}\r\n\r\n`, file, `\r\n--${boundary}--`]) });
  if (!up.ok) { console.error("drive upload", up.status, await up.text().catch(() => "")); throw new HttpError(502, "We couldn't save your file just now. Try again in a minute, or email it to docs@cna.school."); }
  const g = await up.json();
  return { id: String(g.id), name: String(g.name), link: g.webViewLink as string, size: Number(g.size ?? file.size) };
}
async function upload(req: Request) {
  const s = await me(req);
  if (s.withdrawn || s.dropped) throw new HttpError(403, "Your enrollment isn't active. Text us at (408) 256-1347.");
  const form = await req.formData();
  const kind = REQ_TO_KIND[String(form.get("requirement") ?? "")], file = form.get("file");
  if (!kind) throw new HttpError(400, "This requirement can't be uploaded here.");
  if (kind === "283b_signed") throw new HttpError(400, "Fill in and sign your 283B on pdfFiller from the Requirements page. The office receives it from there.");
  if (kind === "covid_card") {
    const { data: st } = s.site_id ? await db.from("sites").select("name, short_name").eq("id", s.site_id).maybeSingle() : { data: null };
    if (!covidSite(st)) throw new HttpError(400, "Your clinical site doesn't need a Covid vaccination card.");
  }
  if (kind === "283b_signed" && s.form_283b && await reqsOn(s.id)) {
    const { data: fin } = await db.from("student_files").select("id").eq("student_id", s.id).eq("kind", "283b_final").limit(1);
    if (fin?.length) throw new HttpError(403, "The school has already signed your 283B, so it can't be replaced. Text us at (408) 256-1347 if something is wrong.");
  }
  const g = await toDrive(s, kind, file);
  const { data: old } = await db.from("student_files").select("id, drive_file_id").eq("student_id", s.id).eq("kind", kind);
  const { error } = await db.from("student_files").insert({ student_id: s.id, kind, url: g.link, file_name: g.name, size_bytes: g.size, drive_file_id: g.id, uploaded_by: `Student: ${s.email}` });
  const token = await driveToken();
  if (error) { await trash(token, g.id); console.error(error); throw new HttpError(500, "We couldn't save your file just now. Please try again."); }
  for (const o of old ?? []) { await trash(token, o.drive_file_id); await db.from("student_files").delete().eq("id", o.id); }
  await db.from("activity_log").insert({ user_email: String(s.email), action: "Student uploaded a document", student_id: s.id, student_name: `${s.last_name}, ${s.first_name}`, details: `${UPLOAD_KINDS[kind]} from the student dashboard: ${g.name}` });
  return json(req, { ok: true, name: g.name, replaced: (old ?? []).length });
}

// ---------------------------------------------------------------- payment receipts
// Saved in the "Payment receipts" Drive folder (chosen on the Google Cloud page). Every receipt is kept; staff check it and
// record the payment themselves. The office gets an email about it when a Gmail sending account is connected.
const METHODS: Record<string, string> = { zelle: "Zelle", check: "Check", cash: "Cash", card: "Card", other: "Other" };
async function receipt(req: Request) {
  const s = await me(req);
  const form = await req.formData();
  const file = form.get("file"), method = METHODS[String(form.get("method") ?? "")] ?? "Other";
  const amount = Math.round(Number(String(form.get("amount") ?? "").replace(/[^0-9.]/g, "")) * 100) / 100;
  const paidOn = /^\d{4}-\d{2}-\d{2}$/.test(String(form.get("paid_on") ?? "")) ? String(form.get("paid_on")) : today();
  const note = clean(form.get("note"), 200), reference = clean(form.get("reference"), 80);
  if (!(file instanceof File) || !file.size) throw new HttpError(400, "Choose your receipt (a photo or PDF).");
  if (file.size > 10 * 1024 * 1024) throw new HttpError(413, "Files can be up to 10 MB. Try a smaller photo or a PDF.");
  if (file.type && !UP_TYPES.includes(file.type)) throw new HttpError(415, "Upload a PDF or a photo (JPG, PNG or HEIC).");
  if (!(amount > 0) || amount > 5000) throw new HttpError(400, "Enter the amount you paid.");
  if (paidOn > today()) throw new HttpError(400, "The payment date can't be in the future.");
  const { data: fs } = await db.from("settings").select("value").eq("key", "drive_folders").maybeSingle();
  const folder = ((fs?.value ?? {}) as Record<string, { id: string; name: string }>).receipt;
  if (!folder?.id) throw new HttpError(503, "Receipt uploads aren't set up yet. Email your receipt to calace@cna.school instead.");
  const full = `${s.first_name} ${s.last_name}`.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim();
  const name = `${full} - Receipt ${long(paidOn)} - ${method} $${amount.toFixed(amount % 1 ? 2 : 0)}${extOf(file.name, file.type)}`, type = file.type || "application/octet-stream";
  const token = await driveToken(), boundary = "calace" + crypto.randomUUID().replace(/-/g, "");
  const meta = JSON.stringify({ name, parents: [folder.id], mimeType: type, description: `Payment receipt uploaded by the student (${s.email}) from the student dashboard${note ? ". Note: " + note : ""}` });
  const up = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,name,webViewLink,size", {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": `multipart/related; boundary=${boundary}` },
    body: new Blob([`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: ${type}\r\n\r\n`, file, `\r\n--${boundary}--`]) });
  if (!up.ok) { console.error("receipt upload", up.status, await up.text().catch(() => "")); throw new HttpError(502, "We couldn't save your receipt just now. Try again in a minute, or email it to calace@cna.school."); }
  const g = await up.json();
  const { error } = await db.from("student_files").insert({ student_id: s.id, kind: "receipt", url: g.webViewLink, file_name: g.name, size_bytes: Number(g.size ?? file.size), drive_file_id: g.id, uploaded_by: `Student: ${s.email}` });
  if (error) { await trash(token, g.id); console.error(error); throw new HttpError(500, "We couldn't save your receipt just now. Please try again."); }
  const what = `$${amount.toFixed(2)} by ${method} on ${long(paidOn)}${reference ? ` ref ${reference}` : ""}${note ? ` (${note})` : ""}`;
  await db.from("activity_log").insert({ user_email: String(s.email), action: "Student uploaded a payment receipt", student_id: s.id, student_name: `${s.last_name}, ${s.first_name}`, details: what });
  // Zelle, check and cash proof becomes a payment waiting for staff to verify (Billing & Payments -> Pending Verification).
  // It doesn't count toward the balance until someone confirms the money arrived.
  const ledgerMethod = ({ Zelle: "zelle", Check: "check", Cash: "cash" } as Record<string, string>)[method];
  if (ledgerMethod) {
    const { data: plans } = await db.from("settings").select("value").eq("key", "pay_plans").maybeSingle();
    const plan = ((plans?.value ?? {}) as Record<string, Record<string, number>>)[s.pay_plan] ?? {};
    const { data: done } = await db.from("payments").select("stage, amount, status").eq("student_id", s.id);
    const paidFor = (k: string) => (done ?? []).filter(p => p.stage === k && (p.status ?? "confirmed") !== "rejected").reduce((t, p) => t + Number(p.amount), 0);
    const stage = ["registration", "reg_balance", "first_partial", "final"].find(k => Number(plan[k] ?? 0) > paidFor(k)) ?? "final";
    const { error: pe } = await db.from("payments").insert({ student_id: s.id, stage, amount, method: ledgerMethod, paid_on: paidOn, source: "manual", status: "pending",
      reference: reference || null, description: "Submitted in the Student Portal", note: note || null, proof_url: g.webViewLink, proof_file_id: g.id, created_by: `Student: ${s.email}` });
    if (pe) console.error("pending payment", pe.message);
  }
  // Let the office know (only when a Gmail sending account is connected).
  try {
    const gm = await gmail();
    if (gm) {
      const html = `<div style="font-family:Arial,sans-serif;font-size:14px"><p><b>${full}</b> (${s.email}) uploaded a payment receipt from the student dashboard:</p><p style="font-size:16px"><b>${what.replace(/</g, "&lt;")}</b></p>
        <p>File: <a href="${g.webViewLink}">${g.name}</a></p><p>${ledgerMethod ? "It's waiting in the tracker under Billing &amp; Payments &rarr; Pending Verification. Confirm it once the money has arrived." : "Check it, then record the payment on the student's Billing tab in the tracker."}</p></div>`;
      const raw = [`From: =?UTF-8?B?${b64("CAL ACE Tracker")}?= <${gm.account}>`, "To: calace@cna.school", `Subject: =?UTF-8?B?${b64(`Payment receipt: ${full}, $${amount.toFixed(2)} ${method}`)}?=`, "MIME-Version: 1.0", "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "", b64(html)].join("\r\n");
      await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", { method: "POST", headers: { Authorization: `Bearer ${gm.value}`, "Content-Type": "application/json" }, body: JSON.stringify({ raw: b64u(raw) }) });
    }
  } catch (e) { console.error("receipt notice", e); }
  return json(req, { ok: true, name: g.name });
}

// ---------------------------------------------------------------- class check-in
// On a theory (or make-up) day the student checks in any time that day (Pacific time) and gets the class Zoom link.
// Clinical days are marked by staff in the tracker.
// ---------------------------------------------------------------- Zoom attendance
// When Zoom attendance is on and the student's start date has meetings, theory class is joined with a personal link
// (so Zoom's report knows who they are) and hours come from Zoom, not check-in. Returns the sessions available, or null.
async function zoomSessions(s: Record<string, unknown>, track: string): Promise<string[] | null> {
  if (!s.cohort_id || s.program !== "hybrid") return null;
  const [{ data: cfg }, { data: ms }] = await Promise.all([
    db.from("settings").select("value").eq("key", "zoom").maybeSingle(),
    db.from("zoom_meetings").select("session").eq("cohort_id", s.cohort_id).eq("track", track).eq("status", "active")]);
  if (!(cfg?.value as Record<string, unknown> | null)?.enabled || !ms?.length) return null;
  return ms.map(m => String(m.session));
}
let ztok: { value: string; exp: number } | null = null;
async function zoomToken() {
  const id = Deno.env.get("ZOOM_ACCOUNT_ID") ?? "", ci = Deno.env.get("ZOOM_CLIENT_ID") ?? "", cs = Deno.env.get("ZOOM_CLIENT_SECRET") ?? "";
  if (!id || !ci || !cs) throw new HttpError(503, "Zoom isn't connected yet. Text us at (408) 256-1347.");
  if (ztok && ztok.exp > Date.now() + 60_000) return ztok.value;
  const r = await fetch(`https://zoom.us/oauth/token?grant_type=account_credentials&account_id=${encodeURIComponent(id)}`, { method: "POST", headers: { Authorization: "Basic " + btoa(`${ci}:${cs}`) } });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new HttpError(502, "We couldn't reach Zoom. Please try again in a minute.");
  ztok = { value: j.access_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000 }; return ztok.value;
}
// The student's personal join link for a session (made with Zoom the first time they ask, if staff haven't already).
async function zoomJoin(req: Request) {
  const s = await me(req), d = await req.json().catch(() => ({}));
  if (s.withdrawn || s.dropped) throw new HttpError(403, "Your enrollment isn't active. Text us at (408) 256-1347.");
  const track = s.program === "in_person" ? "in_person" : s.schedule === "weekend" ? "weekend" : "weekday", sess = d.session === "pm" ? "pm" : "am";
  if (!(await zoomSessions(s, track))) throw new HttpError(409, "Zoom classes aren't set up for your start date yet. Text us at (408) 256-1347.");
  const { data: m } = await db.from("zoom_meetings").select("*").eq("cohort_id", s.cohort_id).eq("track", track).eq("session", sess).eq("status", "active").maybeSingle();
  if (!m) throw new HttpError(404, "That session isn't set up yet. Text us at (408) 256-1347.");
  const { data: have } = await db.from("zoom_registrants").select("join_url").eq("meeting_id", m.id).eq("student_id", s.id).maybeSingle();
  if (have?.join_url) return json(req, { url: have.join_url });
  if (!s.email) throw new HttpError(409, "We need your email on file to make your Zoom link. Text us at (408) 256-1347.");
  const r = await fetch(`https://api.zoom.us/v2/meetings/${m.zoom_id}/registrants`, { method: "POST", headers: { Authorization: "Bearer " + await zoomToken(), "Content-Type": "application/json" },
    body: JSON.stringify({ email: s.email, first_name: s.first_name, last_name: s.last_name }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.join_url) { console.error("zoom register", r.status, j?.message); throw new HttpError(502, "We couldn't make your Zoom link. Please try again in a minute."); }
  await db.from("zoom_registrants").upsert({ meeting_id: m.id, student_id: s.id, registrant_id: String(j.registrant_id ?? j.id), join_url: j.join_url }, { onConflict: "meeting_id,student_id" });
  return json(req, { url: j.join_url });
}

// The Class Zoom link shows after check-in only for the programs ticked on strmera's Attendance page (CNA Hybrid until someone changes it).
const zoomLinkFor = (cfg: Record<string, unknown>, program: unknown) => {
  const on = (cfg.zoom_programs ?? { hybrid: true }) as Record<string, unknown>;
  return on[String(program)] === true ? String(cfg.zoom_url || "") || null : null;
};
const zoomLinkOn = (cfg: Record<string, unknown>, program: unknown) => ((cfg.zoom_programs ?? { hybrid: true }) as Record<string, unknown>)[String(program)] === true;
async function checkin(req: Request) {
  const s = await me(req), t = today();
  if (s.withdrawn || s.dropped) throw new HttpError(403, "Your enrollment isn't active. Text us at (408) 256-1347.");
  if (!s.cohort_id) throw new HttpError(400, "You don't have a start date yet. Text us at (408) 256-1347.");
  const { data: cfg } = await db.from("settings").select("value").eq("key", "attendance").maybeSingle(), c = (cfg?.value ?? {}) as Record<string, unknown>;
  if (c.checkin === false) throw new HttpError(409, "Check-in is turned off right now. Text us at (408) 256-1347.");
  if (await zoomSessions(s, s.program === "in_person" ? "in_person" : s.schedule === "weekend" ? "weekend" : "weekday")) throw new HttpError(409, "Your class attendance is tracked through Zoom. Use the Join Zoom button for your session.");
  const track = s.program === "in_person" ? "in_person" : s.schedule === "weekend" ? "weekend" : "weekday";
  const { data: d } = await db.from("class_days").select("day, kind").eq("cohort_id", s.cohort_id).eq("track", track).eq("day", t).in("kind", ["theory", "makeup"]);
  if (!d || !d.length) throw new HttpError(409, "There's no online class on your schedule today.");
  const kind = d.some(x => x.kind === "theory") ? "theory" : "makeup";
  const { data: have } = await db.from("attendance").select("status, source").eq("student_id", s.id).eq("day", t).eq("kind", kind).maybeSingle();
  if (have?.status === "absent" && have.source === "staff") throw new HttpError(409, "CAL ACE marked you absent for today's class. Text us at (408) 256-1347 if that's a mistake.");
  if (!have) {
    const { error } = await db.from("attendance").insert({ student_id: s.id, cohort_id: s.cohort_id, track, day: t, kind, status: "present", source: "student", checked_in_at: new Date().toISOString(), marked_by: `Student: ${s.email}` });
    if (error && !/duplicate/i.test(error.message)) { console.error("checkin", error.message); throw new HttpError(500, "We couldn't check you in. Please try again."); }
  }
  return json(req, { ok: true, zoom: zoomLinkFor(c, s.program) });
}

// ---------------------------------------------------------------- program materials
// A material is for this student when it's published (or scheduled and its time has come), in their program
// (or all programs), and meant for the whole program, their start date, or them by name.
function materialFor(m: Record<string, unknown>, s: Record<string, unknown>) {
  const live = m.status === "published" || (m.status === "scheduled" && !!m.publish_at && Date.parse(String(m.publish_at)) <= Date.now());
  if (!live || m.archived || (m.program !== "all" && m.program !== s.program)) return false;
  if (m.audience === "cohorts") return ((m.cohort_ids as number[]) ?? []).includes(Number(s.cohort_id));
  if (m.audience === "students") return ((m.student_ids as string[]) ?? []).includes(String(s.id));
  return true;
}
// Open an uploaded material: a link that works for one hour, only if the material is for this student.
async function material(req: Request) {
  const s = await me(req);
  if (s.withdrawn || s.dropped) throw new HttpError(403, "Your enrollment isn't active. Text us at (408) 256-1347.");
  const { id } = await req.json().catch(() => ({}));
  const { data: m } = await db.from("materials").select("*").eq("id", Number(id) || 0).maybeSingle();
  if (!m || !materialFor(m, s)) throw new HttpError(404, "That material isn't available.");
  if (!m.file_path) return json(req, { url: m.url });
  const { data, error } = await db.storage.from("materials").createSignedUrl(m.file_path, 3600, { download: false });
  if (error || !data) throw new HttpError(502, "We couldn't open that file. Please try again.");
  return json(req, { url: data.signedUrl });
}

// ---------------------------------------------------------------- quizzes
// Multiple choice, graded here; the answer key never goes to the browser.
// Scores stay unrounded; 79 or more passes. Official score: the higher of the first two attempts; if both fail,
// the first later passing attempt. Deadline: the LMS settings' time, a set number of days after the module's last theory
// day on the published Program Schedule (final exam: after the last theory day), unless staff set another one.
const QZ_PASS = 79;
type Att = { id: number; quiz_id: number; attempt_no: number; status: string; score: number | null; adjusted_score: number | null; pinned?: boolean; submitted_at: string | null; started_at: string; late: boolean; due_at: string | null };
const effScore = (a: Att) => Number(a.adjusted_score ?? a.score ?? 0);
function officialOf(atts: Att[]) {
  const sub = atts.filter(a => a.status === "submitted").sort((a, b) => a.attempt_no - b.attempt_no);
  if (!sub.length) return null;
  const pin = sub.find(a => a.pinned); if (pin) return pin;   // a score staff edited is final, whatever is retaken later
  const best = sub.slice(0, 2).reduce((m, a) => effScore(a) > effScore(m) ? a : m);
  return effScore(best) >= QZ_PASS ? best : (sub.slice(2).find(a => effScore(a) >= QZ_PASS) ?? best);
}
function ptISO(day: string, hm: string) {
  const [y, m, d] = day.split("-").map(Number), [H, M] = hm.split(":").map(Number), want = Date.UTC(y, m - 1, d, H, M);
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  let t = want; for (let i = 0; i < 2; i++) { const p = Object.fromEntries(fmt.formatToParts(new Date(t)).map(x => [x.type, x.value])); t += want - Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute); }
  return new Date(t).toISOString();
}
type LmsCfg = { deadline_time: string; deadline_days: number; show_members: boolean };
const addDaysISO = (d: string, n: number) => { const [y, m, dd] = d.split("-").map(Number); return new Date(Date.UTC(y, m - 1, dd + n)).toISOString().slice(0, 10); };
async function lmsCfg(): Promise<LmsCfg> {
  const { data } = await db.from("settings").select("value").eq("key", "lms").maybeSingle(), v = (data?.value ?? {}) as Record<string, unknown>;
  return { deadline_time: String(v.deadline_time || "17:00"), deadline_days: v.deadline_days == null ? 1 : Number(v.deadline_days), show_members: v.show_members !== false };
}
function dueFor(q: Record<string, unknown>, items: Record<string, unknown>[], dls: Record<string, unknown>[], s: Record<string, unknown>, track: string, cfg: LmsCfg) {
  const ov = dls.find(o => o.quiz_id === q.id && o.student_id === s.id) ?? dls.find(o => o.quiz_id === q.id && !o.student_id && o.cohort_id === s.cohort_id && (!o.track || o.track === track));
  if (ov) return String(ov.due_at);
  const th = items.filter(i => i.kind === "theory" && (q.is_final || Number(i.module) === Number(q.module))).map(i => String(i.day)).sort();
  return th.length ? ptISO(addDaysISO(th[th.length - 1], cfg.deadline_days), cfg.deadline_time) : null;
}
// LMS v2 (Part 8): once classrooms are released to this student and their classroom has published quizzes, they take the
// classroom's own copies instead of the shared program quizzes. One quiz per module (and one final); the oldest wins.
async function roomQuizzes(s: Record<string, unknown>) {
  if (!(await v2On(s as Row))) return null;
  const r = await roomFor(s as Row); if (!r) return null;
  const { data } = await db.from("quizzes").select("*").eq("classroom_id", r.id).eq("status", "published").eq("archived", false).order("id");
  const list = (data ?? []).filter((q, i, all) => all.findIndex(o => o.is_final === q.is_final && (q.is_final || o.module === q.module)) === i);
  return list.length ? list : null;
}
// A classroom quiz also counts the attempts made on the program quiz it was copied from, so nothing restarts at the switch.
const srcIds = (q: Record<string, unknown>) => [Number(q.id), ...(q.copied_from ? [Number(q.copied_from)] : [])];
const quizOfAttempt = (list: Record<string, unknown>[], quizId: unknown) => list.find(q => srcIds(q).includes(Number(quizId)));
async function quizContext(s: Record<string, unknown>, track: string) {
  const [{ data: qs }, { data: dls }, { data: ps }, cfg, room] = await Promise.all([
    db.from("quizzes").select("*").in("program", [String(s.program), "all"]).eq("status", "published").eq("archived", false).is("classroom_id", null).is("lms_program_id", null),
    db.from("quiz_deadlines").select("*").or(`student_id.eq.${s.id}${s.cohort_id ? `,cohort_id.eq.${s.cohort_id}` : ""}`),
    s.cohort_id ? db.from("program_schedules").select("published").eq("cohort_id", s.cohort_id).eq("track", track).maybeSingle() : Promise.resolve({ data: null }),
    lmsCfg(), roomQuizzes(s)]);
  // A program-specific quiz wins over an "all programs" one for the same module.
  const list = room ?? (qs ?? []).filter(q => !(q.program === "all" && (qs ?? []).some(o => o.program !== "all" && o.is_final === q.is_final && o.module === q.module)));
  return { list, dls: dls ?? [], items: ((ps?.published as Record<string, unknown>[]) ?? []), cfg };
}
// Classmates (first name and last initial only) and instructors on the student's start date, when CAL ACE allows it.
async function membersFor(s: Record<string, unknown>, track: string, items: Record<string, unknown>[]) {
  const cfg = await lmsCfg();
  if (!cfg.show_members || !s.cohort_id || s.withdrawn || s.dropped) return null;
  const [{ data: studs }, { data: extra }] = await Promise.all([
    db.from("students").select("id, first_name, last_name, program, schedule, withdrawn, dropped").eq("cohort_id", s.cohort_id),
    db.from("lms_members").select("kind, student_id, name, track").eq("cohort_id", s.cohort_id).is("removed_at", null)]);
  const same = (x: Record<string, unknown>) => !x.withdrawn && !x.dropped && (x.program === "in_person" ? "in_person" : x.schedule === "weekend" ? "weekend" : "weekday") === track;
  const ids = (studs ?? []).filter(same).map(x => x.id);
  const { data: pays } = ids.length ? await db.from("payments").select("student_id").in("student_id", ids).eq("status", "confirmed").gt("amount", 0) : { data: [] };
  const paid = new Set((pays ?? []).map(p => p.student_id)), hand = (extra ?? []).filter(m => m.kind === "student" && (!m.track || m.track === track)).map(m => m.student_id);
  const handRows = hand.length ? (await db.from("students").select("id, first_name, last_name, withdrawn, dropped").in("id", hand)).data ?? [] : [];
  const people = [...(studs ?? []).filter(x => same(x) && paid.has(x.id)), ...handRows.filter(x => !x.withdrawn && !x.dropped)];
  const seen = new Set<string>(), classmates = people.filter(x => x.id !== s.id && !seen.has(x.id) && seen.add(x.id)).map(x => `${x.first_name} ${String(x.last_name || "").slice(0, 1)}.`).sort();
  const instructors = [...new Set([...items.map(i => i.instructor).filter(Boolean).map(String), ...(extra ?? []).filter(m => m.kind === "instructor" && (!m.track || m.track === track)).map(m => String(m.name))])].sort();
  return { classmates, instructors };
}
const trackOf = (s: Record<string, unknown>) => s.program === "in_person" ? "in_person" : s.schedule === "weekend" ? "weekend" : "weekday";
async function quizSummary(s: Record<string, unknown>, track: string, _items: Record<string, unknown>[]) {
  const { list, dls, items, cfg } = await quizContext(s, track);
  if (!list.length) return [];
  const ids = list.map(q => q.id), all = list.flatMap(srcIds);
  const [{ data: atts }, { data: qq }] = await Promise.all([
    db.from("quiz_attempts").select("id, quiz_id, attempt_no, status, score, adjusted_score, pinned, submitted_at, started_at, late, due_at").eq("student_id", s.id).in("quiz_id", all),
    db.from("quiz_questions").select("quiz_id").in("quiz_id", ids)]);
  const now = Date.now();
  return list.sort((a, b) => Number(a.is_final) - Number(b.is_final) || (a.module ?? 0) - (b.module ?? 0)).map(q => {
    const mine = ((atts ?? []) as Att[]).filter(a => srcIds(q).includes(Number(a.quiz_id)) && a.status !== "voided"), off = officialOf(mine), due = dueFor(q, items, dls, s, track, cfg);
    const review = !!off && effScore(off) >= QZ_PASS;   // passed quizzes only
    return { id: q.id, src: srcIds(q), title: q.title, module: q.module, is_final: q.is_final, instructions: q.instructions, time_limit_min: q.time_limit_min,
      questions: (qq ?? []).filter(x => x.quiz_id === q.id).length, due_at: due, overdue: !off && !!due && Date.parse(due) < now,
      official: off ? effScore(off) : null, passed: !!off && effScore(off) >= QZ_PASS, edited: !!off?.pinned, late: !!off && off.late, review,
      in_progress: mine.some(a => a.status === "in_progress"),
      attempts: mine.filter(a => a.status === "submitted").sort((a, b) => a.attempt_no - b.attempt_no).map(a => ({ n: a.attempt_no, score: effScore(a), at: a.submitted_at, late: a.late })) };
  });
}
const shuffle = <T>(a: T[]) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };
// A question's picture: a private file, opened with a link that lasts 6 hours. { image, image_alt } or nothing.
type Pic = { image_path?: string | null; image_alt?: string | null };
async function picsFor(snap: Pic[]) {
  const paths = [...new Set(snap.map(q => q.image_path).filter(Boolean) as string[])], urls = new Map<string, string>();
  if (paths.length) {
    const { data, error } = await db.storage.from("materials").createSignedUrls(paths, 21600);
    if (error) console.error("quiz pictures", error.message);
    (data ?? []).forEach((x, i) => { if (x.signedUrl) urls.set(paths[i], x.signedUrl); });
  }
  return (q: Pic) => q.image_path ? { image: urls.get(q.image_path) ?? null, image_alt: q.image_alt || "" } : {};
}
const publicQuestions = async (snap: ({ id: number; prompt: string; choices: string[] } & Pic)[]) => { const pic = await picsFor(snap); return snap.map(q => ({ id: q.id, prompt: q.prompt, choices: q.choices, ...pic(q) })); };
async function activeQuiz(s: Record<string, unknown>, quizId: number) {
  const { list } = await quizContext(s, trackOf(s));
  const q = list.find(x => x.id === quizId); if (!q) throw new HttpError(404, "That quiz isn't available.");
  return q;
}
async function quizStart(req: Request) {
  const s = await me(req);
  await quizGate(s);
  if (s.withdrawn || s.dropped) throw new HttpError(403, "Your enrollment isn't active. Text us at (408) 256-1347.");
  const { id } = await req.json().catch(() => ({}));
  const q = await activeQuiz(s, Number(id));
  const { data: open } = await db.from("quiz_attempts").select("*").in("quiz_id", srcIds(q)).eq("student_id", s.id).eq("status", "in_progress").limit(1).maybeSingle();
  if (open) return json(req, { attempt: open.id, attempt_no: open.attempt_no, title: q.title, instructions: q.instructions, time_limit_min: q.time_limit_min, started_at: open.started_at, questions: await publicQuestions(open.snapshot), answers: open.answers ?? {} });
  const { data: qs } = await db.from("quiz_questions").select("id, prompt, choices, answer, points, feedback, image_path, image_alt").eq("quiz_id", q.id).order("seq").order("id");
  if (!qs || !qs.length) throw new HttpError(409, "This quiz has no questions yet. Text us at (408) 256-1347.");
  // The snapshot keeps each question's points, feedback and picture, so later edits to the quiz never change this attempt.
  const snap = (q.shuffle ? shuffle(qs) : qs).map(x => { const order = q.shuffle ? shuffle(x.choices.map((_: string, i: number) => i)) : x.choices.map((_: string, i: number) => i);
    return { id: x.id, prompt: x.prompt, choices: order.map((i: number) => x.choices[i]), answer: order.indexOf(x.answer), points: Number(x.points) > 0 ? Number(x.points) : 1, feedback: x.feedback || "", ...(x.image_path ? { image_path: x.image_path, image_alt: x.image_alt || "" } : {}) }; });
  const { data: last } = await db.from("quiz_attempts").select("attempt_no").in("quiz_id", srcIds(q)).eq("student_id", s.id).order("attempt_no", { ascending: false }).limit(1);
  const { items, dls, cfg } = await quizContext(s, trackOf(s));
  const { data: row, error } = await db.from("quiz_attempts").insert({ quiz_id: q.id, student_id: s.id, attempt_no: (last?.[0]?.attempt_no ?? 0) + 1, snapshot: snap, due_at: dueFor(q, items, dls, s, trackOf(s), cfg) }).select().single();
  if (error) { console.error("quiz start", error.message); throw new HttpError(500, "We couldn't start the quiz. Please try again."); }
  return json(req, { attempt: row.id, attempt_no: row.attempt_no, title: q.title, instructions: q.instructions, time_limit_min: q.time_limit_min, started_at: row.started_at, questions: await publicQuestions(snap), answers: {} });
}
async function myAttempt(s: Record<string, unknown>, id: unknown) {
  const { data: a } = await db.from("quiz_attempts").select("*").eq("id", Number(id) || 0).eq("student_id", s.id).maybeSingle();
  if (!a) throw new HttpError(404, "We couldn't find that quiz attempt.");
  return a;
}
const cleanAnswers = (snap: { id: number; choices: string[] }[], given: unknown) => {
  const out: Record<string, number> = {}, g = (given && typeof given === "object" ? given : {}) as Record<string, unknown>;
  for (const q of snap) { const v = Number(g[String(q.id)]); if (Number.isInteger(v) && v >= 0 && v < q.choices.length) out[String(q.id)] = v; }
  return out;
};
const timeUp = (a: Record<string, unknown>, limit: number | null) => !!limit && Date.now() > Date.parse(String(a.started_at)) + limit * 60_000 + 120_000;   // 2 minutes' grace
async function quizSave(req: Request) {
  const s = await me(req), d = await req.json().catch(() => ({}));
  await quizGate(s);
  const a = await myAttempt(s, d.attempt);
  if (a.status !== "in_progress") throw new HttpError(409, "This attempt was already submitted.");
  const { data: q } = await db.from("quizzes").select("time_limit_min").eq("id", a.quiz_id).maybeSingle();
  if (timeUp(a, q?.time_limit_min ?? null)) throw new HttpError(409, "Time is up. Your answers so far will be submitted.");
  await db.from("quiz_attempts").update({ answers: cleanAnswers(a.snapshot, d.answers) }).eq("id", a.id);
  return json(req, { ok: true });
}
async function quizSubmit(req: Request) {
  const s = await me(req), d = await req.json().catch(() => ({}));
  await quizGate(s);
  const a = await myAttempt(s, d.attempt);
  if (a.status !== "in_progress") throw new HttpError(409, "This attempt was already submitted.");
  const { data: q } = await db.from("quizzes").select("*").eq("id", a.quiz_id).maybeSingle();
  if (!q) throw new HttpError(404, "That quiz isn't available.");
  const answers = timeUp(a, q.time_limit_min) ? (a.answers ?? {}) : cleanAnswers(a.snapshot, d.answers ?? a.answers);
  const snap = a.snapshot as { id: number; answer: number; points?: number }[];
  // Scored by points (a question without points counts 1). Stored to 5 decimals, cut (never rounded up), so 78.99999 can't become 79.
  const pts = (x: { points?: number }) => Number(x.points) > 0 ? Number(x.points) : 1, right = snap.filter(x => answers[String(x.id)] === x.answer);
  const correct = right.length, total = snap.length, earned = right.reduce((n, x) => n + pts(x), 0), possible = snap.reduce((n, x) => n + pts(x), 0);
  const score = possible ? Math.floor(earned / possible * 100 * 1e5 + 1e-6) / 1e5 : 0;
  const now = new Date().toISOString(), late = !!a.due_at && Date.parse(a.due_at) < Date.now();
  const { error } = await db.from("quiz_attempts").update({ answers, correct, total, points_earned: earned, points_total: possible, score, late, submitted_at: now, status: "submitted" }).eq("id", a.id).eq("status", "in_progress");
  if (error) { console.error("quiz submit", error.message); throw new HttpError(500, "We couldn't submit your quiz. Please try again."); }
  // Official score now, and tick Quizzes / Final exam on the student record once passed (never unticked here).
  const { data: mine } = await db.from("quiz_attempts").select("id, quiz_id, attempt_no, status, score, adjusted_score, pinned, submitted_at, started_at, late, due_at").eq("student_id", s.id).neq("status", "voided");
  const { list } = await quizContext(s, trackOf(s));
  const attsOf = (qq: Record<string, unknown>) => ((mine ?? []) as Att[]).filter(x => srcIds(qq).includes(Number(x.quiz_id)));
  const cur = quizOfAttempt(list, q.id) ?? q, off = officialOf(attsOf(cur));
  const passedQuiz = (qq: Record<string, unknown>) => { const o = officialOf(attsOf(qq)); return !!o && effScore(o) >= QZ_PASS; };
  const mods = Array.from({ length: 17 }, (_, i) => list.find(x => !x.is_final && x.module === i + 1));
  if (q.is_final && passedQuiz(cur) && !s.final_exam) await db.from("students").update({ final_exam: true }).eq("id", s.id);
  if (!q.is_final && !s.quizzes && mods.every(m => m && passedQuiz(m))) await db.from("students").update({ quizzes: true }).eq("id", s.id);
  return json(req, { score, correct, total, earned, possible, passed: score >= QZ_PASS, official: off ? effScore(off) : score, official_passed: !!off && effScore(off) >= QZ_PASS, late,
    review: !!off && effScore(off) >= QZ_PASS });
}
async function quizReview(req: Request) {
  const s = await me(req), d = await req.json().catch(() => ({}));
  await quizGate(s);
  const sum = (await quizSummary(s, trackOf(s), [])).find(x => x.id === Number(d.id));
  if (!sum || !sum.review) throw new HttpError(403, "You can review this quiz after you pass it.");
  const { data: atts } = await db.from("quiz_attempts").select("*").eq("student_id", s.id).in("quiz_id", sum.src).eq("status", "submitted").order("attempt_no");
  // The submission behind the official (passing) score. Only the student's own answer and whether it was right are sent:
  // no other choices, no answer key and no feedback, so a missed question never gives its answer away.
  const a = officialOf((atts ?? []) as Att[]) as (Att & { snapshot?: unknown; answers?: Record<string, number> | null }) | null;
  const snap = (Array.isArray(a?.snapshot) ? a!.snapshot : []) as ({ id: number; prompt: string; choices: string[]; answer: number } & Pic)[];
  if (!a || !snap.length || !a.answers) return json(req, { title: sum.title, unavailable: true });
  const pic = await picsFor(snap);
  return json(req, { title: sum.title, n: a.attempt_no, score: effScore(a), at: a.submitted_at,
    questions: snap.map(x => { const y = a.answers![String(x.id)]; return { prompt: x.prompt, yours: y == null ? null : x.choices[y] ?? null, correct: y != null && y === x.answer, ...pic(x) }; }) });
}

async function profile(req: Request) {
  const s = await me(req);
  const d = await req.json().catch(() => ({}));
  const patch = { phone: clean(d.phone, 40), address: clean(d.address, 300), emergency_name: clean(d.emergency_name, 120), emergency_phone: clean(d.emergency_phone, 40) };
  if (patch.phone.replace(/\D/g, "").length < 10) throw new HttpError(400, "Enter a valid phone number.");
  if (patch.address.length < 8) throw new HttpError(400, "Enter your street, city, state and ZIP.");
  if (!patch.emergency_name || patch.emergency_phone.replace(/\D/g, "").length < 10) throw new HttpError(400, "Enter an emergency contact name and phone number.");
  const changed = Object.entries(patch).filter(([k, v]) => String(s[k] ?? "") !== v).map(([k]) => k);
  if (!changed.length) return json(req, { ok: true, changed: 0 });
  const { error } = await db.from("students").update(patch).eq("id", s.id);
  if (error) throw new HttpError(500, "We couldn't save your changes. Please try again.");
  const names: Record<string, string> = { phone: "phone", address: "address", emergency_name: "emergency contact", emergency_phone: "emergency phone" };
  await db.from("activity_log").insert({ user_email: String(s.email), action: "Student updated their details", student_id: s.id, student_name: `${s.last_name}, ${s.first_name}`, details: "From the student dashboard: " + changed.map(k => names[k]).join(", ") });
  return json(req, { ok: true, changed: changed.length });
}

// The student's OASYS application number (Requirements). Saving one marks OASYS as Submitted (database trigger).
// With the Requirements update on, it comes with a screenshot and waits for staff to approve it.
async function oasys(req: Request) {
  const s = await me(req);
  if (await reqsOn(s.id)) return await oasysProof(req, s);
  if (!/json/i.test(req.headers.get("content-type") ?? "json")) throw new HttpError(409, "This page is out of date. Reload it and try again.");
  const d = await req.json().catch(() => ({}));
  const num = clean(d.number, 40);
  if (!/^[A-Za-z0-9][A-Za-z0-9 -]{2,39}$/.test(num)) throw new HttpError(400, "Enter your OASYS application number (letters and numbers only).");
  if (s.oasys_status === "Approved") throw new HttpError(400, "Your OASYS application is already approved. Text us at (408) 256-1347 if the number needs to change.");
  if (String(s.oasys_number ?? "") === num) return json(req, { ok: true, changed: 0 });
  const { error } = await db.from("students").update({ oasys_number: num }).eq("id", s.id);
  if (error) throw new HttpError(500, "We couldn't save your number. Please try again.");
  await db.from("activity_log").insert({ user_email: String(s.email), action: "Student updated their details", student_id: s.id, student_name: `${s.last_name}, ${s.first_name}`, details: "From the student dashboard: OASYS application number" });
  return json(req, { ok: true, changed: 1 });
}

async function oasysProof(req: Request, s: Row) {
  if (!/multipart/i.test(req.headers.get("content-type") ?? "")) throw new HttpError(409, "We now need a screenshot with your application number. Reload the page and try again.");
  const form = await req.formData(), num = clean(form.get("number"), 40), file = form.get("file"), has = file instanceof File && file.size > 0;
  if (!/^[A-Za-z0-9][A-Za-z0-9 -]{2,39}$/.test(num)) throw new HttpError(400, "Enter your OASYS application number (letters and numbers only).");
  if (s.withdrawn || s.dropped) throw new HttpError(403, "Your enrollment isn't active. Text us at (408) 256-1347.");
  if (s.oasys_status === "Approved") throw new HttpError(400, "Your OASYS application is already approved. Text us at (408) 256-1347 if something needs to change.");
  const g = has ? await toDrive(s, "oasys_proof", file) : null;
  const { data, error } = await db.rpc("student_oasys_save", { p_student: s.id, p_number: num, p_file: g ? { url: g.link, file_name: g.name, size_bytes: g.size, drive_file_id: g.id } : null });
  if (error) { if (g) await trash(await driveToken(), g.id); if (error.code === "P0001") throw new HttpError(400, error.message); console.error("student_oasys_save", error.message); throw new HttpError(500, "We couldn't save your OASYS details. Please try again."); }
  const old = (data?.old ?? []) as string[]; if (old.length) { const token = await driveToken(); for (const id of old) await trash(token, id); }
  if (data?.changed) await db.from("activity_log").insert({ user_email: String(s.email), action: g ? "Student uploaded a document" : "Student updated their details", student_id: s.id, student_name: `${s.last_name}, ${s.first_name}`, details: g ? `OASYS application number and screenshot from the student dashboard: ${g.name}` : "From the student dashboard: OASYS application number" });
  return json(req, { ok: true, changed: data?.changed ? 1 : 0 });
}

// ---------------------------------------------------------------- LMS v2: the student's classroom (Part 7)
// Hidden until settings.lms_v2.students is true; before that only the emails in settings.lms_v2.preview see it.
// The classroom: the one the student has a clinical group in, else one staff added them to, else the active classroom for
// their start date, schedule and clinical site (paid students only, like the tracker's roster).
type Row = Record<string, any>;
const CLIN_NEED = 100;
const FEED_MEDIA = new Set(["sticker:great-job", "sticker:you-got-this", "sticker:nice-work", "sticker:high-five", "sticker:study-time", "sticker:well-done",
  "gif:thank-you", "gif:lets-go", "gif:congrats", "gif:good-luck", "gif:nice", "gif:wow"]);
async function v2On(s: Row) {
  const { data } = await db.from("settings").select("value").eq("key", "lms_v2").maybeSingle();
  const v = (data?.value ?? {}) as Row, mail = String(s.email || "").toLowerCase().trim();
  return v.students === true || (Array.isArray(v.preview) && v.preview.some((e: unknown) => String(e).toLowerCase().trim() === mail));
}
async function roomFor(s: Row): Promise<Row | null> {
  if (s.withdrawn || s.dropped) return null;
  const [{ data: rooms }, { data: asg }, { data: mem }] = await Promise.all([
    db.from("lms_classrooms").select("*").eq("status", "active").order("sort").order("id"),
    db.from("lms_clinical_assign").select("classroom_id, effective").eq("student_id", s.id).order("effective", { ascending: false }),
    db.from("lms_members").select("classroom_id").eq("student_id", s.id).eq("kind", "student").is("removed_at", null).not("classroom_id", "is", null)]);
  const list = rooms ?? [], pick = (id: unknown) => list.find(r => r.id === id) ?? null;
  for (const a of asg ?? []) { const r = pick(a.classroom_id); if (r) return r; }
  for (const m of mem ?? []) { const r = pick(m.classroom_id); if (r) return r; }
  if (!s.cohort_id) return null;
  const { data: pay } = await db.from("payments").select("id").eq("student_id", s.id).eq("status", "confirmed").gt("amount", 0).limit(1);
  if (!pay?.length) return null;
  const { data: progs } = await db.from("lms_programs").select("id, program");
  const track = trackOf(s);
  return list.find(r => r.cohort_id === s.cohort_id && r.track === track && (!r.site_id || r.site_id === s.site_id)
    && (() => { const p = (progs ?? []).find(x => x.id === r.program_id); return !p || p.program === "other" || p.program === s.program; })()) ?? null;
}
async function roomOf(req: Request) {
  const s = await me(req);
  if (!(await v2On(s))) throw new HttpError(404, "Your classroom isn't open yet.");
  const r = await roomFor(s); if (!r) throw new HttpError(404, "You aren't in a classroom yet. Text us at (408) 256-1347.");
  return { s, r };
}
const shortName = (s: Row) => `${s.first_name} ${String(s.last_name || "").slice(0, 1)}.`.trim();

// Everyone in the classroom, for Class Members (first name and last initial only).
async function roomPeople(r: Row) {
  const [{ data: asg }, { data: mem }, { data: progs }] = await Promise.all([
    db.from("lms_clinical_assign").select("student_id").eq("classroom_id", r.id),
    db.from("lms_members").select("kind, student_id, name").eq("classroom_id", r.id).is("removed_at", null),
    db.from("lms_programs").select("id, program").eq("id", r.program_id)]);
  const prog = progs?.[0]?.program;
  const { data: studs } = await db.from("students").select("id, first_name, last_name, program, schedule, site_id, withdrawn, dropped").eq("cohort_id", r.cohort_id);
  const match = (studs ?? []).filter(x => trackOf(x) === r.track && (!r.site_id || x.site_id === r.site_id) && (!prog || prog === "other" || x.program === prog));
  const ids = match.map(x => x.id);
  const { data: pays } = ids.length ? await db.from("payments").select("student_id").in("student_id", ids).eq("status", "confirmed").gt("amount", 0) : { data: [] };
  const paid = new Set((pays ?? []).map(p => p.student_id));
  const extra = [...new Set([...(asg ?? []).map(a => a.student_id), ...(mem ?? []).filter(m => m.kind === "student").map(m => m.student_id)])].filter(id => !ids.includes(id));
  const more = extra.length ? (await db.from("students").select("id, first_name, last_name, withdrawn, dropped").in("id", extra)).data ?? [] : [];
  return [...match.filter(x => paid.has(x.id)), ...more].filter(x => !x.withdrawn && !x.dropped);
}

// GET room: the classroom page (or { enabled: false } while it's hidden for this student).
async function room(req: Request) {
  const s = await me(req);
  if (!(await v2On(s))) return json(req, { enabled: false });
  const r = await roomFor(s);
  if (!r) return json(req, { enabled: true, room: null });
  const t = today(), now = new Date().toISOString();
  const [{ data: prog }, { data: groups }, { data: assign }, { data: topics }, { data: res }, cfg] = await Promise.all([
    db.from("lms_programs").select("name, program").eq("id", r.program_id).maybeSingle(),
    db.from("lms_clinical_groups").select("*").eq("classroom_id", r.id),
    db.from("lms_clinical_assign").select("group_id, effective").eq("classroom_id", r.id).eq("student_id", s.id).order("effective"),
    db.from("lms_topics").select("id, title, module, sort").eq("classroom_id", r.id).order("sort").order("id"),
    db.from("lms_resources").select("id, topic_id, kind, title, description, url, file_path, file_name, quiz_id, status, publish_at, sort").eq("classroom_id", r.id).order("sort").order("id"),
    lmsCfg()]);
  // ---- clinicals
  const gids = (groups ?? []).map(g => g.id);
  const [{ data: sess }, { data: moves }] = gids.length ? await Promise.all([
    db.from("lms_clinical_sessions").select("*").in("group_id", gids).order("day").order("shift_start"),
    db.from("lms_clinical_moves").select("*").in("group_id", gids).order("effective")]) : [{ data: [] }, { data: [] }];
  const groupAt = (d: string) => { let g: unknown = null; (assign ?? []).filter(a => a.effective <= d).forEach(a => { g = a.group_id; }); return g; };
  const facIdAt = (g: Row, d: string) => { let f = g.facility_id; (moves ?? []).filter(m => m.group_id === g.id && m.effective <= d).forEach(m => { f = m.facility_id; }); return f; };
  const mineSess = (sess ?? []).filter(x => x.student_id ? x.student_id === s.id : groupAt(x.day) === x.group_id && !(sess ?? []).some(o => o.replaces === x.id && o.student_id === s.id));
  const { data: att } = mineSess.length ? await db.from("lms_clinical_att").select("session_id, status, credited_hours, facility_id, instructor").eq("student_id", s.id).in("session_id", mineSess.map(x => x.id)) : { data: [] };
  const facIds = new Set<number>(); (groups ?? []).forEach(g => facIds.add(g.facility_id)); (moves ?? []).forEach(m => facIds.add(m.facility_id)); (att ?? []).forEach(a => a.facility_id && facIds.add(a.facility_id));
  const { data: facs } = facIds.size ? await db.from("lms_facilities").select("id, name, address, phone").in("id", [...facIds]) : { data: [] };
  const fac = (id: unknown) => { const f = (facs ?? []).find(x => x.id === id); return f ? { name: f.name, address: f.address, phone: f.phone } : null; };
  const hm = (x: string) => String(x || "").slice(0, 5);
  const nowRef = t > r.start_date ? t : r.start_date, gNow = (groups ?? []).find(g => g.id === groupAt(nowRef)) ?? null;
  const schedule = mineSess.map(x => { const g = (groups ?? []).find(y => y.id === x.group_id)!, a = (att ?? []).find(y => y.session_id === x.id);
    return { day: x.day, start: hm(x.shift_start), end: hm(x.shift_end), hours: Number(x.hours), makeup: !!x.makeup || !!x.student_id,
      facility: fac(a?.facility_id ?? facIdAt(g, x.day)), instructor: a?.instructor || x.instructor || g.instructor || "",
      status: a ? a.status : x.day < t ? "pending" : x.day === t ? "today" : "upcoming", credited: a ? Number(a.credited_hours) : 0 }; });
  const upcoming: Row[] = [];
  if (gNow) (moves ?? []).filter(m => m.group_id === gNow.id && m.effective > t).forEach(m => upcoming.push({ kind: "facility", date: m.effective, facility: fac(m.facility_id), start: hm(gNow.shift_start), end: hm(gNow.shift_end) }));
  (assign ?? []).filter(a => a.effective > t).forEach(a => { const g = (groups ?? []).find(y => y.id === a.group_id); if (g && g.id !== gNow?.id) upcoming.push({ kind: "group", date: a.effective, facility: fac(facIdAt(g, a.effective)), instructor: g.instructor, start: hm(g.shift_start), end: hm(g.shift_end), phone: g.phone }); });
  const clinical = gNow || schedule.length ? {
    assignment: gNow ? { facility: fac(facIdAt(gNow, nowRef)), instructor: gNow.instructor, start: hm(gNow.shift_start), end: hm(gNow.shift_end), hours: Number(gNow.hours), phone: gNow.phone } : null,
    upcoming: upcoming.sort((a, b) => String(a.date).localeCompare(String(b.date))),
    schedule, earned: Math.round(schedule.reduce((n, x) => n + x.credited, 0) * 100) / 100, need: CLIN_NEED } : null;
  // ---- learning hub (published resources; a quiz opens in the student's quizzes once that quiz is published)
  const live = (x: Row) => x.status === "published" || (x.status === "scheduled" && x.publish_at && x.publish_at <= now);
  const { data: pq } = await db.from("quizzes").select("id").eq("classroom_id", r.id).eq("status", "published").eq("archived", false);
  const quizOpen = new Set((pq ?? []).map(q => q.id));
  const hub = (topics ?? []).map(tp => ({ id: tp.id, title: tp.title, module: tp.module,
    items: (res ?? []).filter(x => x.topic_id === tp.id && live(x)).map(x => ({ id: x.id, kind: x.kind, title: x.title, description: x.description || "",
      quiz: x.kind === "quiz" && quizOpen.has(x.quiz_id) ? x.quiz_id : null, open: x.kind === "quiz" ? quizOpen.has(x.quiz_id) : !!(x.url || x.file_path || x.description), text: x.kind !== "quiz" && !x.url && !x.file_path, file: x.file_path ? x.file_name || "" : "" })) }))
    .filter(tp => tp.items.length);
  // ---- the 18 required assessments (17 module quizzes and the final exam), this student's own results only.
  // Passed counts once each. One that isn't published (or while quizzes are switched off) is "unavailable" and never lowers the total.
  const [open18, mineQ] = await Promise.all([quizzesOn(s.id), quizSummary(s, trackOf(s), [])]);
  const scores = Array.from({ length: 18 }, (_, i) => {
    const q = i < 17 ? mineQ.find(x => !x.is_final && Number(x.module) === i + 1) : mineQ.find(x => x.is_final);
    return { module: i < 17 ? i + 1 : null, final: i === 17, quiz: q && open18 ? q.id : null, title: q && open18 ? q.title : "",
      status: q?.passed ? "passed" : q && q.official != null ? "retake" : q && open18 ? "not_started" : "unavailable",
      score: q ? q.official : null, edited: !!q?.edited, tries: q ? q.attempts.length : 0, due_at: q && open18 ? q.due_at : null, overdue: !!q && open18 && q.overdue, in_progress: !!q && open18 && q.in_progress };
  });
  const passed = scores.filter(x => x.status === "passed").length;
  const progress = { passed, total: 18, complete: passed === 18 };
  // ---- members
  let members = null;
  if (cfg.show_members) {
    const people = await roomPeople(r);
    const seen = new Set<string>(), classmates = people.filter(x => x.id !== s.id && !seen.has(x.id) && seen.add(x.id)).map(shortName).sort();
    const { data: mi } = await db.from("lms_members").select("name").eq("classroom_id", r.id).eq("kind", "instructor").is("removed_at", null);
    const instructors = [...new Set([...(mi ?? []).map(m => String(m.name)), ...(groups ?? []).map(g => String(g.instructor || "")), ...(sess ?? []).map(x => String(x.instructor || ""))].filter(Boolean))].sort();
    members = { classmates, instructors };
  }
  return json(req, { enabled: true, room: { id: r.id, name: r.name, color: r.color, start: r.start_date, end: r.end_date, track: r.track, program: prog?.name || "" },
    clinical, hub, members, scores, progress, me: { short: shortName(s) } });
}

// POST room_feed: the Class Feed (newest first, 60 posts, with their comments). Removed entries keep their place.
async function roomFeed(req: Request) {
  const { s, r } = await roomOf(req);
  const { data: posts } = await db.from("lms_feed").select("*").eq("classroom_id", r.id).is("post_id", null).order("pinned", { ascending: false }).order("created_at", { ascending: false }).limit(60);
  const ids = (posts ?? []).map(p => p.id);
  const { data: comments } = ids.length ? await db.from("lms_feed").select("*").in("post_id", ids).order("created_at") : { data: [] };
  const out = (x: Row) => ({ id: x.id, post_id: x.post_id, reply_to: x.reply_to, kind: x.kind, pinned: x.pinned, removed: !!x.removed_at,
    body: x.removed_at ? "" : x.body, links: x.removed_at ? [] : x.links, files: x.removed_at ? [] : (x.files ?? []).map((f: Row) => ({ name: f.name, size: f.size, path: f.path, type: f.type })),
    media: x.removed_at ? null : x.media, author: x.author_name, staff: x.author_kind === "staff", mine: x.author_student_id === s.id, at: x.created_at, edited: !!x.edited_at });
  return json(req, { posts: (posts ?? []).map(out), comments: (comments ?? []).map(out) });
}
// POST room_post { post_id?, reply_to?, body, media? }: a new post, or a comment / reply on one.
async function roomPost(req: Request) {
  const { s, r } = await roomOf(req), d = await req.json().catch(() => ({}));
  const body = String(d.body ?? "").replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim().slice(0, 5000);
  const media = d.media ? String(d.media) : null;
  if (media && !FEED_MEDIA.has(media)) throw new HttpError(400, "Pick a sticker or GIF from the list.");
  if (!body && !media) throw new HttpError(400, "Write something first.");
  const postId = Number(d.post_id) || null, replyTo = Number(d.reply_to) || null;
  if (postId) { const { data: p } = await db.from("lms_feed").select("classroom_id, post_id").eq("id", postId).maybeSingle(); if (!p || p.classroom_id !== r.id || p.post_id) throw new HttpError(404, "That post no longer exists."); }
  if (!postId && media) throw new HttpError(400, "Stickers and GIFs go in comments.");
  const { error } = await db.from("lms_feed").insert({ classroom_id: r.id, post_id: postId, reply_to: postId ? replyTo : null, kind: postId ? "comment" : "post", body, media,
    author_kind: "student", author_email: String(s.email || "").toLowerCase(), author_name: shortName(s), author_student_id: s.id });
  if (error) throw new HttpError(400, error.message);
  return json(req, { ok: true });
}
// POST room_edit { id, body } / room_remove { id }: only the student's own entries.
async function roomMine(req: Request, remove: boolean) {
  const { s, r } = await roomOf(req), d = await req.json().catch(() => ({}));
  const { data: x } = await db.from("lms_feed").select("id, classroom_id, author_student_id, removed_at, media").eq("id", Number(d.id) || 0).maybeSingle();
  if (!x || x.classroom_id !== r.id || x.author_student_id !== s.id || x.removed_at) throw new HttpError(404, "You can only change your own posts and comments.");
  const patch: Row = remove ? { removed_at: new Date().toISOString() } : { body: String(d.body ?? "").replace(/\r\n?/g, "\n").trim().slice(0, 5000) };
  if (!remove && !patch.body && !x.media) throw new HttpError(400, "Write something first.");
  const { error } = await db.from("lms_feed").update(patch).eq("id", x.id);
  if (error) throw new HttpError(400, error.message);
  return json(req, { ok: true });
}
// POST room_open { id } (a Learning Hub resource) or { path } (a file attached in the feed): a one-hour link.
async function roomOpen(req: Request) {
  const { r } = await roomOf(req), d = await req.json().catch(() => ({}));
  let path = "";
  if (d.path) {
    path = String(d.path);
    if (!path.startsWith(`lms/feed/c${r.id}/`)) throw new HttpError(404, "That file isn't available.");
    const { data: rows } = await db.from("lms_feed").select("files").eq("classroom_id", r.id).is("removed_at", null).contains("files", [{ path }]).limit(1);
    if (!rows?.length) throw new HttpError(404, "That file isn't available.");
  } else {
    const now = new Date().toISOString();
    const { data: x } = await db.from("lms_resources").select("*").eq("id", Number(d.id) || 0).eq("classroom_id", r.id).maybeSingle();
    if (!x || x.kind === "quiz" || !(x.status === "published" || (x.status === "scheduled" && x.publish_at && x.publish_at <= now))) throw new HttpError(404, "That item isn't available.");
    if (!x.file_path) { if (!x.url) throw new HttpError(404, "That item has no link."); return json(req, { url: x.url, file: "" }); }
    path = x.file_path;
  }
  const { data, error } = await db.storage.from("materials").createSignedUrl(path, 3600, { download: false });
  if (error || !data) throw new HttpError(502, "We couldn't open that file. Please try again.");
  return json(req, { url: data.signedUrl });
}

// ---------------------------------------------------------------- staff master password
// Staff open a student's dashboard with the student's email, their own staff email and the master password (set by an admin
// in the tracker). Returns a one-time sign-in token for that student. 3 wrong tries lock that student email for 30 minutes;
// 10 wrong tries in total lock master sign-ins for everyone for 30 minutes. Every attempt that gets through is logged.
const LOCK_MIN = 30;
async function guard(key: string) { const { data } = await db.from("student_master_guard").select("*").eq("key", key).maybeSingle(); return data as { failures: number; locked_until: string | null; last_at: string | null } | null; }
async function bump(key: string, limit: number) {
  const g = await guard(key), fresh = !g?.last_at || Date.now() - Date.parse(g.last_at) > LOCK_MIN * 60_000;
  const failures = (fresh ? 0 : g!.failures) + 1;
  await db.from("student_master_guard").upsert({ key, failures, last_at: new Date().toISOString(), locked_until: failures >= limit ? new Date(Date.now() + LOCK_MIN * 60_000).toISOString() : null });
}
async function master(req: Request) {
  const d = await req.json().catch(() => ({}));
  const email = clean(d.email, 160).toLowerCase(), staffEmail = clean(d.staff_email, 160).toLowerCase(), password = String(d.password ?? "");
  if (!validEmail(email)) throw new HttpError(400, "Enter the student's email.");
  if (!validEmail(staffEmail)) throw new HttpError(400, "Enter your staff email.");
  for (const k of [email, "*"]) { const g = await guard(k); if (g?.locked_until && Date.parse(g.locked_until) > Date.now()) throw new HttpError(429, `Too many wrong tries. Master sign-in is locked until ${new Date(g.locked_until).toLocaleTimeString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" })}.`); }
  const [{ data: ok }, { data: st }] = await Promise.all([db.rpc("student_master_ok", { p_password: password }), db.from("staff").select("email, full_name, role, active").eq("email", staffEmail).maybeSingle()]);
  if (!ok || !st?.active || st.role === "instructor") {   // instructors see only their own classes, never a student's dashboard
    await bump(email, 3); await bump("*", 10);
    await db.from("activity_log").insert({ user_email: staffEmail, action: "Student dashboard master sign-in failed", details: `For ${email}` });
    throw new HttpError(401, "That staff email and master password don't match.");
  }
  const { data: rows } = await db.from("students").select("id, first_name, last_name").ilike("email", email).order("created_at", { ascending: false }).limit(1);
  const s = rows?.[0]; if (!s) throw new HttpError(404, `No student in the tracker uses ${email}.`);
  await db.from("student_master_guard").upsert({ key: email, failures: 0, locked_until: null, last_at: new Date().toISOString() });
  const { error: cErr } = await db.auth.admin.createUser({ email, email_confirm: true, user_metadata: { kind: "student" } });
  if (cErr && !/already|registered|exists/i.test(cErr.message)) console.error("createUser", cErr.message);
  const { data: link, error } = await db.auth.admin.generateLink({ type: "magiclink", email });
  const token = link?.properties?.hashed_token; if (error || !token) throw new HttpError(502, "Couldn't open the dashboard. Please try again.");
  await db.from("activity_log").insert({ user_email: staffEmail, action: "Opened student dashboard (master password)", student_id: s.id, student_name: `${s.last_name}, ${s.first_name}`, details: `Signed in as ${email}` });
  return json(req, { token_hash: token, staff: st.full_name || staffEmail });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  const route = new URL(req.url).pathname.split("/").filter(Boolean).pop();
  try {
    if (route === "start" && req.method === "POST") return await start(req);
    if (route === "master" && req.method === "POST") return await master(req);
    if (route === "me" && req.method === "GET") return await dashboard(req);
    if (route === "profile" && req.method === "POST") return await profile(req);
    if (route === "oasys" && req.method === "POST") return await oasys(req);
    if (route === "upload" && req.method === "POST") return await upload(req);
    if (route === "receipt" && req.method === "POST") return await receipt(req);
    if (route === "checkin" && req.method === "POST") return await checkin(req);
    if (route === "material" && req.method === "POST") return await material(req);
    if (route === "my_file" && req.method === "POST") return await myFile(req);
    if (route === "cert_283b" && req.method === "POST") return await cert283b(req);
    if (route === "quiz_start" && req.method === "POST") return await quizStart(req);
    if (route === "quiz_save" && req.method === "POST") return await quizSave(req);
    if (route === "quiz_submit" && req.method === "POST") return await quizSubmit(req);
    if (route === "quiz_review" && req.method === "POST") return await quizReview(req);
    if (route === "zoom_join" && req.method === "POST") return await zoomJoin(req);
    if (route === "room" && req.method === "GET") return await room(req);
    if (route === "room_feed" && req.method === "POST") return await roomFeed(req);
    if (route === "room_post" && req.method === "POST") return await roomPost(req);
    if (route === "room_edit" && req.method === "POST") return await roomMine(req, false);
    if (route === "room_remove" && req.method === "POST") return await roomMine(req, true);
    if (route === "room_open" && req.method === "POST") return await roomOpen(req);
    return json(req, { error: "Not found" }, 404);
  } catch (e) {
    const st = e instanceof HttpError ? e.status : 500;
    if (!(e instanceof HttpError)) console.error(e);
    return json(req, { error: e instanceof HttpError ? e.message : "Something went wrong. Please try again." }, st);
  }
});
