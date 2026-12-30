// CAL ACE tracker: Text Automations. Automatic texts to CNA students from the school's Quo number.
//
// Routes (all under /functions/v1/texts/):
//   POST run       scheduler (every 15 minutes, x-cron-key): list the texts due today and tomorrow, send the ones that are ready
//   POST preview   admin   who would get which text today and tomorrow, for every rule, on or off. Nothing is stored or sent.
//   POST config    admin   { enabled?, approve? }
//   POST rule      admin   { key, is_on?, body? }
//   POST approve   admin   { ids }   these may go out (now, if it's their time)
//   POST remove    admin   { ids }   don't send these
//   POST test      admin   { key, phone }   one sample text with a made-up name, to the admin's own phone
//
// Safety: a student gets each text at most once (unique row in text_queue), at most MAX_A_DAY a day, only from 8 AM until 8 PM
// California time. Each text is checked again just before it goes out, so a student who has paid isn't asked to pay.
// A text whose sending was cut off is marked "unsure" and never sent again by itself.
// deno-lint-ignore-file no-explicit-any
import { createClient } from "npm:@supabase/supabase-js@2";
import { addDays } from "./account.ts";
import { CAREER_FIELDS } from "./career.ts";
import { EXAM_FIELDS } from "./exam.ts";
import type { QuizData } from "./quiz.ts";
import { CALL, CLOSE, COMMON, type Data, e164, fieldsIn, fill, type Item, keyOf, MAX_A_DAY, now, OPEN, plain, plan, RULES, SAMPLE, STOP, trim } from "./rules.ts";

const QUO_KEY = Deno.env.get("QUO_API_KEY") ?? "";
const ALLOWED_ORIGINS = ["https://www.calace.one", "https://strmera.calacenursingacademy.com", "http://localhost:5173"];
const MAX_PER_RUN = 60;
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
class HttpError extends Error { status: number; constructor(status: number, message: string) { super(message); this.status = status; } }
function cors(req: Request): Record<string, string> {
  const o = req.headers.get("origin") ?? "";
  return { "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(o) ? o : ALLOWED_ORIGINS[0], "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS", "Vary": "Origin" };
}
const json = (req: Request, body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });
const must = <T>(r: { data: T; error: { message: string } | null }, what: string): T => { if (r.error) throw new Error(`Couldn't read ${what}: ${r.error.message}`); return r.data; };

async function admin(req: Request) {
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!jwt) throw new HttpError(401, "Please sign in.");
  const { data } = await db.auth.getUser(jwt), email = data?.user?.email?.toLowerCase();
  if (!email) throw new HttpError(401, "Your sign-in has expired. Please sign in again.");
  const { data: st } = await db.from("staff").select("role, active, full_name").eq("email", email).maybeSingle();
  if (!st?.active || st.role !== "admin") throw new HttpError(403, "Only admins can use Text Automations.");
  return { email, name: st.full_name || email };
}

// Supabase returns at most 1,000 rows per request, so read in pages. A failed read stops the run: with payments missing,
// a student who paid would look unpaid.
async function every(table: string, select: string, filter: (q: any) => any = q => q, order = ["id"]): Promise<any[]> {
  const out: any[] = [];
  for (let from = 0; ; from += 1000) {
    let q = filter(db.from(table).select(select)); for (const o of order) q = q.order(o);
    const page = must<any>(await q.range(from, from + 999), table) ?? [];
    out.push(...page); if (page.length < 1000) return out;
  }
}
// Quizzes and modules. Classrooms in the trash, archived quizzes and voided attempts don't count.
async function loadQuiz(): Promise<QuizData> {
  const [cfg, quizzes, attempts, deadlines, schedules, rooms, members, assign, programs, resources, topics, templates, lessons] = await Promise.all([
    db.from("settings").select("key, value").in("key", ["features", "lms", "lms_v2"]),
    every("quizzes", "id, program, module, is_final, title, status, classroom_id, lms_program_id, copied_from, publish_at", q => q.eq("archived", false)),
    every("quiz_attempts", "id, quiz_id, student_id, attempt_no, status, score, adjusted_score, pinned, submitted_at", q => q.neq("status", "voided")),
    every("quiz_deadlines", "id, quiz_id, cohort_id, track, student_id, due_at"), every("program_schedules", "id, cohort_id, track, published", q => q.gt("version", 0)),
    every("lms_classrooms", "id, program_id, cohort_id, track, site_id, sort", q => q.eq("status", "active"), ["sort", "id"]),
    every("lms_members", "id, student_id, classroom_id", q => q.eq("kind", "student").is("removed_at", null).not("classroom_id", "is", null)),
    every("lms_clinical_assign", "id, student_id, classroom_id, effective"), every("lms_programs", "id, program"),
    every("lms_resources", "id, classroom_id, topic_id, kind, status", q => q.eq("status", "published").not("classroom_id", "is", null)), every("lms_topics", "id, classroom_id, module"),
    every("curriculum_templates", "id, name, program"), every("curriculum_items", "id, template_id, day_no, module", q => q.eq("kind", "theory"))]);
  const set = Object.fromEntries((must<any>(cfg, "settings") ?? []).map((r: any) => [r.key, r.value])), l = set.lms ?? {};
  return { on: set.features?.quizzes === "on", v2: set.lms_v2 ?? {}, cfg: { deadline_time: String(l.deadline_time || "17:00"), deadline_days: l.deadline_days == null ? 1 : Number(l.deadline_days) },
    quizzes, attempts, deadlines, schedules, rooms, members, assign, programs, resources, topics, templates, lessons };
}
async function load(day: string): Promise<Data> {
  const quizP = loadQuiz(); quizP.catch(() => {});   // its error is reported below
  const from = addDays(day, -150);   // far enough back to count a class's absences
  const [students, cohorts, sites, payments, adjustments, days, att, came, files, cfg, groups, assign, sessions, moves, facs, events, typed, signups, classes] = await Promise.all([
    every("students", "*", q => q.not("withdrawn", "is", true).not("dropped", "is", true)),
    every("cohorts", "id, start_date, weekday_end, weekend_end"), every("sites", "id, name, short_name, address, kind"),
    every("payments", "id, student_id, stage, amount, method, paid_on, created_at, verified_at, source, card_fee, status, reference, description, stripe_event_id, verified_by, created_by"),
    every("billing_adjustments", "id, student_id, kind, label, amount, due_date, created_at", q => q.eq("status", "active")),
    every("class_days", "cohort_id, track, day, kind", q => q.in("kind", ["clin", "theory"]).gte("day", addDays(day, -60)), ["cohort_id", "track", "day"]),
    every("attendance", "id, student_id, day, kind", q => q.eq("status", "absent").in("kind", ["theory", "clin"]).gte("day", from).lte("day", day)),
    every("attendance", "id, student_id, day, kind", q => q.eq("status", "present").in("kind", ["theory", "clin"]).gte("day", addDays(day, -8)).lte("day", day)),
    every("student_files", "id, student_id, kind", q => q.eq("review_status", "pending")),
    db.from("settings").select("key, value").in("key", ["pay_plans", "billing"]),
    every("lms_clinical_groups", "id, facility_id"), every("lms_clinical_assign", "id, student_id, group_id, effective"),
    every("lms_clinical_sessions", "id, group_id, day, student_id, replaces, shift_end"), every("lms_clinical_moves", "id, group_id, facility_id, effective"),
    every("lms_facilities", "id, name, address"),
    every("schedule_events", "id, title, kind, day, start_time, end_time, site_id, program, cohort_id, created_at, updated_at", q => q.in("kind", ["orientation", "event"]).gte("day", addDays(day, -2)).lte("day", addDays(day, 60))),
    every("activity_log", "id, student_id, field, at", q => q.in("field", [...EXAM_FIELDS, ...CAREER_FIELDS]).gte("at", new Date(Date.now() - 4 * 864e5).toISOString())),
    every("bls_registrations", "id, full_name, email, phone, data, imported_at"),
    every("program_classes", "id, day, start_time, location", q => q.eq("program", "bls").eq("archived", false).gte("day", day).lte("day", addDays(day, 4)))]);
  const entered = new Map<string, string>(); for (const x of typed) { const k = x.student_id + "|" + x.field; if (!entered.has(k) || x.at > entered.get(k)!) entered.set(k, x.at); }
  const set = Object.fromEntries((must<any>(cfg, "settings") ?? []).map((r: any) => [r.key, r.value]));
  if (!set.pay_plans || !set.billing) throw new Error("The payment settings are missing.");
  // Absences marked in the classroom's Clinical Groups live in their own table.
  const sBy = new Map(sessions.map(x => [x.id, x])), near = sessions.filter(x => x.day >= from && x.day <= day).map(x => x.id);
  const cAbs: any[] = [];
  for (let i = 0; i < near.length; i += 100) cAbs.push(...await every("lms_clinical_att", "id, session_id, student_id, status", q => q.in("status", ["absent", "excused", "present"]).in("session_id", near.slice(i, i + 100))));
  const absences = [...att.map(a => ({ student_id: a.student_id, kind: a.kind, day: a.day })), ...cAbs.filter(a => a.status !== "present").map(a => ({ student_id: a.student_id, kind: "clin", day: sBy.get(a.session_id)!.day, excused: a.status === "excused" }))];
  const present = [...came.map(a => ({ student_id: a.student_id, kind: a.kind, day: a.day })), ...cAbs.filter(a => a.status === "present").map(a => ({ student_id: a.student_id, kind: "clin", day: sBy.get(a.session_id)!.day }))];
  // A student in a clinical group starts on that group's first date for them, at that group's facility.
  const groupStart = new Map<string, { day: string; site: string; address: string; days: { day: string; end?: number }[] }>(), at = (l: any[], d: string) => l.filter(x => x.effective <= d).sort((a, b) => a.effective < b.effective ? -1 : 1).pop();
  for (const id of new Set(assign.map(a => a.student_id))) {
    const mine = assign.filter(a => a.student_id === id);
    const own = sessions.filter(x => x.student_id ? x.student_id === id : at(mine, x.day)?.group_id === x.group_id && !sessions.some(o => o.replaces === x.id && o.student_id === id)).sort((a, b) => a.day < b.day ? -1 : 1), first = own[0];
    if (!first) continue;
    const g = groups.find(x => x.id === first.group_id), f = facs.find(x => x.id === (at(moves.filter(m => m.group_id === first.group_id), first.day)?.facility_id ?? g?.facility_id));
    groupStart.set(id, { day: first.day, site: f?.name ?? "", address: f?.address ?? "",
      days: own.map(x => { const [h, m] = String(x.shift_end ?? "").split(":").map(Number); return { day: x.day, end: h ? h + (m || 0) / 60 : undefined }; }) });
  }
  return { students, cohorts, sites, payments, adjustments, days, absences, present, inReview: files, quiz: await quizP, events, entered, bls: { signups, classes }, plans: set.pay_plans, billing: set.billing, groupStart };
}

type Rule = { key: string; is_on: boolean; on_since: string | null; body: string };
const rulesNow = async () => (must<any>(await db.from("text_rules").select("key, is_on, on_since, body").order("sort"), "text_rules") ?? []) as Rule[];
const config = async () => must<any>(await db.from("text_config").select("*").eq("id", 1).maybeSingle(), "text_config") as { enabled: boolean; approve: boolean };
const setConfig = async (v: Record<string, unknown>) => { must(await db.from("text_config").update(v).eq("id", 1), "text_config"); };

// ---------------------------------------------------------------- Quo
type Sent = { id: string; status: string; at: string };
class Stop extends Error {}                                  // nothing can be sent right now: keep the text and say why
class Refused extends Error { quiet = false; }               // this text can't go to this number
async function quoSend(phone: string, text: string): Promise<Sent> {
  if (!QUO_KEY) throw new Stop("Quo isn't connected.");
  const q = (must<any>(await db.from("settings").select("value").eq("key", "quo").maybeSingle(), "settings")?.value ?? {}) as { phone_number_id?: string };
  if (!q.phone_number_id) throw new Stop("Choose the Quo number on the Communications page.");
  const r = await fetch("https://api.quo.com/messages", { method: "POST", signal: AbortSignal.timeout(20_000),
    headers: { Authorization: QUO_KEY, "Quo-Api-Version": "2026-03-30", "Content-Type": "application/json" }, body: JSON.stringify({ content: text, from: q.phone_number_id, to: [phone] }) });
  const j = await r.json().catch(() => ({})), said = `${j.title ?? ""} ${j.message ?? ""}`;
  if (r.ok) return { id: String(j.data?.id ?? ""), status: j.data?.status ?? "sent", at: j.data?.createdAt ?? new Date().toISOString() };
  if (r.status === 402) throw new Stop("Quo is out of prepaid credits. Add credits in Quo.");
  if (r.status === 429) throw new Stop("Quo asked us to slow down. The rest go out in the next run.");
  if (r.status === 401 || r.status === 403 || /A2P/i.test(said)) throw new Stop(`Quo isn't accepting texts: ${(j.message ?? r.status)}`);
  if (/opted out/i.test(said) || String(j.code ?? "") === "21610") { const e = new Refused("The student replied STOP."); e.quiet = true; throw e; }
  if (r.status < 500) throw new Refused("Quo: " + String(j.message ?? r.status).slice(0, 200));
  throw new Error("Quo " + r.status);                        // it may or may not have gone out
}

// ---------------------------------------------------------------- the job
const LOST = "No longer needed.";
async function job() {
  const cfg = await config(), n = now(), done = { sent: 0, failed: 0, listed: 0 };
  if (!cfg?.enabled) return { ...done, note: "Switched off." };
  if (n.hour < OPEN - 1 || n.hour >= CLOSE + 1) return { ...done, note: "Outside texting hours." };
  // A run that was cut off can leave a text marked "sending". It may have left, so it isn't sent again.
  must(await db.from("text_queue").update({ status: "unsure", info: "Sending was cut off. Check the student's conversation before texting again." }).eq("status", "sending").lt("taken_at", new Date(Date.now() - 10 * 60_000).toISOString()), "text_queue");

  const rules = new Map((await rulesNow()).map(r => [r.key, r])), data = await load(n.day), smsBilling = !!data.billing?.reminders?.sms;
  const live = (r?: Rule) => !!r?.is_on && !(smsBilling && r.key.startsWith("pay_"));   // Billing's own payment texts are on: don't send two
  const items = trim(plan(data, n).filter(i => { const r = rules.get(i.rule); return live(r) && !!r!.on_since && i.send_on >= now(new Date(r!.on_since)).day; }));
  const want = new Map(items.map(i => [keyOf(i), i])), bodyOf = (i: Item) => fill(rules.get(i.rule)!.body, i.values);

  // Also the ones cancelled earlier as no longer needed: they can become needed again (a result corrected, a date moved back).
  const recent = () => every("text_queue", "*", q => q.or(`send_on.gte.${addDays(n.day, -1)},status.in.(waiting,ready),and(status.eq.skipped,info.eq."${LOST}",send_on.gte.${addDays(n.day, -90)})`));
  const have = new Map((await recent()).map(r => [keyOf(r), r]));
  const fresh = items.filter(i => !have.has(keyOf(i))).map(i => ({ student_id: i.student_id, rule: i.rule, event: i.event, send_on: i.send_on, body: bodyOf(i), status: i.hold ? "skipped" : cfg.approve ? "waiting" : "ready", info: i.hold ?? null }));
  for (let i = 0; i < fresh.length; i += 200) must(await db.from("text_queue").upsert(fresh.slice(i, i + 200), { onConflict: "student_id,rule,event", ignoreDuplicates: true }), "text_queue");
  done.listed = fresh.length;

  // Bring the list up to date: new amounts and dates, texts nobody needs any more, and texts that missed their day.
  for (const r of have.values()) {
    const open = r.status === "waiting" || r.status === "ready", i = want.get(keyOf(r)), set = (v: Record<string, unknown>) => db.from("text_queue").update(v).eq("id", r.id).eq("status", r.status).then(x => must(x, "text_queue"));
    // On the call list, and since then they passed (or a record was corrected): off the list.
    if (r.status === "skipped" && !i && String(r.info).startsWith(CALL) && r.send_on >= n.day) { await set({ info: LOST }); continue; }
    if (!open && !(r.status === "skipped" && i && (r.info === LOST || (String(r.info).startsWith(CALL) && r.info !== i.hold)))) continue;
    if (!i) { await set(r.send_on < n.day ? { status: "expired", info: "Its day passed." } : { status: "skipped", info: LOST }); continue; }
    if (i.hold) { await set({ status: "skipped", info: i.hold }); continue; }   // over the absence limit: staff call them
    const body = bodyOf(i);
    if (!open) await set({ status: cfg.approve ? "waiting" : "ready", info: null, send_on: i.send_on, body });
    else if (body !== r.body || i.send_on !== r.send_on) await set({ send_on: i.send_on, body });
  }

  const all = await recent(), phone = new Map(data.students.map(s => [s.id, s])), today = new Map<string, number>(), light = new Set<string>();
  for (const r of all) if ((r.status === "sent" || r.status === "unsure" || r.status === "sending") && r.taken_at && now(new Date(r.taken_at)).day === n.day) { today.set(r.student_id, (today.get(r.student_id) ?? 0) + 1); if (RULES[r.rule]?.light) light.add(r.student_id); }
  const due = all.filter(r => (r.status === "waiting" || r.status === "ready") && want.has(keyOf(r)) && r.send_on === n.day).sort((a, b) => RULES[a.rule].rank - RULES[b.rule].rank || a.id - b.id);
  let problem: string | null = null, tries = 0;
  for (const r of due) {
    const t = RULES[r.rule], h = now().hour;
    if (h >= t.until) { must(await db.from("text_queue").update({ status: "expired", info: r.status === "waiting" ? "Nobody approved it in time." : "It was too late in the day." }).eq("id", r.id).eq("status", r.status), "text_queue"); continue; }
    if (r.status !== "ready" || h < Math.max(want.get(keyOf(r))!.at ?? t.at, OPEN) || h >= CLOSE || tries >= MAX_PER_RUN) continue;
    if ((today.get(r.student_id) ?? 0) >= MAX_A_DAY) { must(await db.from("text_queue").update({ status: "skipped", info: `Already got ${MAX_A_DAY} automatic texts that day.` }).eq("id", r.id).eq("status", "ready"), "text_queue"); continue; }
    if (t.light && light.has(r.student_id)) { must(await db.from("text_queue").update({ status: "skipped", info: "Another check-in text already went out that day." }).eq("id", r.id).eq("status", "ready"), "text_queue"); continue; }
    const s = phone.get(r.student_id)!, to = e164(s.phone);
    // Claim it first, so two runs at the same time can't send it twice.
    const got = must<any>(await db.from("text_queue").update({ status: "sending", taken_at: new Date().toISOString() }).eq("id", r.id).eq("status", "ready").select("id"), "text_queue");
    if (!got?.length) continue;
    tries++;
    const mark = async (v: Record<string, unknown>) => { const { error } = await db.from("text_queue").update(v).eq("id", r.id); if (error) console.error("text_queue", r.id, error.message); };
    try {
      const before = must<any>(await db.from("text_queue").select("id").eq("student_id", r.student_id).eq("status", "sent").limit(1), "text_queue");
      const text = r.body + (before?.length ? "" : STOP), m = await quoSend(to, text);
      await mark({ status: "sent", body: text, sent_at: m.at, external_id: m.id || null });
      today.set(r.student_id, (today.get(r.student_id) ?? 0) + 1); if (t.light) light.add(r.student_id); done.sent++;
      const who = `${s.first_name} ${s.last_name}`.trim();
      // The text is out: a failed note about it must not look like a failed text.
      if (m.id) { const { error } = await db.from("comm_events").upsert({ source: "quo", kind: "sms", direction: "outgoing", external_id: m.id, phone: to, student_id: s.id, who, preview: text.slice(0, 300), status: m.status, occurred_at: m.at,
        read_at: new Date().toISOString(), read_by: "automatic", data: { by: "Automatic text" } }, { onConflict: "external_id" }); if (error) console.error("comm_events", error.message); }
      await db.from("activity_log").insert({ user_email: "Automatic text", action: "Text sent", student_id: s.id, student_name: `${s.last_name}, ${s.first_name}`, details: text.slice(0, 300) });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Failed";
      if (e instanceof Stop) { await mark({ status: "ready", taken_at: null }); problem = msg; break; }
      if (e instanceof Refused) await mark({ status: e.quiet ? "skipped" : "failed", info: msg });
      else await mark({ status: "unsure", info: "Quo didn't answer clearly. Check the student's conversation before texting again." });
      done.failed++;
    }
  }
  await setConfig({ last_run: new Date().toISOString(), ...(problem || tries ? { problem } : {}) });
  return { ...done, ...(problem ? { problem } : {}) };
}

const log = (me: { email: string }, action: string, details: string) => db.from("activity_log").insert({ user_email: me.email, action, details });
const idsOf = (d: any) => { const ids = (Array.isArray(d.ids) ? d.ids : []).map(Number).filter(Number.isInteger).slice(0, 500); if (!ids.length) throw new HttpError(400, "Choose at least one text."); return ids; };

async function handle(req: Request, route: string) {
  if (route === "run") {
    const ok = must<any>(await db.rpc("check_cron_key", { k: req.headers.get("x-cron-key") ?? "" }), "the job key");
    if (!ok) throw new HttpError(401, "Not allowed.");
    return await job();
  }
  const me = await admin(req), d = await req.json().catch(() => ({}));
  if (route === "preview") {
    const n = now(), rules = new Map((await rulesNow()).map(r => [r.key, r])), data = await load(n.day), who = new Map(data.students.map(s => [s.id, `${s.last_name}, ${s.first_name}`]));
    return { today: n.day, sms_billing: !!data.billing?.reminders?.sms, items: trim(plan(data, n)).map(i => ({ rule: i.rule, send_on: i.send_on, student_id: i.student_id, name: who.get(i.student_id), hold: i.hold ?? null, body: fill(rules.get(i.rule)?.body ?? "", i.values) })) };
  }
  if (route === "config") {
    const v: Record<string, unknown> = { updated_by: me.email, updated_at: new Date().toISOString() };
    if (typeof d.enabled === "boolean") { v.enabled = d.enabled; v.problem = null; } if (typeof d.approve === "boolean") v.approve = d.approve;
    // Switching the whole thing back on starts from today: nothing from the time it was off goes out.
    if (d.enabled === true && !(await config()).enabled) must(await db.from("text_rules").update({ on_since: new Date().toISOString() }).eq("is_on", true), "text_rules");
    await setConfig(v); await log(me, "Text Automations", [typeof d.enabled === "boolean" ? `Switched ${d.enabled ? "on" : "off"}` : "", typeof d.approve === "boolean" ? (d.approve ? "Staff approve each text" : "Texts go out without approval") : ""].filter(Boolean).join(". "));
    return { ok: true };
  }
  if (route === "rule") {
    const key = String(d.key ?? ""), r = (await rulesNow()).find(x => x.key === key); if (!r || !RULES[key]) throw new HttpError(404, "That text isn't on the list.");
    const v: Record<string, unknown> = { updated_by: me.email, updated_at: new Date().toISOString() };
    if (d.body != null) {
      const body = plain(String(d.body)); if (!body) throw new HttpError(400, "Write the text first."); if (body.length > 480) throw new HttpError(400, "Keep the text under 480 characters.");
      const ok = [...COMMON, ...RULES[key].fields], bad = fieldsIn(body).filter(f => !ok.includes(f));
      if (bad.length) throw new HttpError(400, `This text can't use {${bad[0]}}. It can use ${ok.map(f => `{${f}}`).join(", ")}.`);
      v.body = body;
    }
    if (typeof d.is_on === "boolean") { v.is_on = d.is_on; if (d.is_on !== r.is_on) v.on_since = d.is_on ? new Date().toISOString() : null; }
    must(await db.from("text_rules").update(v).eq("key", key), "text_rules");
    // New wording needs a new look: texts approved with the old wording go back to waiting.
    if (v.body && v.body !== r.body && (await config()).approve) must(await db.from("text_queue").update({ status: "waiting", decided_by: null }).eq("rule", key).eq("status", "ready"), "text_queue");
    await log(me, "Text Automations", `${key}: ${[v.body && v.body !== r.body ? "wording changed" : "", typeof d.is_on === "boolean" ? (d.is_on ? "switched on" : "switched off") : ""].filter(Boolean).join(", ") || "saved"}`);
    return { ok: true, body: v.body ?? r.body };
  }
  if (route === "approve") {
    if (!(await config()).enabled) throw new HttpError(409, "Text Automations is switched off.");
    const got = must<any>(await db.from("text_queue").update({ status: "ready", decided_by: me.email }).in("id", idsOf(d)).eq("status", "waiting").select("id"), "text_queue") ?? [];
    await log(me, "Text Automations", `${got.length} approved`);
    return { approved: got.length, ...(await job()) };
  }
  if (route === "remove") {
    const got = must<any>(await db.from("text_queue").update({ status: "removed", decided_by: me.email }).in("id", idsOf(d)).in("status", ["waiting", "ready"]).select("id"), "text_queue") ?? [];
    await log(me, "Text Automations", `${got.length} removed before sending`);
    return { removed: got.length };
  }
  if (route === "test") {
    const r = (await rulesNow()).find(x => x.key === d.key), to = e164(d.phone); if (!r) throw new HttpError(404, "That text isn't on the list."); if (!to) throw new HttpError(400, "Enter a 10-digit US phone number.");
    try { await quoSend(to, fill(r.body, SAMPLE) + STOP); } catch (e) { throw new HttpError(502, e instanceof Error ? e.message : "The test didn't go out."); }
    await log(me, "Text Automations", `Test of ${r.key} sent to a number ending ${to.slice(-4)}`);
    return { ok: true };
  }
  throw new HttpError(404, "Not found");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  try {
    if (req.method !== "POST") throw new HttpError(404, "Not found");
    return json(req, await handle(req, new URL(req.url).pathname.split("/").filter(Boolean).pop() ?? ""));
  } catch (e) {
    if (!(e instanceof HttpError)) console.error(e);
    return json(req, { error: e instanceof HttpError ? e.message : "Something went wrong. Please try again." }, e instanceof HttpError ? e.status : 500);
  }
});
