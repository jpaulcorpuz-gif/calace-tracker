// Text Automations: the clinical site, the BLS class, jobs after the state exam and the CNA certificate.
// deno-lint-ignore-file no-explicit-any
import { addDays } from "./account.ts";
type Row = Record<string, any>;
type Add = (rule: string, event: string, send_on: string, v: Record<string, string>, at?: number) => void;
type Help = { day: string; add: Add; nice: (d: string) => string; at: (t: string) => { day: string; hour: number } };
export const CAREER_FIELDS = ["site_id", "cert_expires"];
export type Bls = { signups: Row[]; classes: Row[] };
const LATE = 19, OPEN = 8, OFFICE = "Place: 1535 Landess Avenue, Unit 103, Milpitas. Please go inside the supermarket.";   // as on the BLS sign-up page
const long = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" });
const clock = (h: string, m: string | undefined, half: string) => `${Number(h)}${!m || m === "00" ? "" : ":" + m} ${half.toUpperCase()}M`;
const later = (t: string, wait: number, h: Help): [string, number] => { const w = h.at(new Date(Date.parse(t) + wait * 3600_000).toISOString()); return w.hour < LATE ? [w.day, w.hour] : [addDays(w.day, 1), OPEN]; };

// The class date staff see on the BLS page (parseClassDate in assets/app.js): "January 8th, starts at 10am, Office". Without a year it is the first one after signing up.
export function blsDate(text: unknown, signed: string): string {
  const m = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b(?:,?\s*(\d{4}))?/i.exec(String(text ?? "")); if (!m) return "";
  const mo = "janfebmaraprmayjunjulaugsepoctnovdec".indexOf(m[1].toLowerCase()) / 3 + 1, on = (y: number) => `${y}-${String(mo).padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  if (m[3]) return on(Number(m[3]));
  const y = Number(signed.slice(0, 4)); if (!y) return "";
  return on(y) < addDays(signed, -14) ? on(y + 1) : on(y);
}
const signedDay = (r: Row) => { const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(String(r.data?.Timestamp ?? "")); return m ? `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : /^\d{4}-\d\d-\d\d/.test(String(r.data?.Timestamp)) ? String(r.data.Timestamp).slice(0, 10) : String(r.imported_at ?? "").slice(0, 10); };
const digits = (p: unknown) => String(p ?? "").replace(/\D/g, "").slice(-10);
// Sign-ups for a class today to three days from now, ready to match to students.
export function blsSoon(b: Bls | undefined, day: string) {
  return (b?.signups ?? []).map(r => ({ r, on: blsDate(r.data?.["BLS Dates"], signedDay(r)) })).filter(x => x.on && x.on >= day && x.on <= addDays(day, 3)).map(({ r, on }) => {
    const text = String(r.data["BLS Dates"]), t = /(\d{1,2})(?::(\d\d))?\s*([ap])\.?m/i.exec(text), day0 = (b!.classes ?? []).filter(c => String(c.day) === on), cl = day0.length === 1 ? day0[0] : null, h = /^(\d\d):(\d\d)/.exec(String(cl?.start_time ?? ""));
    const time = t ? clock(t[1], t[2], t[3]) : h ? clock(String(Number(h[1]) % 12 || 12), h[2], Number(h[1]) < 12 ? "a" : "p") : "", place = String(cl?.location ?? "");
    return { on, time, place: !place || /office|1535 landess/i.test(place) ? OFFICE : `Place: ${place}.`, email: String(r.email ?? "").toLowerCase().trim(), phone: digits(r.phone), name: String(r.full_name ?? r.data["Full Name"] ?? "").toLowerCase() };
  });
}
export function careerTexts(s: Row, x: { entered: Map<string, string>; bls: ReturnType<typeof blsSoon>; site: Row | null; clin?: string }, h: Help) {
  const mail = String(s.email ?? "").toLowerCase().trim(), phone = digits(s.phone), first = String(s.first_name ?? "").toLowerCase().trim().split(/\s+/)[0];
  // The same email, or the same phone and first name (families share phones).
  const b = x.bls.find(r => (mail && r.email === mail) || (phone.length === 10 && r.phone === phone && first && r.name.includes(first)));
  if (b) h.add("bls_tomorrow", b.on, addDays(b.on, -1), { bls_when: h.nice(b.on) + (b.time ? ` at ${b.time}` : ""), bls_place: b.place }, 11);

  // An hour after staff choose or change the site, so a wrong pick can be undone. In-Person students rotate between sites.
  const set = x.entered.get(s.id + "|site_id");
  if (set && s.program === "hybrid" && x.clin && x.site?.address && !/waitlist/i.test(`${x.site.kind} ${x.site.name}`)) {
    const [d, a] = later(set, 1, h);
    if (x.clin > addDays(d, 1)) h.add("clin_site_set", String(s.site_id), d, { clinical_site: x.site.name, clinical_address: String(x.site.address).replace(/, United States$/, "").replace(/([^.])$/, "$1."), clinical_date: h.nice(x.clin) }, a);
  }
  if (s.exam_passed_on) for (const [rule, n] of [["job_openings", 2], ["job_interview", 5], ["job_checkin", 19]] as const) h.add(rule, s.exam_passed_on, addDays(s.exam_passed_on, n), {}, 11);
  // A month after the class ended, for students who finished (final exam and skills ticked).
  if (s.end_date && s.final_exam && s.skills_checklist) h.add("alumni_checkin", s.end_date, addDays(s.end_date, 30), {}, 11);

  const c = s.cert_expires as string | null, typed = x.entered.get(s.id + "|cert_expires"), v = c ? { cert_expires: long(c) } : null;
  if (!c || !v) return;
  if (typed && c > addDays(h.day, 400)) { const [d, a] = later(typed, 0.5, h); h.add("cert_added", c, d, v, a); }   // a new or renewed certificate; an old one typed in now isn't news
  // Staff type the new end date after a renewal, which stops these. CDPH takes renewals up to six months early.
  h.add("cert_year1", c, addDays(c, -365), v, 11); h.add("cert_renew", c, addDays(c, -120), v, 11); h.add("cert_final", c, addDays(c, -30), v, 11);
}
