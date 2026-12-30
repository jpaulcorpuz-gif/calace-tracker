// CAL ACE: public CNA Registration page (register.html). No sign-in needed.
//
//   GET  options?program=hybrid|in_person   open start dates, their facilities (Weekday/Weekend) and live seats
//   POST submit                              saves the student in the tracker (shows on Leads until they pay)
//   POST promo { code, program, cohort_id? } checks a promo code (Billing & Payments → Promotions) and what it gives
//
// Seats are held only by PAID students (any payment recorded), the same rule as the Business Overview.
// Start dates, facilities and seat counts come from Class Configuration in the tracker.

import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ALLOWED_ORIGINS = ["https://jpaulcorpuz-gif.github.io", "https://portal.calacenursingacademy.com", "https://register.calacenursingacademy.com", "http://localhost:5173"];
const TZ = "America/Los_Angeles";
const MAX_PER_HOUR = 8;          // sign-up attempts per connection per hour
const MIN_AGE = 16, ADULT = 18;

// Registration fee, paid by card on Stripe. Every student pays the normal $200 (standard plan) unless they enter a
// promo code whose "upfront" benefit sets a plan, e.g. MARYCHRISTMAS → promo_50 ($50 registration).
// (Same links as the current Apps Script form.)
const PAY = {
  promo: { plan: "promo_50", amount: 50, link: "https://pay.calacenursingacademy.com/b/fZu8wQ3k54KwfCjdGdfw40F" },
  standard: { plan: "standard", amount: 200, link: "https://pay.calacenursingacademy.com/b/aEU01e2HfbUT8WkaEM" },
  in_person: { plan: "in_person", amount: 50, link: "https://pay.calacenursingacademy.com/b/fZu8wQ3k54KwfCjdGdfw40F" },
};
const cardFee = (a: number) => Math.round(((a + 0.30) / (1 - 0.029) - a) * 100) / 100;

const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }
function cors(req: Request): Record<string, string> {
  const o = req.headers.get("origin") ?? "";
  return { "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(o) ? o : ALLOWED_ORIGINS[0], "Access-Control-Allow-Headers": "content-type, apikey, authorization, x-client-info",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Vary": "Origin" };
}
const json = (req: Request, body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const clean = (v: unknown, max = 200) => String(v ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const validEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);
const ageOn = (dob: string, on: string) => { const [y, m, d] = dob.split("-").map(Number), [Y, M, D] = on.split("-").map(Number); return Y - y - (M < m || (M === m && D < d) ? 1 : 0); };

type Group = { site_id: number; site: string; short: string; city: string; address: string; schedule: string; cap: number; taken: number; waiting: number; full: boolean; waitlist_open: boolean; idylwood: boolean };
type Span = { start: string; end: string | null };
type Cohort = { id: number; start: string; weekday_end: string | null; weekend_end: string | null; waitlist_seats: number | null; groups: Group[]; days?: Record<string, [string, string][]>;
  theory_end?: string; clin?: Record<string, Span> };
// Split clinicals switched off 2026-12-13: not CDPH-approved. Clinicals are always with the theory class.
// (Was "2027-01-01". A far-future date turns every "later class" path off.)
const FLEX_FROM = "9999-12-31";
const addDays = (iso: string, n: number) => { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const addYear = (iso: string) => String(Number(iso.slice(0, 4)) + 1) + iso.slice(4);

async function loadOptions(program: string): Promise<Cohort[]> {
  const t = today();
  const [{ data: cohorts }, { data: links }, { data: sites }, { data: cap }] = await Promise.all([
    db.from("cohorts").select("id, program, start_date, weekday_end, weekend_end, seats, waitlist_seats, closes_on, open, archived").eq("program", program).eq("open", true).eq("archived", false).gte("start_date", t).order("start_date"),
    db.from("cohort_sites").select("cohort_id, site_id, availability, seats"),
    db.from("sites").select("id, name, short_name, city, address, kind, active, sort_order").order("sort_order"),
    db.from("settings").select("value").eq("key", "seat_cap").maybeSingle(),
  ]);
  const list = (cohorts ?? []).filter(c => !c.closes_on || c.closes_on >= t);
  if (!list.length) return [];
  const ids = list.map(c => c.id);
  const { data: studs } = await db.from("students").select("id, program, cohort_id, clinical_cohort_id, clinical_later, site_id, schedule, waitlist, seat_hold_until, seat_hold_for").or(`cohort_id.in.(${ids.join(",")}),clinical_cohort_id.in.(${ids.join(",")})`).eq("withdrawn", false).eq("dropped", false);
  const sIds = (studs ?? []).map(s => s.id);
  const paid = new Set<string>();
  for (let i = 0; i < sIds.length; i += 300) {
    const { data: pays } = await db.from("payments").select("student_id, amount").in("student_id", sIds.slice(i, i + 300));
    const sum = new Map<string, number>(); (pays ?? []).forEach(p => sum.set(p.student_id, (sum.get(p.student_id) ?? 0) + Number(p.amount)));
    sum.forEach((v, k) => { if (v > 0) paid.add(k); });
  }
  const defCap = Number(typeof cap?.value === "object" ? (cap?.value as Record<string, number>)?.value : cap?.value) || 13;
  const siteById = new Map((sites ?? []).map(s => [s.id, s]));
  // A seat staff are holding for a student counts as taken (same rule as private.seat_held in the database).
  const held = (x: Record<string, any>) => !x.waitlist && !!x.seat_hold_until && x.seat_hold_until >= t && x.seat_hold_for === `${x.clinical_cohort_id ?? x.cohort_id}|${x.site_id}|${x.program === "in_person" ? "weekday" : x.schedule ?? "weekday"}`;
  return list.map(c => {
    const groups: Group[] = [];
    const add = (siteId: number, schedule: string, seats: number | null) => {
      const s = siteById.get(siteId); if (!s || (s.active === false && s.kind !== "in_person")) return;   // the In-Person campus is kept "off" so it stays out of clinical lists
      // In-Person theory is on campus too, so a student whose clinicals are with another class still fills a seat in the theory class.
      const here = (studs ?? []).filter(x => !x.clinical_later && ((x.clinical_cohort_id ?? x.cohort_id) === c.id || (program === "in_person" && x.program === "in_person" && x.cohort_id === c.id)) && x.site_id === siteId && (program === "in_person" || x.schedule === schedule) && (paid.has(x.id) || held(x)));
      // Paid students already on the waitlist come before new payers (first come, first served), so they count as taken too.
      const waiting = here.filter(x => x.waitlist).length, taken = here.filter(x => !x.waitlist).length + waiting, capN = seats || defCap;
      const wlOpen = c.waitlist_seats == null ? true : waiting < c.waitlist_seats;
      groups.push({ site_id: siteId, site: s.name, short: s.short_name || s.name, city: s.city || "", address: s.address || "", schedule, cap: capN, taken, waiting, full: taken >= capN, waitlist_open: wlOpen, idylwood: /idylwood/i.test(s.name) });
    };
    if (program === "in_person") (sites ?? []).filter(s => s.kind === "in_person").forEach(s => add(s.id, "weekday", c.seats));
    else (links ?? []).filter(l => l.cohort_id === c.id && l.availability && l.availability !== "off").forEach(l => {
      const s = siteById.get(l.site_id); if (!s || s.kind !== "clinical") return;
      if (l.availability === "both" || l.availability === "weekday") add(l.site_id, "weekday", l.seats);
      if (l.availability === "both" || l.availability === "weekend") add(l.site_id, "weekend", l.seats);
    });
    return { id: c.id, start: c.start_date, weekday_end: c.weekday_end, weekend_end: c.weekend_end, waitlist_seats: c.waitlist_seats, groups };
  }).filter(c => c.groups.length);
}

// Exact class days from the official calendar (theory, makeup, clin, cmk, hol), per track, plus when theory ends and
// when each track's clinicals run (estimated from the end dates when the calendar has no days yet).
async function withDays(cohorts: Cohort[]) {
  if (!cohorts.length) return cohorts;
  const { data: days } = await db.from("class_days").select("cohort_id, track, day, kind").in("cohort_id", cohorts.map(c => c.id)).order("day");
  for (const c of cohorts) {
    const mine = (days ?? []).filter(d => d.cohort_id === c.id);
    if (mine.length) { c.days = {}; mine.forEach(d => (c.days![d.track] ??= []).push([d.day, d.kind])); }
    const th = mine.filter(d => d.kind === "theory").map(d => d.day).sort();
    c.theory_end = th.length ? th[th.length - 1] : addDays(c.start, 18);
    c.clin = {};
    for (const [t, end] of [["weekday", c.weekday_end], ["weekend", c.weekend_end]] as [string, string | null][]) {
      const cl = mine.filter(d => d.track === t && d.kind === "clin").map(d => d.day).sort();
      if (cl.length || end) c.clin[t] = { start: cl[0] ?? addDays(c.theory_end, 3), end: end ?? cl[cl.length - 1] ?? null };
    }
  }
  return cohorts;
}
// Clinical classes a Hybrid student who starts theory in class c may choose: the same class, or a later one whose
// clinicals (on that schedule) start after c's theory ends and finish within 1 year of c's theory start.
function clinicalFits(c: Cohort, k: Cohort, sched: string) {
  if (k.id === c.id) return true;
  if (c.start < FLEX_FROM) return false;
  const sp = k.clin?.[sched]; if (!sp || !c.theory_end) return false;
  return sp.start > c.theory_end && !!sp.end && sp.end <= addYear(c.start);
}

async function options(req: Request) {
  const program = new URL(req.url).searchParams.get("program") === "in_person" ? "in_person" : "hybrid";
  const cohorts = await withDays(await loadOptions(program));
  const fee = (p: typeof PAY.promo) => ({ amount: p.amount, card_fee: cardFee(p.amount) });
  return json(req, { program, today: today(), flex_from: FLEX_FROM, cohorts, fees: { promo_from: "9999-12-31" /* keeps the older page showing $200 until it's updated */, regular: fee(PAY.standard), promo: fee(PAY.promo), standard: fee(PAY.standard), in_person: fee(PAY.standard) } });
}

// ---------------------------------------------------------------- promo codes (Billing & Payments → Promotions)
// Same checks as staff applying a code in strmera (promoIssues): on, within its dates, for this program, uses left.
// A brand-new student has no other code, so stacking never blocks here.
type Benefit = { id: string; type: string; label?: string; amount?: number; pct?: number; regular?: number; plan?: string; fee?: string };
type Promo = { id: number; code: string; name: string; description: string | null; starts_on: string | null; ends_on: string | null; programs: string[]; max_uses: number | null; stackable: boolean; active: boolean; benefits: Benefit[] };
const PROMO_SOFT = "That promo code isn't valid. Check the spelling, or leave it blank.";
async function findPromo(raw: unknown, program: string): Promise<Promo | null> {
  const code = clean(raw, 40).toUpperCase().replace(/\s+/g, "");
  if (!code) return null;
  if (!/^[A-Z0-9_-]{3,30}$/.test(code)) throw new HttpError(400, PROMO_SOFT);
  const { data: p } = await db.from("promotions").select("*").eq("code", code).maybeSingle();
  if (!p || !p.active) throw new HttpError(400, PROMO_SOFT);
  const t = today();
  if (p.starts_on && t < p.starts_on) throw new HttpError(400, `${code} isn't available yet.`);
  if (p.ends_on && t > p.ends_on) throw new HttpError(400, `${code} has ended.`);
  if ((p.programs ?? []).length && !p.programs.includes(program)) throw new HttpError(400, `${code} isn't for the ${program === "in_person" ? "In-Person" : "Hybrid"} program.`);
  if (p.max_uses) {
    const { count } = await db.from("student_promotions").select("id", { count: "exact", head: true }).eq("promotion_id", p.id).eq("status", "applied");
    if ((count ?? 0) >= p.max_uses) throw new HttpError(400, `${code} has been used up.`);
  }
  return p as Promo;
}
const benefitText = (b: Benefit) => b.type === "discount" ? `$${Number(b.amount)} off tuition` : b.type === "percent" ? `${Number(b.pct)}% off tuition`
  : b.type === "waiver" ? `${b.fee || "Fee"} waived` : b.type === "addon" ? `Optional ${b.label}: $${Number(b.amount)} instead of $${Number(b.regular)}` : String(b.label || "");
// The registration fee and plan with the code: an "upfront" benefit sets the plan (e.g. promo_50 = $50 registration).
async function feeWith(base: typeof PAY.promo, p: Promo | null) {
  const up = (p?.benefits ?? []).find(b => b.type === "upfront" && b.plan);
  if (!up) return base;
  const { data: s } = await db.from("settings").select("value").eq("key", "pay_plans").maybeSingle();
  const plan = ((s?.value ?? {}) as Record<string, Record<string, number>>)[up.plan!];
  if (!plan) return base;
  const amount = Number(plan.registration ?? up.amount ?? base.amount);
  return { plan: up.plan!, amount, link: amount <= 50 ? PAY.promo.link : PAY.standard.link };
}
const basePay = (_program: string, _start: string | null) => PAY.standard;   // the normal fee; only a promo code changes it
// POST promo { code, program, cohort_id? }: is the code good, and what does it give?
async function promo(req: Request) {
  const d = await req.json().catch(() => ({}));
  const program = d.program === "in_person" ? "in_person" : "hybrid";
  const p = await findPromo(d.code, program);
  if (!p) throw new HttpError(400, "Enter a promo code.");
  let start: string | null = null;
  if (d.cohort_id) { const { data: c } = await db.from("cohorts").select("start_date").eq("id", Number(d.cohort_id)).maybeSingle(); start = c?.start_date ?? null; }
  const base = basePay(program, start), pay = await feeWith(base, p);
  return json(req, { code: p.code, name: p.name, description: p.description, fee: pay.amount, regular_fee: base.amount,
    benefits: p.benefits.filter(b => b.type !== "upfront" && b.type !== "referral").map(benefitText).filter(Boolean), ends_on: p.ends_on });
}
// After the student is saved: record the code like staff would (applyPromo in app.js): inclusions to track, discounts.
async function applyPromo(studentId: string, p: Promo, plan: string) {
  const items = p.benefits.filter(b => b.type === "inclusion" || b.type === "addon").map(b => ({ id: b.id, type: b.type, label: b.label, amount: Number(b.amount || 0), regular: Number(b.regular || 0), status: b.type === "addon" ? "not_selected" : "pending", date: null, by: null }));
  const snap = { name: p.name, code: p.code, stackable: p.stackable, starts_on: p.starts_on, ends_on: p.ends_on, benefits: p.benefits };
  const { data: sp, error } = await db.from("student_promotions").insert({ student_id: studentId, promotion_id: p.id, code: p.code, data: snap, items, applied_by: "Registration page", note: "Entered by the student when registering" }).select("id").single();
  if (error) { console.error("promo", error.message); return; }
  const { data: s } = await db.from("settings").select("value").eq("key", "pay_plans").maybeSingle();
  const pl = ((s?.value ?? {}) as Record<string, Record<string, number>>)[plan] ?? {};
  const tuition = ["registration", "reg_balance", "first_partial", "final"].reduce((t, k) => t + Number(pl[k] || 0), 0);
  const r2 = (n: number) => Math.round(n * 100) / 100;
  for (const b of p.benefits) {
    const amount = b.type === "discount" ? r2(Number(b.amount || 0)) : b.type === "percent" && tuition > 0 ? r2(tuition * Number(b.pct || 0) / 100) : 0;
    if (amount > 0) await db.from("billing_adjustments").insert({ student_id: studentId, kind: "discount", label: `${p.code}: ${b.type === "percent" ? `${Number(b.pct)}% off tuition` : b.label || "Discount"}`, amount, ref: `promo:${sp.id}:${b.id}`, created_by: "Registration page" });
  }
}

async function ipKey(req: Request) {
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || req.headers.get("cf-connecting-ip") || "unknown";
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(SUPABASE_URL + "|" + ip));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, "0")).join("");
}

async function submit(req: Request) {
  const d = await req.json().catch(() => ({}));
  if (clean(d.company)) return json(req, { ok: true });     // honeypot: bots fill the hidden field; pretend it worked
  const ip = await ipKey(req);
  const since = new Date(Date.now() - 3600_000).toISOString();
  const { count } = await db.from("registration_attempts").select("id", { count: "exact", head: true }).eq("ip_hash", ip).gte("at", since);
  await db.from("registration_attempts").insert({ ip_hash: ip });
  if ((count ?? 0) >= MAX_PER_HOUR) throw new HttpError(429, "Too many sign-ups from this connection. Wait an hour, or text us at (408) 256-1347.");

  const program = d.program === "in_person" ? "in_person" : "hybrid";
  const first = clean(d.first_name, 80), last = clean(d.last_name, 80), email = clean(d.email, 160).toLowerCase();
  const phone = clean(d.phone, 40), address = clean(d.address, 300), dob = clean(d.dob, 10), gender = clean(d.gender, 30);
  const ecName = clean(d.emergency_name, 120), ecPhone = clean(d.emergency_phone, 40), referral = clean(d.referral, 60);
  const password = String(d.password ?? "");
  const english = /^\d{1,2}\/16$/.test(String(d.english_score ?? "")) ? String(d.english_score) : null;
  if (!first || !last) throw new HttpError(400, "Enter your first and last name.");
  if (!validEmail(email)) throw new HttpError(400, "Enter a valid email address.");
  if (phone.replace(/\D/g, "").length < 10) throw new HttpError(400, "Enter a valid phone number.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) throw new HttpError(400, "Enter your date of birth.");
  if (address.length < 8) throw new HttpError(400, "Enter your street, city, state and ZIP.");
  if (!ecName || ecPhone.replace(/\D/g, "").length < 10) throw new HttpError(400, "Enter an emergency contact name and phone number.");
  if (d.has_ssn !== true) throw new HttpError(400, "A Tax ID (ITIN) or Social Security Number is required to enroll.");
  if (password.length < 8 || password.length > 72) throw new HttpError(400, "Use a password of at least 8 characters.");

  // The class: it must be one the page offered, and still open.
  const cohorts = await withDays(await loadOptions(program));
  const c = cohorts.find(x => x.id === Number(d.cohort_id));
  if (!c) throw new HttpError(409, "That start date is no longer open. Reload the page and pick another one.");
  const schedule = program === "in_person" ? "weekday" : (d.schedule === "weekend" ? "weekend" : "weekday");
  // Hybrid from FLEX_FROM on: clinicals in this class, a later class, or "I'll choose later".
  const flex = program === "hybrid" && c.start >= FLEX_FROM;
  const later = flex && d.clinical_later === true;
  const k = !flex || later ? c : cohorts.find(x => x.id === Number(d.clinical_cohort_id ?? c.id));
  if (!k || !clinicalFits(c, k, schedule)) throw new HttpError(409, "That clinical start date isn't available with your theory start date. Clinicals must start after theory ends and finish within 1 year. Reload the page and pick again.");
  const g = later ? null : k.groups.find(x => x.site_id === Number(d.site_id) && x.schedule === schedule);
  if (!later && !g) throw new HttpError(409, "That clinical facility isn't offered for this start date and schedule. Reload the page and pick again.");
  if (g?.idylwood && d.idylwood_ok !== true) throw new HttpError(400, "Please agree to Idylwood's clinical requirements, or choose another facility.");
  let waitlist = false;
  if (g?.full) {
    if (!g.waitlist_open) throw new HttpError(409, "This group and its waitlist are full. Pick another facility or start date, or text us at (408) 256-1347.");
    if (d.waitlist !== true) throw new HttpError(409, `All ${g.cap} seats in this group are taken. Tick the waitlist box to join the waitlist.`);
    waitlist = true;
  }
  const age = ageOn(dob, c.start);
  if (age < MIN_AGE || age > 100) throw new HttpError(400, `You must be at least ${MIN_AGE} on the start date to enroll in the CNA program.`);
  const minor = age < ADULT;
  const guardian = { name: clean(d.guardian_name, 120), rel: clean(d.guardian_relationship, 60), phone: clean(d.guardian_phone, 40), email: clean(d.guardian_email, 160).toLowerCase() };
  if (minor && (!guardian.name || !guardian.rel || guardian.phone.replace(/\D/g, "").length < 10 || !validEmail(guardian.email)))
    throw new HttpError(400, "Students under 18 need a parent or guardian's name, relationship, phone and email.");

  const { data: dupe } = await db.from("students").select("id").ilike("email", email).limit(1);
  if (dupe && dupe.length) throw new HttpError(409, `${email} is already registered. Text us at (408) 256-1347 if you need to change your class.`);

  // The student's own sign-in for the student portal. If the address already has a sign-in, it's left as it is.
  let authId: string | null = null;
  const { data: au, error: auErr } = await db.auth.admin.createUser({ email, password, email_confirm: false, user_metadata: { kind: "student", first_name: first, last_name: last } });
  if (!auErr) authId = au.user?.id ?? null;
  else if (!/already|registered|exists/i.test(auErr.message)) console.error("createUser", auErr.message);

  const code = await findPromo(d.promo_code, program);   // a wrong code stops here, before anything is saved
  const pay = await feeWith(basePay(program, c.start), code);
  const row = {
    program, pay_plan: pay.plan, first_name: first, last_name: last, email, phone, address, date_of_birth: dob, gender: gender || null,
    emergency_name: ecName, emergency_phone: ecPhone, cohort_id: c.id, schedule, site_id: g?.site_id ?? null, waitlist,
    ...(flex ? { clinical_cohort_id: later ? null : k.id, clinical_later: later, end_date: later ? addYear(c.start) : (k.clin?.[schedule]?.end ?? null) } : {}),
    english_score: english, referral_source: referral || null, has_ssn: true,
    // The texting box on the page. An old copy of the page doesn't send it: then nobody was asked.
    ...(typeof d.text_consent === "boolean" ? { text_consent: d.text_consent, text_consent_at: new Date().toISOString() } : {}),
    guardian_name: minor ? guardian.name : null, guardian_relationship: minor ? guardian.rel : null, guardian_phone: minor ? guardian.phone : null, guardian_email: minor ? guardian.email : null,
    signup_source: "Registration page", auth_user_id: authId,
    notes: `Registered online ${today()}${waitlist ? " (waitlist)" : ""}.${later ? " Clinical date: will choose later." : flex && k.id !== c.id ? ` Clinicals with the ${k.start} class.` : ""}${english ? ` Reading & math check: ${english}.` : ""}${code ? ` Promo code: ${code.code}.` : ""}`,
  };
  const { data: st, error } = await db.from("students").insert(row).select("id").single();
  if (error) { if (authId) await db.auth.admin.deleteUser(authId).catch(() => null); console.error(error); throw new HttpError(500, "We couldn't save your registration. Please try again, or text us at (408) 256-1347."); }
  await db.from("registration_attempts").update({ ok: true }).eq("ip_hash", ip).gte("at", since);
  if (code) await applyPromo(st.id, code, pay.plan).catch(e => console.error("promo", e));
  const end = later ? null : program === "in_person" ? k.weekday_end : schedule === "weekend" ? k.weekend_end : k.weekday_end;
  return json(req, { ok: true, id: st.id, waitlist, minor, start: c.start, end, schedule, site: g?.site ?? null, city: g?.city ?? "", address: g?.address ?? "",
    theory_end: flex ? c.theory_end : null, clinical: flex ? (later ? "later" : { start: k.clin?.[schedule]?.start ?? null, same: k.id === c.id }) : null,
    pay: { amount: pay.amount, card_fee: cardFee(pay.amount), link: `${pay.link}?prefilled_email=${encodeURIComponent(email)}` } });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  const route = new URL(req.url).pathname.split("/").filter(Boolean).pop();
  try {
    if (route === "options" && req.method === "GET") return await options(req);
    if (route === "submit" && req.method === "POST") return await submit(req);
    if (route === "promo" && req.method === "POST") return await promo(req);
    return json(req, { error: "Not found" }, 404);
  } catch (e) {
    const s = e instanceof HttpError ? e.status : 500;
    if (!(e instanceof HttpError)) console.error(e);
    return json(req, { error: e instanceof HttpError ? e.message : "Something went wrong. Please try again." }, s);
  }
});
