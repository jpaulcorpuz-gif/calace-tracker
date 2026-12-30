// Text Automations: orientation, clinical orientation and graduation (from the Schedule page) and the state exam (from the student's profile).
// deno-lint-ignore-file no-explicit-any
import { addDays } from "./account.ts";
type Row = Record<string, any>;
type Add = (rule: string, event: string, send_on: string, v: Record<string, string>, at?: number) => void;
type Help = { day: string; add: Add; nice: (d: string) => string; at: (t: string) => { day: string; hour: number } };
export const EXAM_FIELDS = ["exam_sent", "exam_written_on", "exam_written_at", "exam_written_result", "exam_skills_on", "exam_skills_at", "exam_skills_result"];
const OPEN = 8, LATE = 19, SETTLE = 0.5;   // a result waits half an hour, so a wrong click can be undone

const hours = (t: unknown) => { const m = /^(\d\d):(\d\d)/.exec(String(t ?? "")); return m ? Number(m[1]) + Number(m[2]) / 60 : null; };
export const clock = (t: unknown) => { const m = /^(\d\d):(\d\d)/.exec(String(t ?? "")); if (!m) return ""; const h = Number(m[1]); return `${h % 12 || 12}${m[2] === "00" ? "" : ":" + m[2]} ${h < 12 ? "AM" : "PM"}`; };
// Which texts an entry on the Schedule page belongs to. The page (assets/textauto.js) uses the same words to warn about unfinished entries.
export const eventType = (e: Row) => !["orientation", "event"].includes(e.kind) ? null : /graduat/i.test(e.title) ? "grad" : /clinical orientation|pinning/i.test(e.title) ? "clin" : e.kind === "orientation" ? "orient" : null;
const nameOf = (e: Row) => { const t = String(e.title).replace(/^.*\bcohort\s*:\s*/i, "").trim(); return t.charAt(0).toUpperCase() + t.slice(1); };

export function eventTexts(events: Row[], s: Row, sites: Map<any, any>, finishing: boolean, h: Help) {
  const clinical = s.clinical_later ? null : s.clinical_cohort_id ?? s.cohort_id;
  for (const e of events) {
    const type = eventType(e), start = hours(e.start_time);
    if (!type || !e.cohort_id || (e.program && e.program !== s.program)) continue;   // no class yet
    if (e.cohort_id !== (type === "orient" ? s.cohort_id : clinical)) continue;
    if (type !== "orient" && !finishing) continue;   // over the absence limit: staff talk to them
    if (start == null) {   // on the Schedule without a time: tell them it is coming, and nothing that could still change
      const w = h.at(e.updated_at ?? e.created_at), on = w.hour < LATE ? w.day : addDays(w.day, 1), name = nameOf(e);
      if (e.day > addDays(on, 1)) h.add("event_tba", `${e.id}|tba`, on, { event: /^[A-Z][a-z]/.test(name) ? name.charAt(0).toLowerCase() + name.slice(1) : name }, w.hour < LATE ? w.hour + 1 : OPEN);
      continue;
    }
    const site = sites.get(e.site_id), t = clock(e.start_time), key = `${e.id}|${e.day}`;
    const v = (when: string) => ({ event: nameOf(e), event_when: when, event_place: site ? `Place: ${[site.name, site.address].filter(Boolean).join(", ")}.` : "Please check your email for the place or link." });
    const rule = { orient: "orientation_day", clin: "clin_event", grad: "grad_reminder" }[type];
    // Orientation: that morning. The others: the day before and that morning. Before 9 AM there is no time for a morning text.
    if (type !== "orient" || start < 9) h.add(rule, key + "|-1", addDays(e.day, -1), v(`tomorrow, ${h.nice(e.day)}, at ${t}`), type === "orient" ? 17 : 10);
    if (start >= 9) h.add(rule, key + "|0", e.day, v(`today at ${t}`), OPEN);
    const over = hours(e.end_time) ?? start + 2, late = over >= LATE;
    h.add({ orient: "orientation_after", clin: "clin_event_after", grad: "grad_done" }[type], key, late ? addDays(e.day, 1) : e.day, v(""), late ? OPEN : over);
    if (type === "grad") {   // a week before, or as soon as the date is set when that is later, but not in the last two days
      const w = h.at(e.updated_at ?? e.created_at), set = w.hour < LATE ? w.day : addDays(w.day, 1), week = addDays(e.day, -7), on = set > week ? set : week;
      if (on <= addDays(e.day, -2)) h.add("grad_soon", key, on, v(`${h.nice(e.day)} at ${t}`), 10);
    }
  }
}

// entered: when staff last changed each exam field (activity_log, the last days only), so an old result typed in later sends nothing.
export function examTexts(s: Row, entered: Map<string, string>, h: Help) {
  const when = (...f: string[]) => f.map(k => entered.get(s.id + "|" + k)).filter(Boolean).sort().pop() as string | undefined;
  const send = (t: string, wait = 0): [string, number | undefined] => { const w = h.at(new Date(Date.parse(t) + wait * 3600_000).toISOString()); return w.hour < LATE ? [w.day, w.hour] : [addDays(w.day, 1), OPEN]; };
  const parts = [["written", "written test"], ["skills", "skills test"]].map(([k, name]) => ({ k, name, on: s[`exam_${k}_on`] as string | null, at: s[`exam_${k}_at`], result: s[`exam_${k}_result`] as string | null }));
  const recent = (d: string | null) => !d || d >= addDays(h.day, -45);
  const say = (l: typeof parts) => l.map(p => `${p.name} ${h.nice(p.on!)}${p.at ? " at " + clock(p.at) : ""}`).join(", ");

  if (s.exam_sent) {
    const t = when("exam_sent");
    if (t && s.exam_sent >= addDays(h.day, -14)) { const [d, a] = send(t); h.add("form_sent", s.exam_sent, d, {}, a); }
    if (parts.every(p => !p.on && !p.result)) for (const k of [5, 12]) h.add("exam_unbooked", `${s.exam_sent}|${k}`, addDays(s.exam_sent, k), {}, 10);
  }
  const next = parts.filter(p => p.on && !p.result && p.on > h.day).sort((a, b) => a.on! < b.on! ? -1 : 1), booked = when("exam_written_on", "exam_skills_on");
  if (next.length && booked) { const [d, a] = send(booked); if (next[0].on! > d) h.add("exam_booked", next.map(p => p.k + p.on).join("|"), d, { exam_details: say(next) }, a); }
  // Each exam day: get ready 7 and 3 days before (not again when another part was less than a week earlier), and the day before.
  const days = [...new Set(parts.filter(p => p.on && !p.result).map(p => p.on!))].sort();
  days.forEach((day, i) => {
    const l = parts.filter(p => p.on === day && !p.result);
    if (!i || days[i - 1] < addDays(day, -7)) for (const k of [7, 3]) h.add("exam_prep", `${day}|${k}`, addDays(day, -k), { exam_details: say(l) }, 11);
    h.add("exam_tomorrow", day, addDays(day, -1), { exam_details: say(l) }, 12);
  });
  const t = when("exam_written_result", "exam_skills_result");
  if (!t) return;
  const [d, a] = send(t, SETTLE), failed = parts.filter(p => p.result === "fail" && recent(p.on) && when(`exam_${p.k}_result`));
  if (parts.every(p => p.result === "pass") && parts.some(p => when(`exam_${p.k}_result`) && recent(p.on))) h.add("exam_passed", "passed", d, {}, a);
  if (failed.length) h.add("exam_failed", failed.map(p => p.k + (p.on ?? "")).join("|"), d, { exam_part: failed.map(p => p.name).join(" and the ") }, a);
}
