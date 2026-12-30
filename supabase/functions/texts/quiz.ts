// Text Automations: which quizzes a student has, when each is due and where it stands. No database or network here.
// The same rules as the Student Portal (student/index.ts) and the quiz emails (lms/index.ts): passing score, official score,
// deadline and classroom. If one of those changes, change it here too.
// deno-lint-ignore-file no-explicit-any
import { addDays } from "./account.ts";
type Row = Record<string, any>;
export type QuizData = { on: boolean; v2: Row; cfg: { deadline_time: string; deadline_days: number }; quizzes: Row[]; attempts: Row[]; deadlines: Row[]; schedules: Row[]; rooms: Row[]; members: Row[]; assign: Row[]; programs: Row[];
  resources: Row[]; topics: Row[]; templates: Row[]; lessons: Row[] };
export const PASS = 79, TRIES = 2;     // Student Handbooks: 79% passes, one retake

// The state-approved In-Person order (handbook, "Approved Daily Training Sequence"): module -> theory days.
const IN_PERSON: Record<number, number[]> = { 1: [1], 2: [1], 3: [1], 4: [1], 5: [1], 6: [1], 7: [2], 8: [2, 3], 9: [3], 10: [3, 4], 11: [4], 12: [4], 13: [4], 14: [4], 15: [5], 16: [5], 17: [5] };

const eff = (a: Row) => Number(a.adjusted_score ?? a.score ?? 0);
export function officialOf(atts: Row[]) {
  const sub = atts.filter(a => a.status === "submitted").sort((a, b) => a.attempt_no - b.attempt_no);
  if (!sub.length) return null;
  const pin = sub.find(a => a.pinned); if (pin) return pin;   // a score staff edited is final
  const best = sub.slice(0, 2).reduce((m, a) => eff(a) > eff(m) ? a : m);
  return eff(best) >= PASS ? best : (sub.slice(2).find(a => eff(a) >= PASS) ?? best);
}
export function ptISO(day: string, hm: string) {
  const [y, m, d] = day.split("-").map(Number), [H, M] = hm.split(":").map(Number), want = Date.UTC(y, m - 1, d, H, M);
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  let t = want; for (let i = 0; i < 2; i++) { const p = Object.fromEntries(fmt.formatToParts(new Date(t)).map(x => [x.type, x.value])); t += want - Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute); }
  return new Date(t).toISOString();
}
// "Module 3", "Module 2, 5 and 9", "Module 1 to 6"
export function numbers(list: number[]) {
  const l = [...new Set(list)].sort((a, b) => a - b), out: string[] = [];
  for (let i = 0; i < l.length;) { let j = i; while (l[j + 1] === l[j] + 1) j++; if (j - i >= 2) out.push(`${l[i]} to ${l[j]}`); else for (let k = i; k <= j; k++) out.push(String(l[k])); i = j + 1; }
  return out.length > 1 ? out.slice(0, -1).join(", ") + " and " + out[out.length - 1] : out[0] ?? "";
}
export function quizNames(list: Row[]) {
  const m = list.filter(q => !q.is_final).map(q => Number(q.module)), f = list.some(q => q.is_final);
  return [m.length ? `Module ${numbers(m)} ${new Set(m).size > 1 ? "quizzes" : "quiz"}` : "", f ? "Final Exam" : ""].filter(Boolean).join(" and the ");
}

export type Standing = { quiz: Row; due: string | null; passed: boolean; tries: Row[]; busy: boolean; pinned: boolean };
// theory: this class's theory days, in order.
export function standing(d: QuizData, s: Row, track: string, theory: string[]) {
  const none = { list: [] as Standing[], final: null as Row | null, starts: new Map<string, number[]>() };
  if (!d.on) return none;
  // The classroom: clinical group, then added by hand, then start date + schedule + site + program.
  const released = d.v2.students === true || (d.v2.preview ?? []).some((e: unknown) => String(e).toLowerCase().trim() === String(s.email || "").toLowerCase().trim());
  const rooms = d.rooms, pick = (id: unknown) => rooms.find(r => r.id === id);
  const room = !released ? null : d.assign.filter(x => x.student_id === s.id).sort((x, y) => String(y.effective).localeCompare(String(x.effective))).map(x => pick(x.classroom_id)).find(Boolean)
    ?? d.members.filter(x => x.student_id === s.id).map(x => pick(x.classroom_id)).find(Boolean)
    ?? rooms.find(r => r.cohort_id === s.cohort_id && r.track === track && (!r.site_id || r.site_id === s.site_id) && (() => { const p = d.programs.find(x => x.id === r.program_id); return !p || p.program === "other" || p.program === s.program; })()) ?? null;
  const open = d.quizzes.filter(q => q.status === "published"), once = (l: Row[]) => l.filter((q, i, all) => all.findIndex(o => o.is_final === q.is_final && (q.is_final || o.module === q.module)) === i);
  const inRoom = room ? once(open.filter(q => q.classroom_id === room.id)) : [], shared = open.filter(q => !q.classroom_id && !q.lms_program_id);
  const mine = inRoom.length ? inRoom : shared.filter(q => (q.program === s.program || q.program === "all") && !(q.program === "all" && shared.some(o => o.program === s.program && o.is_final === q.is_final && o.module === q.module)));

  // Which days each module is taught: the published Program Schedule, else the state-approved order.
  const days = new Map<number, string[]>(), put = (m: unknown, day?: string) => { const k = Number(m); if (!k || !day) return; if (!days.has(k)) days.set(k, []); if (!days.get(k)!.includes(day)) days.get(k)!.push(day); };
  const own = ((d.schedules.find(p => p.cohort_id === s.cohort_id && p.track === track)?.published ?? []) as Row[]).filter(i => i.kind === "theory");
  if (own.length) own.forEach(i => put(i.module, String(i.day)));
  else if (track === "in_person") Object.entries(IN_PERSON).forEach(([m, l]) => l.forEach(n => put(m, theory[n - 1])));
  else { const t = d.templates.find(x => x.program === s.program && new RegExp(track, "i").test(x.name)); d.lessons.filter(x => t && x.template_id === t.id).forEach(x => put(x.module, theory[x.day_no - 1])); }
  days.forEach(l => l.sort());
  const lastDay = own.length ? own.map(i => String(i.day)).sort().pop() : theory[theory.length - 1];
  const dueOf = (q: Row) => {
    const ov = d.deadlines.find(o => o.quiz_id === q.id && o.student_id === s.id) ?? d.deadlines.find(o => o.quiz_id === q.id && !o.student_id && o.cohort_id === s.cohort_id && (!o.track || o.track === track));
    if (ov) return String(ov.due_at);
    const last = q.is_final ? lastDay : days.get(Number(q.module))?.at(-1);
    return last ? ptISO(addDays(last, d.cfg.deadline_days), d.cfg.deadline_time) : null;
  };
  const list = mine.map(q => {
    const src = [Number(q.id), ...(q.copied_from ? [Number(q.copied_from)] : [])], a = d.attempts.filter(x => x.student_id === s.id && src.includes(Number(x.quiz_id)) && x.status !== "voided");
    const off = officialOf(a), tries = a.filter(x => x.status === "submitted").sort((x, y) => x.attempt_no - y.attempt_no);
    return { quiz: q, due: dueOf(q), passed: !!off && eff(off) >= PASS, tries, busy: a.some(x => x.status === "in_progress" && tries.length && x.attempt_no > tries[tries.length - 1].attempt_no), pinned: !!off?.pinned };
  });
  // A new module: the first day it is taught, once its slides or quiz are really in the classroom.
  const starts = new Map<string, number[]>(), topic = new Map(d.topics.map(t => [t.id, Number(t.module)]));
  const ready = new Set([...inRoom.map(q => Number(q.module)), ...d.resources.filter(r => room && r.classroom_id === room.id && r.kind !== "quiz" && r.status === "published").map(r => topic.get(r.topic_id))]);
  for (const [m, l] of days) if (ready.has(m)) starts.set(l[0], [...(starts.get(l[0]) ?? []), m]);
  // The final: the date staff set for it to open, or the last theory day once it is published. A draft without a date has no date to announce.
  const f = room ? d.quizzes.filter(q => q.is_final && q.classroom_id === room.id).sort((a, b) => Number(b.status === "published") - Number(a.status === "published"))[0] : shared.find(q => q.is_final && q.program === s.program);
  const when = f?.status === "published" ? lastDay : f?.publish_at ? new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(f.publish_at)) : null;
  return { list, starts, final: f && when && !list.some(x => x.quiz.is_final && x.passed) ? { day: when } as Row : null };
}
