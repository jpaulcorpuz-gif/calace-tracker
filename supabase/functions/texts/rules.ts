// Text Automations: who gets which text, and when. No database or network here, so it can be tested on its own.
// deno-lint-ignore-file no-explicit-any
import { addDays, computeAccount } from "./account.ts";

type Row = Record<string, any>;
export const PORTAL = "https://portal.calacenursingacademy.com/student/";
export const OPEN = 8, CLOSE = 20;     // texts only go out from 8 AM until 8 PM, California time
export const MAX_A_DAY = 2;            // automatic texts per student per day
export const HYBRID_ABSENT = 18;       // 6 PM: an hour into the second Hybrid session
export const STOP = " Reply STOP to opt out.";

// at: earliest hour. until: too late after this hour (a "good morning" text is no use at noon).
export const RULES: Record<string, { rank: number; at: number; until: number; fields: string[] }> = {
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
  docs_missing: { rank: 8, at: 11, until: CLOSE, fields: ["missing_items", "docs_due"] },
};
// Absences allowed in theory, and the same number again in clinicals (Student Handbooks, section V.A). More than this means
// dismissal, so those students never get an automatic text: staff call them.
export const ALLOWED: Record<string, number> = { hybrid: 2, in_person: 1 };
export const CALL = "Call the student: ";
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
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(d).map(x => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}

export type Data = { students: Row[]; cohorts: Row[]; sites: Row[]; payments: any[]; adjustments: any[]; days: Row[]; absences: { student_id: string; kind: string; day: string; excused?: boolean }[];
  inReview: { student_id: string; kind: string }[]; plans: any; billing: any; groupStart?: Map<string, { day: string; site: string; address: string }> };
export type Item = { student_id: string; rule: string; event: string; send_on: string; at?: number; hold?: string; values: Record<string, string> };   // at: a later hour than the rule's own. hold: why it isn't sent

const by = (list: any[], k: string) => { const m = new Map<any, any[]>(); for (const x of list) { if (!m.has(x[k])) m.set(x[k], []); m.get(x[k])!.push(x); } return m; };

// Every text dated today or tomorrow. Called again right before sending: a text that is no longer in this list isn't sent.
export function plan(d: Data, n: { day: string; hour: number }): Item[] {
  const out: Item[] = [], tomorrow = addDays(n.day, 1), soon = (x: string) => x === n.day || x === tomorrow;
  const pays = by(d.payments, "student_id"), adjs = by(d.adjustments, "student_id"), abs = by(d.absences, "student_id"), co = new Map(d.cohorts.map(c => [c.id, c])), st = new Map(d.sites.map(x => [x.id, x]));
  const review = new Set(d.inReview.map(f => f.student_id + "|" + (f.kind === "283b_signed" ? "form_283b" : f.kind === "covid_card" ? "covid_vaccine" : f.kind)));
  const rate = Number((d.billing.fees ?? []).find((f: Row) => /make-?up/i.test(f.name ?? ""))?.amount ?? 11.24);   // the make-up rate in Billing's settings
  const firstClin = new Map<string, string>();
  for (const x of d.days) if (x.kind === "clin") { const k = x.cohort_id + "|" + x.track; if (!firstClin.has(k) || x.day < firstClin.get(k)!) firstClin.set(k, x.day); }
  for (const s of d.students) {
    if (s.withdrawn || s.dropped || !e164(s.phone) || !["hybrid", "in_person"].includes(s.program)) continue;
    const mine = pays.get(s.id) ?? [];
    if (!mine.some(p => (p.status ?? "confirmed") === "confirmed" && Number(p.amount) > 0)) continue;   // enrolled students only: someone who paid
    const c = co.get(s.cohort_id) ?? null, start = c?.start_date as string | undefined, ip = s.program === "in_person", site = st.get(s.site_id) ?? null;
    const track = ip ? "in_person" : s.schedule === "weekend" ? "weekend" : "weekday";
    const base = { first_name: String(s.first_name ?? "").trim() || "there", portal_link: PORTAL };
    const add = (rule: string, event: string, send_on: string, v: Record<string, string>, at?: number, hold?: string) => { if (soon(send_on)) out.push({ student_id: s.id, rule, event, send_on, at, hold, values: { ...base, ...v } }); };

    const a = computeAccount(s, c, mine, adjs.get(s.id) ?? [], d.plans, d.billing);
    if (a.balance > 0) for (const r of a.sch) {
      if (r.open <= 0 || !r.due || r.status === "pending") continue;
      const v = { payment: r.label.toLowerCase(), amount: money(Math.min(r.open, a.balance)), due_date: nice(r.due) };
      add("pay_due", r.k + "|" + r.due, addDays(r.due, -3), v); add("pay_missed", r.k + "|" + r.due, addDays(r.due, 1), v);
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
    // First clinical day: the student's own clinical group when they have one, else their class calendar (or the later class they do clinicals with).
    const g = d.groupStart?.get(s.id), clin = g?.day ?? (s.clinical_later ? undefined : firstClin.get((s.clinical_cohort_id || s.cohort_id) + "|" + track));
    // In-Person students rotate, so their site has no single address.
    const where = g ? { name: g.site, address: g.address } : site?.kind === "in_person" ? { name: "your assigned clinical site (reply if you're not sure where)", address: "" } : site && !/^waitlist/i.test(site.name ?? "") ? { name: String(site.name).replace(/^Group\s+/i, "").replace(/\s+-\s+[^-]+$/, ""), address: site.address } : null;
    if (clin && where?.name && (where.address || site?.kind === "in_person")) add("clinical_start", clin, addDays(clin, -1), { clinical_date: nice(clin), clinical_site: where.name, clinical_address: String(where.address).replace(/, United States$/, "") });

    // In-Person class runs 7:30 AM to 8 PM: that text goes out soon after the student is marked absent.
    // Hybrid has two sessions (9 AM to 1 PM, 5 PM to 9 PM) and a student needs one: someone who missed the morning is only
    // texted at 6 PM, if they're still marked absent. An absence marked after 8 PM goes out the next morning.
    // Excused absences count toward the limit too, but aren't texted: staff already know about them.
    const since = (abs.get(s.id) ?? []).filter(x => !start || x.day >= start);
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
export const keyOf = (i: { student_id: string; rule: string; event: string }) => `${i.student_id}#${i.rule}#${i.event}`;
export const SAMPLE: Record<string, string> = { first_name: "Maria", portal_link: PORTAL, payment: "first installment", amount: "$299.00", due_date: "January 18", start_date: "January 11", class_day: "today", absence_note: "This is absence 1 of 2 allowed. Your first make-up is free.",
  missing_items: "Live Scan, TB test", docs_due: "due January 17", clinical_date: "February 1", clinical_site: "Canyon Springs Post Acute", clinical_address: "180 N Jackson Ave, San Jose, CA 95116" };
