// CAL ACE: LMS jobs on the server (quiz reminders by email from the CAL ACE mailbox, or by text from the Quo number).
//
//   POST remind { student_ids, subject, message, summary, channel?, classroom_id?, preview? }
//                       staff (Attendance & exams edit): email and/or text these students now; preview: true only shows who gets what
//   Students the LMS v2 classrooms are released to are reminded about their classroom's quizzes (Part 8).
//   POST run { send }   the daily job (x-job-token) sends automatic reminders when they're on;
//                       staff get a preview of today's reminders, or send them now with send: true
//
// Each email goes to one student and only mentions that student's own quizzes (never anyone else's grades).
// Automatic reminders: before a quiz is due, after a missed deadline, and when the official score isn't passing;
// missed and failed reminders repeat every few days and stop once the quiz is passed.

import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const CLIENT_ID = Deno.env.get("GOOGLE_CLIENT_ID") ?? "";
const CLIENT_SECRET = Deno.env.get("GOOGLE_CLIENT_SECRET") ?? "";
const ALLOWED_ORIGINS = ["https://jpaulcorpuz-gif.github.io", "https://strmera.calacenursingacademy.com", "https://www.calace.one", "http://localhost:5173"];
const TZ = "America/Los_Angeles";
const PORTAL = "https://portal.calacenursingacademy.com/student/#lms";
const QZ_PASS = 79;

const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }
function cors(req: Request): Record<string, string> {
  const o = req.headers.get("origin") ?? "";
  return { "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(o) ? o : ALLOWED_ORIGINS[0], "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-job-token",
    "Access-Control-Allow-Methods": "POST, OPTIONS", "Vary": "Origin" };
}
const json = (req: Request, body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });
const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const pct = (x: number) => (Math.floor(x * 100 + 1e-6) / 100) + "%";   // 2 decimals, never rounded up

// ---------------------------------------------------------------- who is asking
async function staffMe(req: Request) {
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!jwt) throw new HttpError(401, "Please sign in.");
  const { data } = await db.auth.getUser(jwt);
  const email = data?.user?.email?.toLowerCase(); if (!email) throw new HttpError(401, "Your sign-in has expired. Please sign in again.");
  const { data: st } = await db.from("staff").select("email, full_name, role, active, permissions").eq("email", email).maybeSingle();
  if (!st?.active) throw new HttpError(403, "This account isn't on the staff list.");
  if (st.role !== "admin" && Number((st.permissions ?? {}).training ?? 0) < 2) throw new HttpError(403, "You need edit access to Attendance & exams to send reminders.");
  return { email, name: st.full_name || email, instructor: st.role === "instructor" };
}

// ---------------------------------------------------------------- settings and quiz rules (same as the tracker and Student Portal)
async function lmsCfg() {
  const { data } = await db.from("settings").select("value").eq("key", "lms").maybeSingle();
  const v = (data?.value ?? {}) as Record<string, any>;
  return { deadline_time: String(v.deadline_time || "17:00"), deadline_days: Number(v.deadline_days ?? 1), reminders: { enabled: false, before_hours: 48, overdue: true, failed: true, repeat_days: 3, ...(v.reminders ?? {}) } };
}
type Att = { quiz_id: number; student_id: string; attempt_no: number; status: string; score: number | null; adjusted_score: number | null; pinned?: boolean };
const eff = (a: Att) => Number(a.adjusted_score ?? a.score ?? 0);
function officialOf(atts: Att[]) {
  const sub = atts.filter(a => a.status === "submitted").sort((a, b) => a.attempt_no - b.attempt_no);
  if (!sub.length) return null;
  const pin = sub.find(a => a.pinned); if (pin) return pin;   // a score staff edited is final
  const best = sub.slice(0, 2).reduce((m, a) => eff(a) > eff(m) ? a : m);
  return eff(best) >= QZ_PASS ? best : (sub.slice(2).find(a => eff(a) >= QZ_PASS) ?? best);
}
function ptISO(day: string, hm: string) {
  const [y, m, d] = day.split("-").map(Number), [H, M] = hm.split(":").map(Number), want = Date.UTC(y, m - 1, d, H, M);
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  let t = want; for (let i = 0; i < 2; i++) { const p = Object.fromEntries(fmt.formatToParts(new Date(t)).map(x => [x.type, x.value])); t += want - Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute); }
  return new Date(t).toISOString();
}
const addDays = (d: string, n: number) => { const [y, m, dd] = d.split("-").map(Number); return new Date(Date.UTC(y, m - 1, dd + n)).toISOString().slice(0, 10); };
const trackOf = (s: Record<string, any>) => s.program === "in_person" ? "in_person" : s.schedule === "weekend" ? "weekend" : "weekday";
function dueFor(q: Record<string, any>, items: Record<string, any>[], dls: Record<string, any>[], s: Record<string, any>, cfg: { deadline_time: string; deadline_days: number }) {
  const track = trackOf(s);
  const ov = dls.find(o => o.quiz_id === q.id && o.student_id === s.id) ?? dls.find(o => o.quiz_id === q.id && !o.student_id && o.cohort_id === s.cohort_id && (!o.track || o.track === track));
  if (ov) return String(ov.due_at);
  const th = items.filter(i => i.kind === "theory" && (q.is_final || Number(i.module) === Number(q.module))).map(i => String(i.day)).sort();
  return th.length ? ptISO(addDays(th[th.length - 1], cfg.deadline_days), cfg.deadline_time) : null;
}
async function everyRow(table: string, select: string, filter?: (q: any) => any) {
  const out: any[] = [];
  for (let from = 0; from < 50000; from += 1000) {
    let q = db.from(table).select(select).order("id").range(from, from + 999); if (filter) q = filter(q);
    const { data, error } = await q; if (error) { console.error(table, error.message); break; }
    out.push(...(data ?? [])); if (!data || data.length < 1000) break;
  }
  return out;
}
type Item = { quiz: Record<string, any>; due: string | null; official: number | null; passed: boolean; state: "passed" | "failed" | "missing" | "upcoming" | "open" };
// LMS v2 (Part 8): students the classrooms are released to (settings.lms_v2) take their classroom's published quizzes,
// found the same way as the student function: clinical group, then added by hand, then start date + schedule + site + program.
async function v2Rooms(people: Record<string, any>[]) {
  const out = new Map<string, Record<string, any>>();
  const { data } = await db.from("settings").select("value").eq("key", "lms_v2").maybeSingle(), v = (data?.value ?? {}) as Record<string, any>;
  const pre = new Set(((v.preview ?? []) as unknown[]).map(e => String(e).toLowerCase().trim()));
  const want = people.filter(s => v.students === true || pre.has(String(s.email || "").toLowerCase().trim()));
  if (!want.length) return out;
  const [rooms, asg, mem, progs] = await Promise.all([
    everyRow("lms_classrooms", "*", q => q.eq("status", "active")), everyRow("lms_clinical_assign", "id, student_id, classroom_id, effective"),
    everyRow("lms_members", "id, student_id, classroom_id, kind, removed_at", q => q.eq("kind", "student").is("removed_at", null).not("classroom_id", "is", null)),
    everyRow("lms_programs", "id, program")]);
  rooms.sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.id - b.id);
  const pick = (id: unknown) => rooms.find(r => r.id === id);
  for (const s of want) {
    const a = asg.filter(x => x.student_id === s.id).sort((x, y) => String(y.effective).localeCompare(String(x.effective))).map(x => pick(x.classroom_id)).find(Boolean);
    const m = mem.filter(x => x.student_id === s.id).map(x => pick(x.classroom_id)).find(Boolean);
    const r = a ?? m ?? rooms.find(r => r.cohort_id === s.cohort_id && r.track === trackOf(s) && (!r.site_id || r.site_id === s.site_id)
      && (() => { const p = progs.find(x => x.id === r.program_id); return !p || p.program === "other" || p.program === s.program; })());
    if (r) out.set(s.id, r);
  }
  return out;
}
const srcIds = (q: Record<string, any>) => [Number(q.id), ...(q.copied_from ? [Number(q.copied_from)] : [])];   // a classroom copy also counts attempts on its source
// Every paid, active student (or just these ones) with where each of their published quizzes stands.
async function quizState(ids?: string[]) {
  const cfg = await lmsCfg();
  const studs = (await everyRow("students", "*", q => { q = q.not("withdrawn", "is", true).not("dropped", "is", true).not("cohort_id", "is", null); return ids ? q.in("id", ids) : q; }));
  const pays = await everyRow("payments", "id, student_id, amount, status", q => ids ? q.in("student_id", ids) : q);
  const paid = new Set(pays.filter(p => (p.status ?? "confirmed") === "confirmed" && Number(p.amount) > 0).map(p => p.student_id));
  // Students added to a classroom by hand count even before they pay, like the classroom roster.
  const hand = new Set((await everyRow("lms_members", "id, student_id", q => q.eq("kind", "student").is("removed_at", null).not("classroom_id", "is", null))).map(m => m.student_id));
  const people = studs.filter(s => (paid.has(s.id) || hand.has(s.id)) && ["hybrid", "in_person"].includes(s.program));
  const [quizzes, roomQs, dls, scheds, rooms] = await Promise.all([
    everyRow("quizzes", "*", q => q.eq("status", "published").eq("archived", false).is("classroom_id", null).is("lms_program_id", null)),
    everyRow("quizzes", "*", q => q.eq("status", "published").eq("archived", false).not("classroom_id", "is", null)),
    everyRow("quiz_deadlines", "*"),
    everyRow("program_schedules", "id, cohort_id, track, published", q => q.gt("version", 0)),
    v2Rooms(people)]);
  const atts = people.length ? await everyRow("quiz_attempts", "id, quiz_id, student_id, attempt_no, status, score, adjusted_score, pinned", q => q.in("student_id", people.map(s => s.id)).neq("status", "voided")) : [];
  const now = Date.now();
  return { cfg, list: people.map(s => {
    const items = ((scheds.find(p => p.cohort_id === s.cohort_id && p.track === trackOf(s)) ?? {}).published ?? []) as Record<string, any>[];
    const room = rooms.get(s.id) ?? null;
    const inRoom = room ? roomQs.filter(q => q.classroom_id === room.id).sort((a, b) => a.id - b.id).filter((q, i, all) => all.findIndex(o => o.is_final === q.is_final && (q.is_final || o.module === q.module)) === i) : [];
    const mine = (inRoom.length ? inRoom : quizzes.filter(q => (q.program === s.program || q.program === "all") && !(q.program === "all" && quizzes.some(o => o.program === s.program && o.is_final === q.is_final && o.module === q.module))))
      .sort((a, b) => Number(a.is_final) - Number(b.is_final) || (a.module ?? 0) - (b.module ?? 0));
    const out: Item[] = mine.map(q => { const a = atts.filter(x => x.student_id === s.id && srcIds(q).includes(Number(x.quiz_id))), off = officialOf(a), due = dueFor(q, items, dls, s, cfg), sc = off ? eff(off) : null;
      const state = off ? (sc! >= QZ_PASS ? "passed" : "failed") : due && Date.parse(due) < now ? "missing" : due ? "upcoming" : "open";
      return { quiz: q, due, official: sc, passed: state === "passed", state }; });
    return { s, items: out, room: room ? room.id : null };
  }) };
}
const when = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: TZ, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const quizName = (q: Record<string, any>) => q.is_final ? q.title : `Module ${q.module} quiz`;
// The student's own quiz summary: what's next, what's late, what needs a retake.
function summaryHtml(items: Item[]) {
  const todo = items.filter(i => i.state !== "passed");
  if (!items.length) return `<p>No quizzes are posted for you yet.</p>`;
  if (!todo.length) return `<p>You've passed every quiz posted so far. Well done!</p>`;
  const line = (i: Item) => i.state === "failed" ? `<li><b>${esc(quizName(i.quiz))}</b>: your score is ${pct(i.official!)}. You need ${QZ_PASS}% to pass; you can retake it.</li>`
    : i.state === "missing" ? `<li><b>${esc(quizName(i.quiz))}</b>: past due (was due ${esc(when(i.due!))}). You can still take it.</li>`
    : i.state === "upcoming" ? `<li><b>${esc(quizName(i.quiz))}</b>: due ${esc(when(i.due!))} Pacific time.</li>` : `<li><b>${esc(quizName(i.quiz))}</b>: open now.</li>`;
  return `<ul>${todo.map(line).join("")}</ul>`;
}
// The same summary as a short text message.
function summaryText(items: Item[]) {
  const todo = items.filter(i => i.state !== "passed");
  if (!items.length) return "No quizzes are posted for you yet.";
  if (!todo.length) return "You've passed every quiz posted so far. Well done!";
  const line = (i: Item) => i.state === "failed" ? `${quizName(i.quiz)}: ${pct(i.official!)}, retake to reach ${QZ_PASS}%`
    : i.state === "missing" ? `${quizName(i.quiz)}: past due` : i.state === "upcoming" ? `${quizName(i.quiz)}: due ${when(i.due!)}` : `${quizName(i.quiz)}: open now`;
  return todo.slice(0, 6).map(i => "- " + line(i)).join("\n") + (todo.length > 6 ? `\n- and ${todo.length - 6} more` : "");
}
function emailHtml(first: string, body: string) {
  return `<div style="font-family:Arial,sans-serif;font-size:15px;color:#1e252d;line-height:1.5"><p>Hi ${esc(first)},</p>${body}
    <p><a href="${PORTAL}" style="display:inline-block;background:#0F766E;color:#fff;text-decoration:none;padding:10px 16px;border-radius:8px;font-weight:bold">Open my quizzes</a></p>
    <p style="color:#5E716E;font-size:13px">Student Portal → LMS → Quizzes. Questions? Text us at (408) 256-1347.</p><p>CAL ACE Nursing Academy</p></div>`;
}

// ---------------------------------------------------------------- sending email (the CAL ACE mailbox)
let gtok: { value: string; account: string; exp: number } | null = null;
async function gmailToken() {
  if (gtok && gtok.exp > Date.now() + 60_000) return gtok;
  const { data: rows } = await db.from("drive_connection").select("id, refresh_token, account_email, scopes");
  const c = (rows ?? []).find(r => r.id === 2) ?? (rows ?? []).find(r => r.id === 1 && String(r.scopes ?? "").includes("gmail.send"));
  if (!c?.refresh_token) return null;
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, refresh_token: c.refresh_token, grant_type: "refresh_token" }) });
  const j = await r.json(); if (!r.ok) { console.error("gmail token", r.status, j?.error); return null; }
  gtok = { value: j.access_token, account: c.account_email, exp: Date.now() + (j.expires_in ?? 3600) * 1000 }; return gtok;
}
const b64 = (s: string) => { const b = new TextEncoder().encode(s); let x = ""; for (const c of b) x += String.fromCharCode(c); return btoa(x); };
async function gmailSend(to: string, subject: string, html: string) {
  const g = await gmailToken(); if (!g) throw new Error("No Gmail sending account is connected (Google Cloud page in the tracker).");
  const raw = [`From: =?UTF-8?B?${b64("CAL ACE Nursing Academy")}?= <${g.account}>`, `To: ${to}`, `Subject: =?UTF-8?B?${b64(subject)}?=`, "MIME-Version: 1.0",
    "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "", b64(html)].join("\r\n");
  const r = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", { method: "POST", headers: { Authorization: `Bearer ${g.value}`, "Content-Type": "application/json" },
    body: JSON.stringify({ raw: b64(raw).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") }) });
  if (!r.ok) throw new Error("Gmail " + r.status);
}

// ---------------------------------------------------------------- sending texts (the CAL ACE Quo number, like payment reminders)
const QUO_KEY = Deno.env.get("QUO_API_KEY") ?? "";
const e164 = (p: unknown) => { const d = String(p ?? "").replace(/\D/g, ""); return d.length === 10 ? "+1" + d : d.length === 11 && d[0] === "1" ? "+" + d : ""; };
async function quoSend(s: Record<string, any>, text: string, by: string) {
  if (!QUO_KEY) throw new Error("Quo isn't connected.");
  const { data: q } = await db.from("settings").select("value").eq("key", "quo").maybeSingle(), from = (q?.value ?? {}).phone_number_id, to = e164(s.phone);
  if (!from) throw new Error("No Quo number chosen."); if (!to) throw new Error("no mobile number");
  const r = await fetch("https://api.quo.com/messages", { method: "POST", headers: { Authorization: QUO_KEY, "Quo-Api-Version": "2026-03-30", "Content-Type": "application/json" }, body: JSON.stringify({ content: text, from, to: [to] }) });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error("Quo " + r.status);
  const m = j.data ?? {};
  await db.from("comm_events").upsert({ source: "quo", kind: "sms", direction: "outgoing", external_id: m.id, phone: to, student_id: s.id, who: `${s.first_name} ${s.last_name}`, preview: text.slice(0, 300),
    status: m.status, occurred_at: m.createdAt ?? new Date().toISOString(), read_at: new Date().toISOString(), read_by: by, data: { by: "Quiz reminder" } }, { onConflict: "external_id" });
}

// ---------------------------------------------------------------- reminders by hand (Grades, classroom Scores)
// channel: "email" (default), "sms" or "both". preview: true returns who would get what, without sending anything.
async function remind(req: Request) {
  const me = await staffMe(req), d = await req.json().catch(() => ({}));
  const ids = [...new Set(((d.student_ids ?? []) as unknown[]).map(String))].slice(0, 300);
  const subject = String(d.subject ?? "").trim().slice(0, 200), message = String(d.message ?? "").trim().slice(0, 5000);
  const channel = ["sms", "both"].includes(d.channel) ? String(d.channel) : "email", wantMail = channel !== "sms", wantText = channel !== "email";
  const room = Number(d.classroom_id) || null;
  if (!ids.length) throw new HttpError(400, "Choose at least one student.");
  // Instructors only write to students on the start dates assigned to them.
  if (me.instructor) { const { data: mine } = await db.rpc("class_students_ok", { p_email: me.email, p_ids: ids }); if (mine !== true) throw new HttpError(403, "You can only send reminders to students in your own classes."); }
  if (wantMail && !subject) throw new HttpError(400, "Add a subject.");
  if (!message && !d.summary) throw new HttpError(400, "Write a message or include the quiz summary.");
  if (wantText && !QUO_KEY) throw new HttpError(400, "Texting isn't connected (Quo). Send by email instead.");
  const { list } = await quizState(ids);
  const fill = (t: string, s: Record<string, any>) => t.replace(/\{first_name\}/gi, s.first_name);
  const textOf = (s: Record<string, any>, items: Item[]) => [`Hi ${s.first_name}, ${message ? fill(message, s) : "here's where your CAL ACE quizzes stand:"}`, d.summary ? summaryText(items) : "",
    `Open your quizzes: ${PORTAL}`, "CAL ACE Nursing Academy"].filter(Boolean).join("\n\n");
  // The email as plain text, for the preview only (the real email is the HTML version of the same words).
  const mailOf = (s: Record<string, any>, items: Item[]) => [`Hi ${s.first_name},`, message ? fill(message, s) : "", d.summary ? summaryText(items) : "",
    "[Open my quizzes]  Student Portal → LMS → Quizzes. Questions? Text us at (408) 256-1347.", "CAL ACE Nursing Academy"].filter(Boolean).join("\n\n");
  if (d.preview) return json(req, { skipped: ids.length - list.length, list: list.map(({ s, items }) => ({ id: s.id, name: `${s.last_name}, ${s.first_name}`,
    email: wantMail ? !!s.email : null, text: wantText ? !!e164(s.phone) : null, quizzes: items.length,
    todo: items.filter(i => i.state !== "passed").map(i => ({ quiz: quizName(i.quiz), state: i.state, due: i.due, score: i.official })) })),
    sample: list.length ? { subject: fill(subject, list[0].s), email: wantMail ? mailOf(list[0].s, list[0].items) : null, text: wantText ? textOf(list[0].s, list[0].items) : null,
      summary: d.summary ? summaryText(list[0].items) : "" } : null });
  let sent = 0; const failed: string[] = [];
  const log = (s: Record<string, any>, ch: string, err?: string) => db.from("lms_reminders").insert({ student_id: s.id, kind: "manual", subject: ch === "sms" ? "Text: " + (message || "quiz summary").slice(0, 120) : subject,
    channel: ch, classroom_id: room, sent_by: me.email, ...(err ? { status: "failed", error: err.slice(0, 300) } : {}) });
  for (const { s, items } of list) {
    const name = `${s.first_name} ${s.last_name}`, got: string[] = [];
    if (wantMail) {
      if (!s.email) failed.push(`${name}: no email`);
      else try {
        const body = (message ? message.split(/\n{2,}/).map(p => `<p>${esc(fill(p, s)).replace(/\n/g, "<br>")}</p>`).join("") : "") + (d.summary ? summaryHtml(items) : "");
        await gmailSend(s.email, fill(subject, s), emailHtml(s.first_name, body)); got.push("email to " + s.email); await log(s, "email");
      } catch (e) { failed.push(`${name}: ${(e as Error).message}`); await log(s, "email", (e as Error).message); }
    }
    if (wantText) {
      try { await quoSend(s, textOf(s, items), me.email); got.push("text"); await log(s, "sms"); }
      catch (e) { failed.push(`${name} (text): ${(e as Error).message}`); await log(s, "sms", (e as Error).message); }
    }
    if (got.length) { sent++; await db.from("activity_log").insert({ user_email: me.email, action: "Quiz reminder sent", student_id: s.id, student_name: `${s.last_name}, ${s.first_name}`, details: `${wantMail ? subject : "Text"} · ${got.join(" and ")}` }); }
  }
  const skipped = ids.length - list.length;
  return json(req, { sent, failed, skipped });
}

// ---------------------------------------------------------------- automatic reminders (daily)
async function run(req: Request) {
  const tok = req.headers.get("x-job-token"), d = await req.json().catch(() => ({}));
  let send = true, by = "Automatic reminders";
  if (tok) { const { data: ok } = await db.rpc("lms_job_ok", { p_token: tok }); if (!ok) throw new HttpError(401, "Not allowed."); }
  else { const me = await staffMe(req); if (me.instructor) throw new HttpError(403, "Only the office can run the automatic reminders."); send = d.send === true; by = me.email; }
  const { cfg, list } = await quizState(), R = cfg.reminders;
  if (tok && !R.enabled) return json(req, { skipped: "Automatic quiz reminders are turned off." });
  const since = new Date(Date.now() - 120 * 864e5).toISOString();
  const logs = await everyRow("lms_reminders", "id, student_id, quiz_id, kind, sent_at, status", q => q.gte("sent_at", since).in("kind", ["before", "overdue", "failed"]).eq("status", "sent"));
  const lastOf = (sid: string, qid: number, kind: string) => logs.filter(l => l.student_id === sid && l.quiz_id === qid && l.kind === kind).reduce((m, l) => Math.max(m, Date.parse(l.sent_at)), 0);
  const now = Date.now(), repeat = Math.max(1, Number(R.repeat_days) || 3) * 864e5 - 3600_000;   // an hour's slack so a daily job isn't skipped
  const due: { s: Record<string, any>; items: Item[]; picks: { i: Item; kind: string }[] }[] = [];
  for (const { s, items } of list) {
    if (!s.email) continue;
    const picks: { i: Item; kind: string }[] = [];
    for (const i of items) {
      if (i.state === "upcoming" && Number(R.before_hours) > 0 && Date.parse(i.due!) - now <= Number(R.before_hours) * 3600_000 && !lastOf(s.id, i.quiz.id, "before")) picks.push({ i, kind: "before" });
      else if (i.state === "missing" && R.overdue && now - lastOf(s.id, i.quiz.id, "overdue") >= repeat) picks.push({ i, kind: "overdue" });
      else if (i.state === "failed" && R.failed && now - lastOf(s.id, i.quiz.id, "failed") >= repeat) picks.push({ i, kind: "failed" });
    }
    if (picks.length) due.push({ s, items, picks });
  }
  const preview = due.slice(0, 300).map(x => ({ student_id: x.s.id, name: `${x.s.last_name}, ${x.s.first_name}`, items: x.picks.map(p => ({ quiz: quizName(p.i.quiz), kind: p.kind, due: p.i.due, score: p.i.official })) }));
  if (!send) return json(req, { enabled: !!R.enabled, total: due.length, preview });
  let sent = 0, failed = 0;
  for (const x of due) {
    const subject = x.picks.some(p => p.kind === "overdue") ? "Reminder: you have a quiz past due" : x.picks.some(p => p.kind === "failed") ? "Reminder: a quiz to retake" : "Reminder: a quiz is due soon";
    try {
      await gmailSend(x.s.email, subject, emailHtml(x.s.first_name, `<p>Here's where your CAL ACE quizzes stand:</p>${summaryHtml(x.items)}`)); sent++;
      await db.from("lms_reminders").insert(x.picks.map(p => ({ student_id: x.s.id, quiz_id: p.i.quiz.id, kind: p.kind, subject, sent_by: by })));
    } catch (e) {
      failed++; await db.from("lms_reminders").insert(x.picks.map(p => ({ student_id: x.s.id, quiz_id: p.i.quiz.id, kind: p.kind, subject, status: "failed", error: (e as Error).message.slice(0, 300), sent_by: by })));
    }
  }
  if (sent || failed) await db.from("activity_log").insert({ user_email: by, action: "Quiz reminders sent", details: `${sent} sent${failed ? `, ${failed} failed` : ""}` });
  return json(req, { sent, failed, total: due.length });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  const route = new URL(req.url).pathname.split("/").filter(Boolean).pop();
  try {
    if (route === "remind" && req.method === "POST") return await remind(req);
    if (route === "run" && req.method === "POST") return await run(req);
    return json(req, { error: "Not found" }, 404);
  } catch (e) {
    const st = e instanceof HttpError ? e.status : 500;
    if (!(e instanceof HttpError)) console.error(e);
    return json(req, { error: e instanceof HttpError ? e.message : "Something went wrong. Please try again." }, st);
  }
});
