// Text Automations: who gets which text, and when. No database or network here, so it can be tested on its own.
// deno-lint-ignore-file no-explicit-any
import { addDays, computeAccount } from "./account.ts";
import { type Bls, blsSoon, careerTexts } from "./career.ts";
import { eventTexts, examTexts } from "./exam.ts";
import { numbers, type QuizData, quizNames, standing, TRIES } from "./quiz.ts";

type Row = Record<string, any>;
export const PORTAL = "https://portal.calacenursingacademy.com/student/";
export const OPEN = 8, CLOSE = 20;     // texts only go out from 8 AM until 8 PM, California time
export const MAX_A_DAY = 2;            // automatic texts per student per day, and only one of them a "light" one, so a text that matters still fits
export const HYBRID_ABSENT = 18;       // 6 PM: an hour into the second Hybrid session
export const STOP = " Reply STOP to opt out.";

// at: earliest hour. until: too late after this hour (a "good morning" text is no use at noon).
export const RULES: Record<string, { rank: number; at: number; until: number; fields: string[]; light?: boolean }> = {
  clinical_start: { rank: 1, at: 17, until: CLOSE, fields: ["clinical_date", "clinical_site", "clinical_address"] },
  start_hybrid: { rank: 2, at: 17, until: CLOSE, fields: ["start_date"] },
  start_in_person: { rank: 2, at: 17, until: CLOSE, fields: ["start_date"] },
  first_morning: { rank: 3, at: OPEN, until: 10, fields: ["start_date"] },
  missed_clinical_hybrid: { rank: 4, at: OPEN, until: CLOSE, fields: ["class_day", "absence_note"] },
  missed_clinical_in_person: { rank: 4, at: OPEN, until: CLOSE, fields: ["class_day", "absence_note"] },
  missed_theory_hybrid: { rank: 5, at: OPEN, until: CLOSE, fields: ["class_day", "absence_note"] },
  missed_theory_in_person: { rank: 5, at: OPEN, until: CLOSE, fields: ["class_day", "absence_note"] },
  pay_missed: { rank: 6, at: 10, until: CLOSE, fields: ["payment", "amount", "due_date"] },
  pay_due: { rank: 7, at: 10, until: CLOSE, fields: ["payment", "amount", "due_date"] },
  signup_received: { rank: 3, at: OPEN, until: CLOSE, fields: ["start_date"] },
  payment_received: { rank: 9, at: OPEN, until: CLOSE, fields: ["amount", "balance"] },
  paid_in_full: { rank: 9, at: OPEN, until: CLOSE, fields: ["amount"] },
  first_clinical_done: { rank: 10, at: 16, until: CLOSE, fields: [] },
  first_day_done: { rank: 11, at: OPEN, until: CLOSE, fields: [], light: true },
  clinical_week: { rank: 12, at: 16, until: CLOSE, fields: [], light: true },
  weekly_checkin: { rank: 13, at: 14, until: CLOSE, fields: [], light: true },
  final_reminder: { rank: 5, at: 10, until: CLOSE, fields: ["exam_date", "quiz_link"] },
  final_prep: { rank: 8, at: 10, until: CLOSE, fields: ["exam_date", "quiz_link"] },
  quiz_failed: { rank: 9, at: OPEN, until: CLOSE, fields: ["quizzes", "quiz_link"] },
  quiz_unfinished: { rank: 10, at: OPEN, until: CLOSE, fields: ["quizzes", "quiz_link"] },
  quiz_weekly: { rank: 11, at: 14, until: CLOSE, fields: ["quizzes", "quiz_link"], light: true },
  last_theory_day: { rank: 14, at: 14, until: CLOSE, fields: [], light: true },
  skills_practice: { rank: 15, at: 10, until: CLOSE, fields: ["clinical_date"], light: true },
  new_module: { rank: 16, at: OPEN, until: CLOSE, fields: ["modules", "quiz_link"], light: true },
  exam_tomorrow: { rank: 1, at: 12, until: CLOSE, fields: ["exam_details"] },
  orientation_day: { rank: 1, at: OPEN, until: CLOSE, fields: ["event", "event_when", "event_place"] },
  clin_event: { rank: 2, at: OPEN, until: CLOSE, fields: ["event", "event_when", "event_place"] },
  grad_reminder: { rank: 2, at: OPEN, until: CLOSE, fields: ["event", "event_when", "event_place"] },
  exam_booked: { rank: 3, at: OPEN, until: CLOSE, fields: ["exam_details"] },
  exam_passed: { rank: 4, at: OPEN, until: CLOSE, fields: [] },
  exam_failed: { rank: 4, at: OPEN, until: CLOSE, fields: ["exam_part"] },
  form_sent: { rank: 6, at: OPEN, until: CLOSE, fields: [] },
  grad_soon: { rank: 7, at: 10, until: CLOSE, fields: ["event", "event_when", "event_place"] },
  exam_unbooked: { rank: 8, at: 10, until: CLOSE, fields: [] },
  exam_prep: { rank: 9, at: 11, until: CLOSE, fields: ["exam_details"] },
  grad_done: { rank: 9, at: OPEN, until: CLOSE, fields: [], light: true },
  clin_event_after: { rank: 10, at: OPEN, until: CLOSE, fields: [], light: true },
  orientation_after: { rank: 10, at: OPEN, until: CLOSE, fields: [], light: true },
  bls_tomorrow: { rank: 2, at: 11, until: CLOSE, fields: ["bls_when", "bls_place"] },
  event_tba: { rank: 8, at: OPEN, until: CLOSE, fields: ["event"] },
  clin_site_set: { rank: 6, at: OPEN, until: CLOSE, fields: ["clinical_site", "clinical_address", "clinical_date"] },
  cert_final: { rank: 4, at: 11, until: CLOSE, fields: ["cert_expires"] },
  cert_renew: { rank: 6, at: 11, until: CLOSE, fields: ["cert_expires"] },
  cert_added: { rank: 7, at: OPEN, until: CLOSE, fields: ["cert_expires"] },
  cert_year1: { rank: 7, at: 11, until: CLOSE, fields: ["cert_expires"] },
  job_openings: { rank: 12, at: 11, until: CLOSE, fields: [], light: true },
  job_interview: { rank: 13, at: 11, until: CLOSE, fields: [], light: true },
  job_checkin: { rank: 14, at: 11, until: CLOSE, fields: [], light: true },
  alumni_checkin: { rank: 15, at: 11, until: CLOSE, fields: [], light: true },
  docs_missing: { rank: 8, at: 11, until: CLOSE, fields: ["missing_items", "docs_due"] },
};
// Absences allowed in theory, and the same number again in clinicals (Student Handbooks, section V.A). More than this means
// dismissal, so those students never get an automatic text: staff call them.
export const ALLOWED: Record<string, number> = { hybrid: 2, in_person: 1 };
export const CALL = "Call the student: ";
const LATE = 19;                        // something that happens after 7 PM is texted the next morning, not minutes before 8 PM
const END: Record<string, number> = { weekday: 16, weekend: 19.5, in_person: 18 };   // when a clinical day is over (3:30, 7:30 and 5:30 PM)
export const COMMON = ["first_name", "portal_link"];

const REQS: [string, string][] = [["form_283b", "283B form"], ["live_scan", "Live Scan"], ["tb_test", "TB test"], ["physical_exam", "Physical exam"], ["onboarding", "Onboarding letter"], ["valid_id", "Valid ID"]];
const isCovidSite = (x: Row | null) => !!x && /american river|cedarwood/i.test(`${x.name} ${x.short_name}`);
export const nice = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric" });
const money = (n: number) => "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const diff = (a: string, b: string) => Math.round((Date.parse(a + "T12:00:00Z") - Date.parse(b + "T12:00:00Z")) / 864e5);
export const e164 = (p: unknown) => { const d = String(p ?? "").replace(/\D/g, ""); return d.length === 10 ? "+1" + d : d.length === 11 && d[0] === "1" ? "+" + d : ""; };
// Curly quotes and long dashes would make a text cost more than twice as much.
export const plain = (t: string) => t.replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/[\u2013\u2014]/g, "-").replace(/\u2026/g, "...").replace(/[ \t\u00A0]+/g, " ").trim();
export const fieldsIn = (t: string) => [...new Set([...t.matchAll(/\{([^{}]*)\}/g)].map(m => m[1]))];
export const fill = (t: string, v: Record<string, string>) => plain(t.replace(/\{(\w+)\}/g, (_m, k) => v[k] ?? ""));
export function now(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(d).map(x => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) + Number(p.minute) / 60 };
}

export type Data = { students: Row[]; cohorts: Row[]; sites: Row[]; payments: any[]; adjustments: any[]; days: Row[]; absences: { student_id: string; kind: string; day: string; excused?: boolean }[];
  present?: { student_id: string; kind: string; day: string }[];   // the last days only
  quiz?: QuizData; events?: Row[]; entered?: Map<string, string>; bls?: Bls;   // Schedule entries; when staff last changed an exam field
  inReview: { student_id: string; kind: string }[]; plans: any; billing: any; groupStart?: Map<string, { day: string; site: string; address: string; days?: { day: string; end?: number }[] }> };
export type Item = { student_id: string; rule: string; event: string; send_on: string; at?: number; hold?: string; values: Record<string, string> };   // at: a later hour than the rule's own. hold: why it isn't sent

const by = (list: any[], k: string) => { const m = new Map<any, any[]>(); for (const x of list) { if (!m.has(x[k])) m.set(x[k], []); m.get(x[k])!.push(x); } return m; };

const weekday = (d: string) => new Date(d + "T12:00:00Z").getUTCDay();
const monday = (d: string) => addDays(d, -((new Date(d + "T12:00:00Z").getUTCDay() + 6) % 7));
// The day a text about something that just happened goes out.
const soonest = (t: string) => { const w = now(new Date(t)); return w.hour < LATE ? w.day : addDays(w.day, 1); };

// Every text dated today or tomorrow. Called again right before sending: a text that is no longer in this list isn't sent.
export function plan(d: Data, n: { day: string; hour: number }): Item[] {
  const out: Item[] = [], tomorrow = addDays(n.day, 1), soon = (x: string) => x === n.day || x === tomorrow;
  const pays = by(d.payments, "student_id"), adjs = by(d.adjustments, "student_id"), abs = by(d.absences, "student_id"), co = new Map(d.cohorts.map(c => [c.id, c])), st = new Map(d.sites.map(x => [x.id, x]));
  const review = new Set(d.inReview.map(f => f.student_id + "|" + (f.kind === "283b_signed" ? "form_283b" : f.kind === "covid_card" ? "covid_vaccine" : f.kind)));
  const rate = Number((d.billing.fees ?? []).find((f: Row) => /make-?up/i.test(f.name ?? ""))?.amount ?? 11.24);   // the make-up rate in Billing's settings
  const here = new Set((d.present ?? []).map(x => `${x.student_id}|${x.kind}|${x.day}`)), calendar = new Map<string, string[]>();
  for (const x of d.days) { const k = `${x.kind}|${x.cohort_id}|${x.track}`; if (!calendar.has(k)) calendar.set(k, []); calendar.get(k)!.push(x.day); }
  const firstClin = new Map<string, string>();
  for (const x of d.days) if (x.kind === "clin") { const k = x.cohort_id + "|" + x.track; if (!firstClin.has(k) || x.day < firstClin.get(k)!) firstClin.set(k, x.day); }
  const bls = blsSoon(d.bls, n.day);
  for (const s of d.students) {
    if (s.withdrawn || s.dropped || !e164(s.phone) || !["hybrid", "in_person"].includes(s.program)) continue;
    if (s.text_consent === false) continue;   // left the texting box empty when signing up
    const c = co.get(s.cohort_id) ?? null, start = c?.start_date as string | undefined, ip = s.program === "in_person", site = st.get(s.site_id) ?? null;
    const track = ip ? "in_person" : s.schedule === "weekend" ? "weekend" : "weekday";
    const base = { first_name: String(s.first_name ?? "").trim() || "there", portal_link: PORTAL };
    const add = (rule: string, event: string, send_on: string, v: Record<string, string>, at?: number, hold?: string) => { if (soon(send_on)) out.push({ student_id: s.id, rule, event, send_on, at, hold, values: { ...base, ...v } }); };

    // The one text someone gets before paying: they registered online and ticked the texting box.
    if (s.text_consent === true && s.signup_source === "Registration page" && s.created_at && start && start > n.day) add("signup_received", "signup", soonest(s.created_at), { start_date: nice(start) });
    const mine = pays.get(s.id) ?? [], real = mine.filter(p => (p.status ?? "confirmed") === "confirmed" && Number(p.amount) > 0);
    if (!real.length) continue;   // every other text is for enrolled students only: someone who paid

    const a = computeAccount(s, c, mine, adjs.get(s.id) ?? [], d.plans, d.billing);
    if (a.balance > 0) for (const r of a.sch) {
      if (r.open <= 0 || !r.due || r.status === "pending") continue;
      const v = { payment: r.label.toLowerCase(), amount: money(Math.min(r.open, a.balance)), due_date: nice(r.due) };
      add("pay_due", r.k + "|" + r.due, addDays(r.due, -3), v); add("pay_missed", r.k + "|" + r.due, addDays(r.due, 1), v);
    }
    // One payment can be saved as several rows (one per installment it covers): that is one text with the total.
    // Not for records copied from the old tracker, a sponsor's payment, or a payment older than a week that staff enter now.
    const posts = new Map<string, { t: string; sum: number; fee: number }>();
    for (const p of real) {
      if (p.source === "import" || p.method === "sponsor") continue;
      const t = p.verified_at && p.verified_at > p.created_at ? p.verified_at : p.created_at;
      if (p.paid_on && diff(now(new Date(t)).day, p.paid_on) > 7) continue;
      const k = p.stripe_event_id ? String(p.stripe_event_id).split(":")[0] : "m" + String(p.created_at).slice(0, 16), g = posts.get(k) ?? { t, sum: 0, fee: 0 };
      g.sum += Number(p.amount); g.fee += Number(p.card_fee ?? 0); if (t > g.t) g.t = t; posts.set(k, g);
    }
    const latest = [...posts].sort((x, y) => x[1].t < y[1].t ? -1 : 1).pop()?.[0];
    for (const [k, g] of posts) {
      const amount = money(g.sum) + (g.fee > 0 ? ` (plus ${money(g.fee)} card fee)` : "");
      if (a.balance > 0) add("payment_received", k, soonest(g.t), { amount, balance: money(a.balance) });
      else if (k === latest) add("paid_in_full", k, soonest(g.t), { amount });
    }
    if (start) {
      const v = { start_date: nice(start) };
      add(ip ? "start_in_person" : "start_hybrid", start, addDays(start, -1), v);
      if (!ip) add("first_morning", start, start, v);
      // Documents: 3 days before the deadline, then every week after it until the class ends.
      const due = addDays(start, ip ? 1 : 6), end = s.end_date || (s.schedule === "weekend" && c.weekend_end) || c.weekday_end || c.weekend_end || addDays(start, 60);
      const list = isCovidSite(site) ? [...REQS, ["covid_vaccine", "Covid vaccination card"] as [string, string]] : REQS;
      const missing = list.filter(([k]) => !s[k] && !review.has(s.id + "|" + k)).map(([, l]) => l);
      if (missing.length) for (const day of [n.day, tomorrow]) {
        const late = diff(day, due); if (late !== -3 && !(late > 0 && late % 7 === 0 && day <= end)) continue;
        add("docs_missing", `${due}|${late}`, day, { missing_items: missing.join(", "), docs_due: late < 0 ? `due ${nice(due)}` : `past due (${nice(due)})` });
      }
    }
    const absent = abs.get(s.id) ?? [], usedTheory = new Set(absent.filter(x => x.kind === "theory" && (!start || x.day >= start)).map(x => x.day)).size;
    if (start) {
      // Both classes end at 8 PM or later, so this goes out on Day 2, to students marked present on Day 1. In-Person: at lunch.
      if (here.has(`${s.id}|theory|${start}`)) add("first_day_done", start, addDays(start, 1), {}, ip ? 11.5 : undefined);
      // Wednesdays with a theory class. Not to someone over the absence limit: staff call them.
      if (usedTheory <= ALLOWED[s.program]) for (const day of calendar.get(`theory|${s.cohort_id}|${track}`) ?? []) if (day > start && weekday(day) === 3) add("weekly_checkin", day, day, {}, ip ? 11.5 : undefined);
    }
    // First clinical day: the student's own clinical group when they have one, else their class calendar (or the later class they do clinicals with).
    const g = d.groupStart?.get(s.id), clin = g?.day ?? (s.clinical_later ? undefined : firstClin.get((s.clinical_cohort_id || s.cohort_id) + "|" + track));
    const help = { day: n.day, add, nice, at: (t: string) => now(new Date(t)) }, usedClin = new Set(absent.filter(x => x.kind === "clin" && (!start || x.day >= start)).map(x => x.day)).size;
    eventTexts(d.events ?? [], s, st, usedTheory <= ALLOWED[s.program] && usedClin <= ALLOWED[s.program], help);
    examTexts(s, d.entered ?? new Map(), help);
    careerTexts(s, { entered: d.entered ?? new Map(), bls, site, clin }, help);
    if (start) {
      const theory = [...(calendar.get(`theory|${s.cohort_id}|${track}`) ?? [])].sort(), last = theory[theory.length - 1], fine = usedTheory <= ALLOWED[s.program], lunch = ip ? 11.5 : undefined;
      const q = d.quiz ? standing(d.quiz, s, track, theory) : null, link = { quiz_link: PORTAL + "#lms" };
      if (q) {
        for (const [day, m] of q.starts) if (fine) add("new_module", day, day, { modules: `Module ${numbers(m)}`, ...link }, lunch);
        // Not finished: on the day a quiz closes, right after its closing time.
        const closing = q.list.filter(x => !x.tries.length && x.due).map(x => ({ x, t: now(new Date(x.due!)) })).filter(x => x.t.day === n.day && x.t.hour < 19.5);
        if (closing.length) add("quiz_unfinished", n.day, n.day, { quizzes: quizNames(closing.map(x => x.x.quiz)), ...link }, Math.max(...closing.map(x => x.t.hour)));
        // Not passed: an hour after the first try, unless they passed or are retaking it by then. The handbooks allow one retake, so after two tries staff call.
        const again = new Map<string, { list: Row[]; at: number }>();
        for (const x of q.list) {
          if (x.passed || x.pinned || !x.tries.length) continue;
          if (x.tries.length >= TRIES) { const t = x.tries[TRIES - 1].submitted_at; if (t) add("quiz_failed", `q${x.quiz.id}|call`, soonest(t), { quizzes: quizNames([x.quiz]), ...link }, undefined, `${CALL}didn't pass the ${quizNames([x.quiz])} in ${TRIES} tries.`); continue; }
          if (x.busy || !x.tries[0].submitted_at) continue;
          const hour = new Date(Date.parse(x.tries[0].submitted_at) + 3600_000).toISOString(), on = soonest(hour), w = now(new Date(hour)), g = again.get(on) ?? { list: [], at: 24 };
          g.list.push(x.quiz); g.at = Math.min(g.at, w.day === on ? w.hour : OPEN); again.set(on, g);
        }
        for (const [on, g] of again) add("quiz_failed", on, on, { quizzes: quizNames(g.list), ...link }, g.at);
        // Fridays until the class ends: every quiz past its closing day that isn't passed and can still be retaken.
        const end = s.end_date || (s.schedule === "weekend" && c!.weekend_end) || c!.weekday_end || c!.weekend_end || addDays(start, 60);
        if (fine) for (const day of [n.day, tomorrow]) if (weekday(day) === 5 && day <= end) {
          const behind = q.list.filter(x => !x.passed && !x.pinned && x.tries.length < TRIES && x.due && now(new Date(x.due)).day < day).map(x => x.quiz);
          if (behind.length) add("quiz_weekly", day, day, { quizzes: quizNames(behind), ...link }, theory.includes(day) ? lunch : 18);
        }
        // In-Person theory is one week, so its "week before" is three days before.
        if (q.final && fine) { const e = q.final.day, v = { exam_date: nice(e), ...link }; add("final_prep", e, addDays(e, ip ? -3 : -7), v, lunch); for (const k of ip ? [-1] : [-3, -1]) add("final_reminder", `${e}|${k}`, addDays(e, k), v, lunch); }
      }
      if (last && fine) { add("last_theory_day", last, last, {}, lunch); if (clin && clin > addDays(last, 1)) add("skills_practice", last, addDays(last, 1), { clinical_date: nice(clin) }); }
    }
    // In-Person students rotate, so their site has no single address.
    const where = g ? { name: g.site, address: g.address } : site?.kind === "in_person" ? { name: "your assigned clinical site (reply if you're not sure where)", address: "" } : site && !/^waitlist/i.test(site.name ?? "") ? { name: String(site.name).replace(/^Group\s+/i, "").replace(/\s+-\s+[^-]+$/, ""), address: site.address } : null;
    if (clin && where?.name && (where.address || site?.kind === "in_person")) add("clinical_start", clin, addDays(clin, -1), { clinical_date: nice(clin), clinical_site: where.name, clinical_address: String(where.address).replace(/, United States$/, "") });

    // After clinicals: only students who were there. The first day has its own text, so that week's text is skipped if both fall on one day.
    if (clin && where?.name) {
      const list: { day: string; end?: number }[] = g?.days ?? (calendar.get(`clin|${s.clinical_cohort_id || s.cohort_id}|${track}`) ?? []).map(day => ({ day }));
      for (const x of list) {
        const last = !list.some(y => y.day > x.day && monday(y.day) === monday(x.day)), end = x.end ?? END[track], late = end > END.weekend, on = late ? addDays(x.day, 1) : x.day, hour = late ? OPEN : end;
        if (x.day === clin) { if (here.has(`${s.id}|clin|${x.day}`)) add("first_clinical_done", x.day, on, {}, hour); }
        else if (last && !absent.some(y => y.kind !== "theory" && y.day === x.day) && list.some(y => monday(y.day) === monday(x.day) && here.has(`${s.id}|clin|${y.day}`))) add("clinical_week", x.day, on, {}, hour);
      }
    }

    // In-Person class runs 7:30 AM to 8 PM: that text goes out soon after the student is marked absent.
    // Hybrid has two sessions (9 AM to 1 PM, 5 PM to 9 PM) and a student needs one: someone who missed the morning is only
    // texted at 6 PM, if they're still marked absent. An absence marked after 8 PM goes out the next morning.
    // Excused absences count toward the limit too, but aren't texted: staff already know about them.
    const since = absent.filter(x => !start || x.day >= start);
    for (const x of since) {
      if (x.excused) continue;
      const theory = x.kind === "theory", sameDay = x.day === n.day && n.hour < CLOSE, on = sameDay ? x.day : addDays(x.day, 1);
      const phase = theory ? "theory" : "clinical", used = new Set(since.filter(y => (y.kind === "theory") === theory && y.day <= x.day).map(y => y.day)).size, allowed = ALLOWED[s.program];
      const note = ip ? `This is the only ${phase} absence allowed. Your make-up is free.`
        : `This is absence ${used} of ${allowed} allowed for ${theory ? "theory" : "clinicals"}. ` + (used < allowed ? "Your first make-up is free." : `This make-up costs ${money(rate)} per missed hour.`);
      add(`missed_${phase}_${s.program}`, x.day, on, { class_day: on === x.day ? "today" : "yesterday", absence_note: note }, theory && !ip && sameDay ? HYBRID_ABSENT : undefined,
        used > allowed ? `${CALL}${used} ${phase} absences, and ${allowed} ${allowed === 1 ? "is" : "are"} allowed.` : undefined);
    }
  }
  const seen = new Set<string>();
  return out.filter(i => { const k = keyOf(i); if (seen.has(k)) return false; seen.add(k); return true; });
}
// One light text a day per student: the most useful one, and none when that day already has its two texts that matter.
export function trim(items: Item[]) {
  const best = new Map<string, Item>(), full = new Map<string, number>(), k = (i: Item) => i.student_id + "|" + i.send_on;
  for (const i of items) if (RULES[i.rule].light && !i.hold) { const b = best.get(k(i)); if (!b || RULES[i.rule].rank < RULES[b.rule].rank) best.set(k(i), i); }
  for (const i of items) if (!RULES[i.rule].light && !i.hold) full.set(k(i), (full.get(k(i)) ?? 0) + 1);
  return items.filter(i => !RULES[i.rule].light || i.hold || (best.get(k(i)) === i && (full.get(k(i)) ?? 0) < MAX_A_DAY));
}
export const keyOf = (i: { student_id: string; rule: string; event: string }) => `${i.student_id}#${i.rule}#${i.event}`;
export const SAMPLE: Record<string, string> = { first_name: "Maria", portal_link: PORTAL, payment: "first installment", amount: "$299.00", balance: "$598.00", due_date: "January 18", start_date: "January 11", class_day: "today", absence_note: "This is absence 1 of 2 allowed. Your first make-up is free.",
  missing_items: "Live Scan, TB test", docs_due: "due January 17", event: "Clinical orientation", event_when: "tomorrow, January 30, at 10 AM", event_place: "Place: CAL ACE Nursing Academy, 100 Main St, San Jose.", exam_details: "written test February 10 at 9 AM, skills test February 13 at 10 AM", exam_part: "skills test", bls_when: "January 8 at 10 AM", bls_place: "Place: 1535 Landess Avenue, Unit 103, Milpitas. Please go inside the supermarket.", cert_expires: "March 1, 2029", modules: "Module 4", quizzes: "Module 4 quiz", quiz_link: PORTAL + "#lms", exam_date: "January 29", clinical_date: "February 1", clinical_site: "Canyon Springs Post Acute", clinical_address: "180 N Jackson Ave, San Jose, CA 95116" };
