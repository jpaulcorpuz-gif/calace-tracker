// CAL ACE: Billing & Payments on the server. Online card payments (Stripe Payment Element), payment links, and the
// Stripe webhook that records confirmed payments in the shared ledger.
//
// Student (Student Portal sign-in)
//   GET  account                     tuition, schedule with due dates, payments, documents, open payment links, how to pay, refund estimator data
//   POST quote   { option, amount?, payment_method? }   payment amount, card fee and total for the review step
//   POST intent  { option: "next" | "full" | "custom", amount?, payment_method?, expect_total? }   a Stripe PaymentIntent for the student's own balance
//   GET  doc?id=                     one of the student's own invoices / receipts / statements (snapshot to draw the PDF)
//   POST refund-request { hours, after_day1, supplies, note }   ask CAL ACE to review a refund (changes nothing else)
//   POST seat-choose { kind, cohort_id?, site_id? }   group full before the first payment: waitlist / another San Jose facility / later class
// Anyone with the link
//   GET  link?t=                     what a payment link is for (first name, amount, description)
//   POST link-intent { t }           a PaymentIntent for that link
// Staff
//   POST request { student_id, amount, description, stages, due_date, invoice_id }  create a payment link
//   POST cancel-request { id }
//   POST ceu-request { ids }         payment links for CEU sign-ups (one per class date; an open link is reused)
//   POST ceu-sent { links: [{ id, to }] }   note that those links were emailed;  POST ceu-cancel { id }
//   POST refund-stripe { refund_id, payment_id }   send an approved refund back to the original card (approvers only)
//   POST terminal-charge { student_id, amount, description, stages }   send an amount to the office Stripe Terminal reader
//   GET  terminal-status?pi=  POST terminal-cancel { pi }  POST terminal-test  POST terminal-simulate (Sandbox)
//   POST unmatched-import            card payments in Stripe (last 30 days) not in the ledger → Unmatched Transactions
//   POST reminders-run { send? }     preview today's payment reminders, or send them (admins)
// Daily job (pg_cron, x-job-token)
//   POST reminders-run               send today's payment reminders when they're turned on
// Stripe
//   POST webhook                     payment_intent.succeeded → payments (confirmed), link paid, Official Receipt, email to the student
// Public
//   GET  config                      publishable key and whether card payments are on
//
// Secrets (Supabase → Edge Functions → Secrets): STRIPE_SECRET_KEY (sk_test_… in the Sandbox, sk_live_… when going live),
// STRIPE_WEBHOOK_SECRET (whsec_… from the webhook endpoint in Stripe). Card details never reach CAL ACE: Stripe collects them.

import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const STRIPE_KEY = Deno.env.get("STRIPE_SECRET_KEY") ?? "";
const STRIPE_WHSEC = Deno.env.get("STRIPE_WEBHOOK_SECRET") ?? "";
const CLIENT_ID = Deno.env.get("GOOGLE_CLIENT_ID") ?? "";
const CLIENT_SECRET = Deno.env.get("GOOGLE_CLIENT_SECRET") ?? "";
const ALLOWED_ORIGINS = ["https://jpaulcorpuz-gif.github.io", "https://strmera.calacenursingacademy.com", "https://www.calace.one", "https://portal.calacenursingacademy.com", "https://calacenursingacademy.com", "http://localhost:5173"];
const PORTAL = "https://portal.calacenursingacademy.com/student/";
const PAY_PAGE = "https://portal.calacenursingacademy.com/student/pay/";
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
const cents = (n: number) => Math.round(n * 100);
const money = (n: number) => "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const STAGES = ["registration", "reg_balance", "first_partial", "final"];
const NAMES: Record<string, string> = { registration: "Registration", reg_balance: "Registration balance", first_partial: "First installment", final: "Final installment", charges: "Additional charges" };
const METHOD: Record<string, string> = { stripe: "Card via Stripe", zelle: "Zelle", cash: "Cash", check: "Check", terminal: "Terminal", sponsor: "Sponsor" };

// ---------------------------------------------------------------- who is calling
async function emailFrom(req: Request) {
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!jwt) throw new HttpError(401, "Please sign in.");
  const { data } = await db.auth.getUser(jwt);
  const email = data?.user?.email?.toLowerCase(); if (!email) throw new HttpError(401, "Your sign-in has expired. Please sign in again.");
  return email;
}
async function studentMe(req: Request) {
  const email = await emailFrom(req);
  const { data: rows } = await db.from("students").select("*").ilike("email", email).order("created_at", { ascending: false });
  const s = (rows ?? []).find(r => !r.withdrawn && !r.dropped) ?? (rows ?? [])[0];
  if (!s) throw new HttpError(404, "We couldn't find a student record for this sign-in.");
  return s;
}
async function staffMe(req: Request) {
  const email = await emailFrom(req);
  const { data: st } = await db.from("staff").select("email, full_name, role, active, permissions").eq("email", email).maybeSingle();
  if (!st?.active) throw new HttpError(403, "This account isn't on the staff list.");
  if (st.role !== "admin" && Number((st.permissions ?? {}).payments ?? 0) < 2) throw new HttpError(403, "You can't request payments. Ask an admin for payment access.");
  return { email, name: st.full_name || email, admin: st.role === "admin", perms: (st.permissions ?? {}) as Record<string, unknown> };
}

// ---------------------------------------------------------------- seats (first come, first served by payment)
// A CNA seat is held by paying. If an unpaid student's clinical group is already full, they choose first (the group's
// waitlist, another San Jose facility, or a later class) and pay after. The rules live in the database (cna_seat_info).
async function seatInfo(id: string) {
  const { data, error } = await db.rpc("cna_seat_info", { p_student: id });
  if (error) { console.error("seat info", error.message); return null; }
  return data as Record<string, any> | null;
}
const SEAT_FULL = "Your clinical group is full. Choose the waitlist, another group or a later class on your Payments page first, then pay.";
async function seatGuard(id: string, msg = SEAT_FULL) {
  const seat = await seatInfo(id);
  if (seat?.full) throw new HttpError(409, msg);
}
// POST seat-choose { kind: "waitlist" | "site" | "class", cohort_id?, site_id? }: the student's choice, applied now, confirmed by staff later.
async function seatChoose(req: Request) {
  const s = await studentMe(req), d = await req.json().catch(() => ({}));
  const kind = ["waitlist", "site", "class"].includes(d.kind) ? d.kind : "";
  if (!kind) throw new HttpError(400, "Choose an option.");
  const { data, error } = await db.rpc("cna_seat_choose", { p_student: s.id, p_kind: kind, p_cohort: d.cohort_id ? Number(d.cohort_id) : null,
    p_site: d.site_id ? Number(d.site_id) : null, p_source: "portal", p_by: s.email ?? null });
  if (error) throw new HttpError(409, error.message);
  return json(req, data);
}

// ---------------------------------------------------------------- the account (same rules as the tracker)
async function settings() {
  const { data } = await db.from("settings").select("key, value").in("key", ["pay_plans", "billing"]);
  const m = Object.fromEntries((data ?? []).map(r => [r.key, r.value]));
  return { plans: (m.pay_plans ?? {}) as Record<string, Record<string, number | string>>, billing: (m.billing ?? {}) as Record<string, any> };
}
const addDays = (d: string, n: number) => { const x = new Date(d + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
async function account(s: Record<string, any>) {
  const { plans, billing } = await settings();
  const [{ data: c }, { data: pays }, { data: adj }] = await Promise.all([
    s.cohort_id ? db.from("cohorts").select("start_date, weekday_end, weekend_end").eq("id", s.cohort_id).maybeSingle() : Promise.resolve({ data: null }),
    db.from("payments").select("id, stage, amount, method, paid_on, created_at, status, reference, description, stripe_event_id, verified_by, created_by").eq("student_id", s.id).order("paid_on"),
    db.from("billing_adjustments").select("kind, label, amount, due_date, created_at").eq("student_id", s.id).eq("status", "active")]);   // empty until the part 4 SQL is run
  return computeAccount(s, c, (pays ?? []) as Pay[], (adj ?? []) as Adj[], plans, billing);
}
type Pay = { id: number; stage: string; amount: number; method: string; paid_on: string | null; created_at: string; status: string | null; reference: string | null; description: string | null; stripe_event_id: string | null; verified_by: string | null; created_by: string | null };
type Adj = { kind: string; label: string; amount: number; due_date: string | null; created_at: string };
// The account math, on data already loaded (one student from account(), or every student at once for reminders).
function computeAccount(s: Record<string, any>, c: Record<string, any> | null, pays: Pay[], adjs: Adj[], plans: Record<string, Record<string, number | string>>, billing: Record<string, any>) {
  const sumK = (k: string) => adjs.filter(x => x.kind === k).reduce((t, x) => t + Number(x.amount), 0);
  const charges = sumK("charge"), reductions = sumK("discount") + sumK("credit");
  const plan = plans[s.pay_plan] ?? {}, rules = (billing.due ?? {}) as Record<string, string>, own = (s.pay_due ?? {}) as Record<string, string>;
  const end = s.end_date || (c ? ((s.schedule === "weekend" && c.weekend_end) || c.weekday_end || c.weekend_end) : null);
  const dueOf = (k: string) => {
    if (own[k]) return own[k];
    const rule = String(rules[k] ?? "start");
    if (rule === "enrollment") return String(s.created_at ?? "").slice(0, 10) || null;
    const m = rule.match(/^(start|end)([+-]\d+)?$/); if (!m) return null;
    const base = m[1] === "start" ? c?.start_date : end; if (!base) return null;
    return m[2] ? addDays(base, Number(m[2])) : base;
  };
  const ok = (pays ?? []).filter(p => (p.status ?? "confirmed") === "confirmed");
  const paidFor = (k: string) => ok.filter(p => p.stage === k).reduce((t, p) => t + Number(p.amount), 0);
  const t = today();
  // Same rule as the tracker (schedOf): discounts and credits come off the remaining installments, last one first,
  // then off additional charges; whatever is left over is a credit on the account. Tuition itself never changes.
  const base = STAGES.filter(k => Number(plan[k] ?? 0) > 0).map(k => ({ k, label: NAMES[k], amount: Number(plan[k]), due: dueOf(k) as string | null }));
  if (charges > 0) base.push({ k: "charges", label: "Additional charges", amount: charges, due: adjs.filter(x => x.kind === "charge").map(x => x.due_date || String(x.created_at).slice(0, 10)).sort()[0] ?? null });
  let cut = cents(reductions);
  const order = [...base.filter(r => r.k !== "charges").reverse(), ...base.filter(r => r.k === "charges")];
  for (const r of order) { if (cut <= 0) break; const room = Math.max(0, cents(r.amount) - cents(paidFor(r.k))), take = Math.min(cut, room); r.amount = (cents(r.amount) - take) / 100; cut -= take; }
  const sch = base.map(({ k, label, amount, due }) => {
    const paid = paidFor(k), open = Math.max(0, Math.round((amount - paid) * 100) / 100);
    const pending = (pays ?? []).filter(p => p.stage === k && p.status === "pending").reduce((x, p) => x + Number(p.amount), 0);
    const last = ok.filter(p => p.stage === k).map(p => p.paid_on || String(p.created_at).slice(0, 10)).sort().pop() ?? null;
    return { k, label, amount, paid, open, due, paid_on: open <= 0 ? last : null, pending,
      status: open <= 0 ? "paid" : pending >= open ? "pending" : due && due < t ? "overdue" : paid > 0 ? "partial" : "upcoming" };
  });
  const tuition = STAGES.reduce((x, k) => x + Number(plan[k] ?? 0), 0), paid = ok.reduce((x, p) => x + Number(p.amount), 0);
  const total = Math.round((tuition + charges - reductions) * 100) / 100;
  const balance = Math.max(0, Math.round((total - paid) * 100) / 100), credit = Math.max(0, Math.round((paid - total) * 100) / 100), next = sch.find(r => r.open > 0) ?? null;
  return { s, c, sch, tuition, charges, reductions, adjs, paid, balance, credit, next, pays: pays ?? [], billing };
}
function snapshot(a: Awaited<ReturnType<typeof account>>, by: string) {
  const s = a.s, b = a.billing, docs = b.docs ?? {};
  return {
    student: { name: `${s.first_name} ${s.last_name}`, code: s.student_code ?? "", email: s.email ?? "", program: "Certified Nursing Assistant (CNA)", track: s.program === "in_person" ? "In-Person program" : "Hybrid program", start: a.c?.start_date ?? null },
    tuition: a.tuition, charges: a.charges, credits: a.reductions, paid: a.paid, balance: a.balance, credit: a.credit,
    schedule: a.sch.map(r => ({ label: r.label, due: r.due, paid_on: r.paid_on, amount: r.amount, status: r.status === "paid" ? "Paid" : r.status === "overdue" ? "Overdue" : r.status === "pending" ? "Verifying" : r.status === "partial" ? "Partly paid" : "Due" })),
    history: a.pays.filter(p => (p.status ?? "confirmed") === "confirmed").map(p => ({ date: p.paid_on || String(p.created_at).slice(0, 10), label: p.description || NAMES[p.stage], method: METHOD[p.method] ?? "", ref: p.reference ?? "", amount: Number(p.amount) })),
    next: a.next ? { label: a.next.label, due: a.next.due, amount: a.next.open } : null,
    pay: { zelle: b.zelle_email || "payment@calacenursingacademy.com", payee: b.check_payee || "", office: b.office || "", portal: PORTAL },
    school: { name: "CAL ACE Nursing Academy", legal: "California Academy of Leadership & Continuing Education [CALACE], LLC", address: "1535 Landess Avenue, Unit 103, Milpitas, CA 95035", phone: "(408) 256-0763", email: "calace@cna.school", web: "www.calacenursingacademy.com", ...(docs.school ?? {}) },
    by,
  };
}
// Next document number without a signed-in staff member (the webhook): PREFIX-YEAR-00001, counted per prefix and year.
async function nextNumber(kind: "receipt" | "invoice" | "statement") {
  const { billing } = await settings();
  const pre = String((billing.prefixes ?? {})[kind] || ({ receipt: "CA", invoice: "INV", statement: "SOA" })[kind]);
  const y = Number(today().slice(0, 4));
  for (let i = 0; i < 6; i++) {
    const { data: row } = await db.from("billing_counters").select("n").eq("prefix", pre).eq("year", y).maybeSingle();
    if (!row) { const { error } = await db.from("billing_counters").insert({ prefix: pre, year: y, n: 1 }); if (!error) return `${pre}-${y}-00001`; continue; }
    const { data: upd } = await db.from("billing_counters").update({ n: row.n + 1 }).eq("prefix", pre).eq("year", y).eq("n", row.n).select("n");
    if (upd && upd.length) return `${pre}-${y}-${String(row.n + 1).padStart(5, "0")}`;
  }
  throw new Error("Couldn't number the receipt.");
}

// ---------------------------------------------------------------- Stripe
async function stripe(path: string, body?: Record<string, string>, idem?: string) {
  if (!STRIPE_KEY) throw new HttpError(409, "Card payments aren't switched on yet. Please pay by Zelle, cash or check, or contact the office.");
  const r = await fetch("https://api.stripe.com/v1/" + path, { method: body ? "POST" : "GET",
    headers: { Authorization: `Bearer ${STRIPE_KEY}`, ...(body ? { "Content-Type": "application/x-www-form-urlencoded" } : {}), ...(idem ? { "Idempotency-Key": idem } : {}) },
    body: body ? new URLSearchParams(body) : undefined });
  const j = await r.json();
  if (!r.ok) { console.error("stripe", path, r.status, j?.error?.message); throw new HttpError(502, "The card payment couldn't be started: " + (j?.error?.message ?? r.status)); }
  return j;
}
async function createIntent(s: Record<string, any>, amount: number, description: string, meta: Record<string, string>, idem: string, pm?: string) {
  const pi = await stripe("payment_intents", {
    amount: String(cents(amount)), currency: "usd", "automatic_payment_methods[enabled]": "true", description: `CAL ACE: ${description} (${s.first_name} ${s.last_name})`,
    ...(pm ? { payment_method: pm } : {}),
    ...(s.email ? { receipt_email: s.email } : {}), "metadata[student_id]": s.id, "metadata[student]": `${s.first_name} ${s.last_name}`, "metadata[code]": s.student_code ?? "", ...Object.fromEntries(Object.entries(meta).map(([k, v]) => [`metadata[${k}]`, v])),
  }, idem);
  return { client_secret: pi.client_secret, amount, id: pi.id };
}
function checkAmount(a: Awaited<ReturnType<typeof account>>, amount: number) {
  if (!(amount > 0)) throw new HttpError(400, "Enter an amount.");
  if (a.balance <= 0) throw new HttpError(400, "There's nothing left to pay on this account.");
  if (cents(amount) > cents(a.balance)) throw new HttpError(400, `That's more than the balance of ${money(a.balance)}.`);
}
// Card fees (Billing → Payment Methods → Card fees). Two separate settings:
//   rate / fixed       the estimated Stripe cost (default 2.9% + $0.30, U.S. online cards). Shown to admins only.
//   surcharge.on/rate  a fee the student pays. OFF by default; only on a verified credit card (Stripe's own funding check),
//                      never on debit, prepaid, Cash App Pay, Zelle, cash or check. Never more than 3% or the Stripe cost.
// Worked out here, never trusted from the browser. Amounts in whole cents.
function feeCfg(b: Record<string, any>) {
  const f = (b.card_fees ?? {}) as Record<string, any>, sc = (f.surcharge ?? {}) as Record<string, any>;
  const n = (v: unknown, d: number) => Number.isFinite(Number(v)) && v !== null && v !== "" ? Number(v) : d;
  return { rate: n(f.rate, 2.9), fixed: n(f.fixed, 0.30), on: sc.on === true, srate: Math.min(3, Math.max(0, n(sc.rate, 2.9))), sfixed: Math.min(1, Math.max(0, n(sc.fixed, 0))),
    cards: sc.cards === "all" ? "all" : "credit" };   // cards: "credit" (credit cards only) or "all" (credit, debit and prepaid; set by CAL ACE 2026-12-11)
}
// What the fee is called on receipts, emails and the Stripe description.
function feeName(f: ReturnType<typeof feeCfg>) { return f.cards === "all" ? "card merchant fee" : "credit card surcharge"; }
const stripeCost = (c: number, f: ReturnType<typeof feeCfg>) => Math.round(c * f.rate / 100) + Math.round(f.fixed * 100);
function feeCents(c: number, funding: string | null, f: ReturnType<typeof feeCfg>) {
  if (!f.on || !funding || (f.cards === "credit" && funding !== "credit")) return 0;   // funding null = not a card (Cash App Pay etc.)
  // surcharge = rate + fixed (e.g. 2.9% + $0.30), never more than 3% of the payment or the Stripe cost
  return Math.max(0, Math.min(Math.floor(c * f.srate / 100) + Math.round(f.sfixed * 100), Math.floor(c * 0.03), stripeCost(c, f)));
}
// What the student picked: the next installment, the full balance, or a custom amount.
function pickAmount(a: Awaited<ReturnType<typeof account>>, d: Record<string, any>) {
  const b = a.billing; if ((b.methods ?? {}).stripe === false) throw new HttpError(409, "Card payments are turned off. Please choose another way to pay.");
  let amount = 0, desc = "";
  if (d.option === "full") { amount = a.balance; desc = "Full balance"; }
  else if (d.option === "custom") {
    amount = Math.round(Number(d.amount) * 100) / 100; const min = Number(b.min_custom ?? 50);
    if (b.allow_custom === false) throw new HttpError(400, "Choose the next installment or the full balance.");
    if (amount < min && cents(amount) !== cents(a.balance)) throw new HttpError(400, `Custom payments start at ${money(min)}.`);
    desc = "Payment toward balance";
  } else { if (!a.next) throw new HttpError(400, "There's nothing left to pay on this account."); amount = a.next.open; desc = a.next.label; }
  checkAmount(a, amount);
  return { amount, desc };
}
// The card (or Cash App Pay) the student entered, as Stripe verified it. Created in the browser by Stripe.js.
async function payMethod(id: unknown) {
  const pm = String(id ?? "");
  if (!pm) return null;
  if (!/^pm_[A-Za-z0-9]+$/.test(pm)) throw new HttpError(400, "Enter your card details again.");
  const p = await stripe("payment_methods/" + pm);
  if (p.customer) throw new HttpError(400, "Enter your card details again.");
  const funding = p.type === "card" ? String(p.card?.funding ?? "unknown") : null;
  const label = p.type === "card" ? `${String(p.card?.brand ?? "card").replace(/^\w/, (x: string) => x.toUpperCase())} ${funding === "credit" ? "credit" : funding === "debit" ? "debit" : funding === "prepaid" ? "prepaid" : ""} card ending ${p.card?.last4 ?? ""}`.replace(/\s+/g, " ")
    : p.type === "cashapp" ? "Cash App Pay" : p.type === "us_bank_account" ? "Bank account" : String(p.type ?? "Card").replace(/_/g, " ");
  return { id: pm, type: String(p.type), funding, label };
}
// POST quote { option, amount?, payment_method? }: payment amount, fee and total for the review step.
async function quote(req: Request) {
  const s = await studentMe(req), d = await req.json().catch(() => ({})), a = await account(s);
  await seatGuard(s.id);
  const { amount, desc } = pickAmount(a, d), f = feeCfg(a.billing), pm = await payMethod(d.payment_method);
  const fee = feeCents(cents(amount), pm?.funding ?? null, f) / 100;
  return json(req, { amount, fee, total: Math.round((amount + fee) * 100) / 100, label: desc, method: pm?.label ?? null,
    fee_label: fee > 0 ? (f.cards === "all" ? "Card merchant fee" : "Credit card surcharge") : "Merchant fee" });
}
async function intent(req: Request) {
  const s = await studentMe(req), d = await req.json().catch(() => ({})), a = await account(s);
  await seatGuard(s.id);
  const { amount, desc } = pickAmount(a, d), f = feeCfg(a.billing), pm = await payMethod(d.payment_method);
  const fee = feeCents(cents(amount), pm?.funding ?? null, f);
  // The student saw this total on the review step: if anything changed since, ask them to look again.
  if (d.expect_total != null && cents(Number(d.expect_total)) !== cents(amount) + fee) throw new HttpError(409, "The total changed. Please review your payment again.");
  const idem = `stu-${s.id}-${cents(amount)}-${fee}-${d.option ?? "next"}-${pm?.id ?? "x"}-${a.pays.length}-${today()}`;
  const meta: Record<string, string> = { source: "portal", option: String(d.option ?? "next"), tuition_cents: String(cents(amount)), fee_cents: String(fee) };
  if (!fee) return json(req, { ...(await createIntent(s, amount, desc, meta, idem, pm?.id)), fee: 0, total: amount });
  return json(req, { ...(await createIntent(s, (cents(amount) + fee) / 100, `${desc} + ${feeName(f)}`, meta, idem, pm?.id)), amount, fee: fee / 100, total: (cents(amount) + fee) / 100 });
}
async function linkInfo(req: Request) {
  const t = new URL(req.url).searchParams.get("t") ?? "";
  const { data: r } = await db.from("payment_requests").select("*").eq("token", t).maybeSingle();
  if (!r) { const c = await ceuLink(t); if (c) return await ceuInfo(req, c); }
  if (!r) throw new HttpError(404, "This payment link isn't valid. Ask CAL ACE for a new one.");
  const { data: s } = await db.from("students").select("first_name, last_name, student_code").eq("id", r.student_id).maybeSingle();
  const { billing } = await settings(), f = feeCfg(billing);
  return json(req, { status: r.status === "open" && new Date(r.expires_at) < new Date() ? "expired" : r.status, amount: Number(r.amount), description: r.description, due_date: r.due_date,
    first_name: s?.first_name ?? "", code: s?.student_code ?? "", paid_at: r.paid_at,
    surcharge: f.on ? { rate: f.srate, fixed: f.sfixed, cap: 3, cards: f.cards } : null });
}
async function linkIntent(req: Request) {
  const d = await req.json().catch(() => ({}));
  const { data: r } = await db.from("payment_requests").select("*").eq("token", String(d.t ?? "")).maybeSingle();
  if (!r) { const c = await ceuLink(String(d.t ?? "")); if (c) return await ceuIntent(req, c, d); }
  if (!r) throw new HttpError(404, "This payment link isn't valid. Ask CAL ACE for a new one.");
  if (r.status === "paid") throw new HttpError(409, "This link has already been paid. Thank you!");
  if (r.status !== "open" || new Date(r.expires_at) < new Date()) throw new HttpError(409, "This payment link has expired. Ask CAL ACE for a new one.");
  const { data: s } = await db.from("students").select("*").eq("id", r.student_id).maybeSingle();
  if (!s) throw new HttpError(404, "This payment link isn't valid.");
  await seatGuard(s.id, "Your clinical group is full. Sign in to the Student Portal to choose the waitlist, another group or a later class, then pay there.");
  const a = await account(s), amount = Number(r.amount); checkAmount(a, amount);
  // Same card fee rule as the Student Portal: only on a verified credit card, worked out here from the card Stripe checked.
  const f = feeCfg(a.billing), pm = await payMethod(d.payment_method), fee = feeCents(cents(amount), pm?.funding ?? null, f), total = (cents(amount) + fee) / 100;
  if (d.quote) return json(req, { amount, fee: fee / 100, total, method: pm?.label ?? null });
  // The student saw this total before paying: if anything changed since, ask them to look again.
  if (d.expect_total != null && cents(Number(d.expect_total)) !== cents(amount) + fee) throw new HttpError(409, "The total changed. Please check it and pay again.");
  const meta = { source: "link", request_id: String(r.id), stages: (r.stages ?? []).join(","), tuition_cents: String(cents(amount)), fee_cents: String(fee) };
  const out = await createIntent(s, total, fee ? `${r.description} + ${feeName(f)}` : r.description, meta, `link-${r.id}-${cents(amount)}-${fee}-${pm?.id ?? "x"}`, pm?.id);
  return json(req, { ...out, amount, fee: fee / 100, total });
}
async function request(req: Request) {
  const me = await staffMe(req), d = await req.json().catch(() => ({}));
  const { data: s } = await db.from("students").select("*").eq("id", d.student_id).maybeSingle();
  if (!s) throw new HttpError(404, "Student not found.");
  const a = await account(s), amount = Math.round(Number(d.amount) * 100) / 100; checkAmount(a, amount);
  const desc = String(d.description ?? "").trim().slice(0, 120) || "Payment toward balance";
  const { data: r, error } = await db.from("payment_requests").insert({ student_id: s.id, amount, description: desc, stages: Array.isArray(d.stages) ? d.stages.filter((k: string) => STAGES.includes(k) || k === "charges") : [],
    due_date: /^\d{4}-\d{2}-\d{2}$/.test(String(d.due_date ?? "")) ? d.due_date : null, invoice_id: d.invoice_id ?? null, created_by: me.email }).select().single();
  if (error) throw new HttpError(500, error.message);
  await db.from("activity_log").insert({ user_email: me.email, action: "Payment requested", student_id: s.id, student_name: `${s.last_name}, ${s.first_name}`, details: `${money(amount)} · ${desc}` });
  return json(req, { request: r, url: PAY_PAGE + "?t=" + r.token });
}
async function cancelRequest(req: Request) {
  const me = await staffMe(req), d = await req.json().catch(() => ({}));
  const { data: r } = await db.from("payment_requests").update({ status: "cancelled" }).eq("id", d.id).eq("status", "open").select().maybeSingle();
  if (!r) throw new HttpError(409, "That link was already paid or cancelled.");
  await db.from("activity_log").insert({ user_email: me.email, action: "Payment link cancelled", student_id: r.student_id, details: `${money(Number(r.amount))} · ${r.description}` });
  return json(req, { ok: true });
}

// ---------------------------------------------------------------- CEU payment links
// CEU sign-ups aren't CNA students: each link pays for one class date and is kept in ceu_payment_links, not the tuition ledger.
const CEU_TOPIC = "Topics and Dates you will attend?";
const ceuName = (r: Record<string, any>) => r.full_name || `${r.data?.["First Name"] ?? ""} ${r.data?.["Last Name"] ?? ""}`.trim() || "(no name)";
function ceuAmount(r: Record<string, any>) { const m = String(r.data?.[CEU_TOPIC] ?? "").match(/ — (.*) \((\d+) units, \$([\d,]+(?:\.\d+)?)\)/); return m ? { topics: m[1], units: Number(m[2]), amount: Math.round(Number(m[3].replace(/,/g, "")) * 100) / 100 } : null; }
async function ceuLink(t: string) {
  if (!/^[0-9a-f]{36}$/.test(t)) return null;
  const { data, error } = await db.from("ceu_payment_links").select("*").eq("token", t).maybeSingle();
  if (error) throw new HttpError(503, "We couldn't open this payment link. Please try again in a minute.");
  return data as Record<string, any> | null;
}
// Can this link still be paid? Cash already taken at class, a cancelled sign-up or another paid link closes it.
async function ceuState(c: Record<string, any>) {
  if (c.status !== "open") return { state: String(c.status), reg: null };
  const [{ data: reg, error: e1 }, { data: paid, error: e2 }] = await Promise.all([db.from("ceu_registrations").select("*").eq("id", c.registration_id ?? 0).maybeSingle(),
    db.from("ceu_payment_links").select("id").eq("registration_id", c.registration_id ?? 0).eq("status", "paid").limit(1)]);
  if (e1 || e2) throw new HttpError(503, "We couldn't open this payment link. Please try again in a minute.");
  if (paid?.length || reg?.data?.["Cash Received"]) return { state: "paid", reg };
  if (!reg || reg.data?.Cancelled) return { state: "cancelled", reg };
  return { state: new Date(c.expires_at) < new Date() ? "expired" : "open", reg };
}
async function ceuInfo(req: Request, c: Record<string, any>) {
  const [{ state }, { billing }] = await Promise.all([ceuState(c), settings()]), f = feeCfg(billing);
  return json(req, { kind: "ceu", status: state, amount: Number(c.amount), description: c.description, due_date: null, first_name: String(c.student_name).split(" ")[0], code: "", paid_at: c.paid_at,
    surcharge: f.on ? { rate: f.srate, fixed: f.sfixed, cap: 3, cards: f.cards } : null });
}
async function ceuIntent(req: Request, c: Record<string, any>, d: Record<string, any>) {
  const { state, reg } = await ceuState(c);
  if (state === "paid") throw new HttpError(409, "This class is already paid. Thank you!");
  if (state !== "open") throw new HttpError(409, `This payment link ${state === "expired" ? "has expired" : "was cancelled"}. Ask CAL ACE for a new one.`);
  const { billing } = await settings(), f = feeCfg(billing), amount = Number(c.amount);
  if ((billing.methods ?? {}).stripe === false) throw new HttpError(409, "Card payments are turned off. Please bring cash to class.");
  const pm = await payMethod(d.payment_method), fee = feeCents(cents(amount), pm?.funding ?? null, f), total = (cents(amount) + fee) / 100;
  if (d.quote) return json(req, { amount, fee: fee / 100, total, method: pm?.label ?? null });
  if (d.expect_total != null && cents(Number(d.expect_total)) !== cents(amount) + fee) throw new HttpError(409, "The total changed. Please check it and pay again.");
  const email = String(reg?.email ?? "").trim();
  const pi = await stripe("payment_intents", { amount: String(cents(amount) + fee), currency: "usd", "automatic_payment_methods[enabled]": "true",
    description: `CAL ACE: ${c.description}${fee ? ` + ${feeName(f)}` : ""} (${c.student_name})`.slice(0, 500), ...(pm ? { payment_method: pm.id } : {}), ...(email ? { receipt_email: email } : {}),
    "metadata[source]": "ceu", "metadata[ceu_link_id]": String(c.id), "metadata[student]": String(c.student_name).slice(0, 200), "metadata[code]": String(reg?.code ?? ""),
    "metadata[fee_cents]": String(fee) }, `ceu-${c.id}-${cents(amount)}-${fee}-${pm?.id ?? "x"}`);
  return json(req, { client_secret: pi.client_secret, id: pi.id, amount, fee: fee / 100, total });
}
async function ceuStaff(req: Request) {
  const me = await staffMe(req);
  if (!me.admin && Number(me.perms.programs ?? 0) < 1) throw new HttpError(403, "You can't see CEU sign-ups. Ask an admin for access.");
  return me;
}
async function ceuRequest(req: Request) {
  const me = await ceuStaff(req), d = await req.json().catch(() => ({}));
  const ids = [...new Set((Array.isArray(d.ids) ? d.ids : []).map(Number).filter((n: number) => Number.isInteger(n) && n > 0))] as number[];
  if (!ids.length) throw new HttpError(400, "Choose at least one student."); if (ids.length > 100) throw new HttpError(400, "Choose up to 100 students at a time.");
  const [{ data: regs, error: e1 }, { data: have, error: e2 }] = await Promise.all([db.from("ceu_registrations").select("*").in("id", ids), db.from("ceu_payment_links").select("*").in("registration_id", ids).in("status", ["open", "paid"])]);
  if (e1 || e2) throw new HttpError(500, "The CEU sign-ups couldn't be read. Nothing was created.");
  const links: Record<string, any>[] = [], skipped: { id: number; name: string; why: string }[] = [];
  for (const id of ids) {
    const r = (regs ?? []).find(x => x.id === id), mine = (have ?? []).filter(x => x.registration_id === id), a = r && ceuAmount(r), name = r ? ceuName(r) : "Sign-up " + id;
    const why = !r ? "This sign-up was removed" : r.data?.Cancelled ? "Cancelled" : r.data?.["Cash Received"] ? "Cash already received" : mine.some(x => x.status === "paid") ? "Already paid online" : !a || !(a.amount > 0) ? "No amount on this sign-up" : "";
    if (why) { skipped.push({ id, name, why }); continue; }
    const when = String(r.data?.[CEU_TOPIC] ?? "").split(" — ")[0], desc = `CEU class ${when.replace(/ · .*$/, "")}: ${a!.topics} (${a!.units} units)`.slice(0, 300);
    let l = mine.find(x => x.status === "open");
    // Keep the same link when sending again. A changed amount or class, or a link close to running out, gets a new one.
    if (l && (cents(Number(l.amount)) !== cents(a!.amount) || l.description !== desc || new Date(l.expires_at).getTime() < Date.now() + 3 * 864e5)) { await db.from("ceu_payment_links").update({ status: "cancelled" }).eq("id", l.id).eq("status", "open"); l = undefined; }
    if (!l) {
      const { data: made, error } = await db.from("ceu_payment_links").insert({ registration_id: id, student_name: name, class_day: r.class_day, description: desc, amount: a!.amount, created_by: me.email }).select().single();
      if (error) { console.error("ceu link", error.message); skipped.push({ id, name, why: "The link couldn't be created. Try again" }); continue; }
      l = made;
    }
    links.push({ ...l, url: PAY_PAGE + "?t=" + l!.token, email: r.email ?? null, first_name: r.data?.["First Name"] || name.split(" ")[0], when });
  }
  return json(req, { links, skipped });
}
async function ceuSent(req: Request) {
  const me = await ceuStaff(req), d = await req.json().catch(() => ({})), out = [];
  for (const x of (Array.isArray(d.links) ? d.links : []).slice(0, 100)) {
    const { data: l } = await db.from("ceu_payment_links").update({ sent_at: new Date().toISOString(), sent_to: String(x.to ?? "").slice(0, 200) || null }).eq("id", Number(x.id)).select().maybeSingle();
    if (l) { out.push(l); await db.from("activity_log").insert({ user_email: me.email, action: "CEU payment link sent", student_name: l.student_name, details: `${money(Number(l.amount))} · ${l.description}`.slice(0, 300) }); }
  }
  return json(req, { links: out });
}
async function ceuCancel(req: Request) {
  const me = await ceuStaff(req), d = await req.json().catch(() => ({}));
  const { data: l } = await db.from("ceu_payment_links").update({ status: "cancelled" }).eq("id", Number(d.id)).eq("status", "open").select().maybeSingle();
  if (!l) throw new HttpError(409, "That link was already paid or cancelled.");
  await db.from("activity_log").insert({ user_email: me.email, action: "CEU payment link cancelled", student_name: l.student_name, details: `${money(Number(l.amount))} · ${l.description}`.slice(0, 300) });
  return json(req, { link: l });
}
// Stripe confirmed a CEU payment. The money arrived, so it's recorded even if the link was cancelled meanwhile; a second payment
// for the same link gets its own row so staff can see it and refund it.
async function ceuPaid(pi: Record<string, any>) {
  const { data: done, error: e0 } = await db.from("ceu_payment_links").select("id").eq("stripe_pi", pi.id).limit(1);
  if (e0) return new Response("error", { status: 500 });
  if (done?.length) return new Response("already recorded");
  const { data: l, error: e1 } = await db.from("ceu_payment_links").select("*").eq("id", Number(pi.metadata.ceu_link_id)).maybeSingle();
  if (e1) return new Response("error", { status: 500 });   // Stripe tries again
  if (!l) { console.error("ceu link missing", pi.id); return new Response("link missing"); }
  const feeC = Math.max(0, Math.min(Number(pi.metadata?.fee_cents ?? 0) || 0, pi.amount_received)), amount = (pi.amount_received - feeC) / 100;
  const paid = { status: "paid", paid_at: new Date().toISOString(), stripe_pi: pi.id, card_fee: feeC / 100, amount };
  const { data: up, error: e2 } = await db.from("ceu_payment_links").update(paid).eq("id", l.id).neq("status", "paid").select();
  if (e2) { console.error("ceu paid", e2.message); return new Response("error", { status: 500 }); }
  if (!up?.length) {
    const { error: e3 } = await db.from("ceu_payment_links").insert({ registration_id: l.registration_id, student_name: l.student_name, class_day: l.class_day, description: `Paid twice: ${l.description}`.slice(0, 300), created_by: "Stripe", ...paid });
    if (e3) { if (/duplicate/i.test(e3.message)) return new Response("already recorded"); console.error("ceu paid twice", e3.message); return new Response("error", { status: 500 }); }
  }
  await db.from("activity_log").insert({ user_email: "Stripe", action: "Field changed", student_name: l.student_name, field: "CEU: Paid Online", new_value: money(amount) + (up?.length ? "" : " (paid twice)") });
  return new Response("ok");
}

// ---------------------------------------------------------------- webhook
async function verifyStripe(req: Request, raw: string) {
  const sig = req.headers.get("stripe-signature") ?? ""; if (!STRIPE_WHSEC || !sig) return false;
  const parts = Object.fromEntries(sig.split(",").map(p => p.split("=")).filter(x => x.length === 2).map(([k, v]) => [k, v]));
  const t = Number(parts.t); if (!t || Math.abs(Date.now() / 1000 - t) > 300) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(STRIPE_WHSEC), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${t}.${raw}`)));
  const want = [...mac].map(b => b.toString(16).padStart(2, "0")).join("");
  return sig.split(",").filter(p => p.startsWith("v1=")).some(p => { const v = p.slice(3); if (v.length !== want.length) return false; let x = 0; for (let i = 0; i < v.length; i++) x |= v.charCodeAt(i) ^ want.charCodeAt(i); return x === 0; });
}
async function webhook(req: Request) {
  const raw = await req.text();
  if (!await verifyStripe(req, raw)) return new Response("bad signature", { status: 400 });
  const ev = JSON.parse(raw);
  if (ev.type !== "payment_intent.succeeded") return new Response("ignored");
  const pi = ev.data.object, sid = pi.metadata?.student_id;
  if (pi.metadata?.source === "ceu" && pi.metadata?.ceu_link_id) return await ceuPaid(pi);
  const { data: done } = await db.from("payments").select("id").like("stripe_event_id", pi.id + "%").limit(1);
  if (done && done.length) return new Response("already recorded");   // Stripe retries: never record twice
  // A card payment with no student attached (taken directly on the terminal or in Stripe): Unmatched Transactions.
  // The Stripe account is shared with other CAL ACE sites, so the database keeps only office-terminal ones
  // (trigger unmatched_terminal_only, migration 20261208000003).
  if (!sid) { await addUnmatched(pi); return new Response("unmatched"); }
  const { data: s } = await db.from("students").select("*").eq("id", sid).maybeSingle();
  if (!s) return new Response("student gone");
  // A credit card surcharge (Card fees) is kept apart from tuition: it never pays down an installment.
  const feeC = Math.max(0, Math.min(Number(pi.metadata?.fee_cents ?? 0) || 0, pi.amount_received)), fee = feeC / 100;
  const a = await account(s), amount = (pi.amount_received - feeC) / 100, paidOn = today(), onTerminal = isTerminal(pi);
  // Split the payment over the open installments: the link's installments first, then in order.
  const first = String(pi.metadata?.stages ?? "").split(",").filter(Boolean);
  const order = [...a.sch.filter(r => first.includes(r.k)), ...a.sch.filter(r => !first.includes(r.k))];
  let left = cents(amount); const rows: Record<string, unknown>[] = [];
  for (const r of order) { if (left <= 0) break; const take = Math.min(left, cents(r.open)); if (take <= 0) continue; rows.push({ stage: r.k, amount: take / 100 }); left -= take; }
  if (left > 0) rows.push({ stage: (order[order.length - 1] ?? { k: "final" }).k, amount: left / 100 });   // overpayment stays visible on the last installment
  const desc = pi.metadata?.source === "link" ? (await db.from("payment_requests").select("description").eq("id", Number(pi.metadata.request_id)).maybeSingle()).data?.description : null;
  const ins = rows.map((r, i) => ({ student_id: s.id, stage: r.stage, amount: r.amount, method: onTerminal ? "terminal" : "stripe", paid_on: paidOn, source: "stripe", status: "confirmed",
    stripe_event_id: i === 0 ? pi.id : `${pi.id}:${i}`, reference: pi.latest_charge ?? pi.id, description: desc ?? NAMES[r.stage as string], verified_by: "Stripe", verified_at: new Date().toISOString(),
    card_fee: i === 0 ? fee : 0,
    note: (onTerminal ? "Office card terminal" : pi.metadata?.source === "link" ? "Paid with a payment link" : "Paid in the Student Portal") + (i === 0 && fee > 0 ? ` · ${feeName(feeCfg(a.billing))} ${money(fee)} paid separately (not tuition)` : "") }));
  const { data: saved, error } = await db.from("payments").insert(ins).select();
  if (error) { if (/duplicate/i.test(error.message)) return new Response("already recorded"); console.error(error); return new Response("error", { status: 500 }); }
  if (pi.metadata?.source === "link") await db.from("payment_requests").update({ status: "paid", paid_at: new Date().toISOString(), stripe_pi: pi.id }).eq("id", Number(pi.metadata.request_id));
  // Official Receipt for the payment, with the account as it is now.
  try {
    const after = await account(s), number = await nextNumber("receipt");
    const data = { ...snapshot(after, "Stripe"), payment: { id: saved![0].id, amount, label: desc ?? rows.map(r => NAMES[r.stage as string]).join(" + "), method: onTerminal ? "Card on the office terminal" : "Card via Stripe", date: paidOn, ref: pi.latest_charge ?? pi.id, by: onTerminal ? (pi.metadata?.by || "Office terminal") : "Stripe (online payment)", ...(fee > 0 ? { fee, fee_label: feeCfg(after.billing).cards === "all" ? "Card merchant fee" : "Credit card surcharge", total: pi.amount_received / 100 } : {}) } };
    const { data: doc, error: de } = await db.from("billing_documents").insert({ kind: "receipt", number, student_id: s.id, payment_id: saved![0].id, amount, status: "issued", data, created_by: "Stripe" }).select().single();
    if (de) throw de;
    if (s.email) {
      try {
        await mailReceipt(s, doc, after.balance);
        await db.from("billing_documents").update({ sent_at: new Date().toISOString(), sent_to: s.email }).eq("id", doc.id);
      } catch (e) {
        console.error("receipt email", (e as Error).message);
        await db.from("activity_log").insert({ user_email: "Stripe", action: "Receipt email failed", student_id: s.id, student_name: `${s.last_name}, ${s.first_name}`, details: `${number}: ${(e as Error).message}`.slice(0, 300) });
      }
    }
  } catch (e) { console.error("receipt", e); }
  return new Response("ok");
}

// ---------------------------------------------------------------- receipt email (from the CAL ACE mailbox)
async function gmailToken() {
  const { data: rows } = await db.from("drive_connection").select("id, refresh_token, account_email, scopes");
  const c = (rows ?? []).find(r => r.id === 2) ?? (rows ?? []).find(r => r.id === 1 && String(r.scopes ?? "").includes("gmail.send"));
  if (!c?.refresh_token) return null;
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, refresh_token: c.refresh_token, grant_type: "refresh_token" }) });
  const j = await r.json(); if (!r.ok) console.error("gmail token", r.status, j?.error); return r.ok ? { value: j.access_token as string, account: c.account_email as string } : null;
}
const b64 = (s: string) => { const b = new TextEncoder().encode(s); let x = ""; for (const c of b) x += String.fromCharCode(c); return btoa(x); };
// The receipt PDF, drawn by the same code the tracker and the Student Portal use (billdocs.js, deployed next to this file).
let docsLib: { pdf: (d: unknown, cfg: unknown) => Promise<Uint8Array> } | null = null;
async function docPdf(doc: Record<string, any>) {
  if (!docsLib) {
    const lib = await import("npm:pdf-lib@1.17.1");
    (globalThis as any).window = globalThis; (globalThis as any).PDFLib = lib;
    await import("./billdocs.js");
    docsLib = (globalThis as any).CalaceDocs;
  }
  const { billing } = await settings(), d = billing.docs ?? {};
  return await docsLib!.pdf(doc, { logo_url: d.logo_url ?? null, letterhead_url: d.letterhead_url ?? null, base: "https://jpaulcorpuz-gif.github.io/calace-tracker/" });
}
const bytesB64 = (u: Uint8Array) => { let x = ""; for (let i = 0; i < u.length; i += 0x8000) x += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(x); };
// Email the Official Receipt (PDF attached) from the CAL ACE mailbox. Throws if it couldn't be sent.
async function mailReceipt(s: Record<string, any>, doc: Record<string, any>, balance: number) {
  const g = await gmailToken(); if (!g) throw new Error("No Gmail sending account is connected (or its sign-in expired).");
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;color:#1f2a3c"><p>Hi ${s.first_name},</p><p>Thank you! We received your card payment of <b>${money(Number(doc.amount))}</b>${doc.data?.payment?.fee > 0 ? ` (plus a ${money(Number(doc.data.payment.fee))} ${String(doc.data.payment.fee_label || "credit card surcharge").toLowerCase()}; ${money(Number(doc.data.payment.total))} charged in all)` : ""}.</p>
    <p>Your Official Receipt <b>${doc.number}</b> is attached.<br>Remaining balance: <b>${money(balance)}</b></p><p>You can also view it any time in your <a href="${PORTAL}">Student Portal</a> under Billing.</p><p>CAL ACE Nursing Academy</p></div>`;
  let pdf = ""; try { pdf = bytesB64(await docPdf(doc)).replace(/.{76}/g, "$&\r\n"); } catch (e) { console.error("receipt pdf", (e as Error).message); }
  const bd = "calace" + crypto.randomUUID().replace(/-/g, "");
  const raw = [`From: =?UTF-8?B?${b64("CAL ACE Nursing Academy")}?= <${g.account}>`, `To: ${s.email}`, `Subject: =?UTF-8?B?${b64(`Payment received: Official Receipt ${doc.number}`)}?=`, "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${bd}"`, "", `--${bd}`, "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "", b64(html),
    ...(pdf ? [`--${bd}`, `Content-Type: application/pdf; name="${doc.number}.pdf"`, `Content-Disposition: attachment; filename="${doc.number}.pdf"`, "Content-Transfer-Encoding: base64", "", pdf] : []), `--${bd}--`].join("\r\n");
  const enc = b64(raw).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const r = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", { method: "POST", headers: { Authorization: `Bearer ${g.value}`, "Content-Type": "application/json" }, body: JSON.stringify({ raw: enc }) });
  if (!r.ok) throw new Error(`Gmail refused the email (${r.status}): ${(await r.text()).slice(0, 160)}`);
}

// ---------------------------------------------------------------- the student's billing page
async function accountRoute(req: Request) {
  const s = await studentMe(req), a = await account(s), b = a.billing;
  const [{ data: docs }, { data: reqs }, { data: promos }, { data: refs }] = await Promise.all([
    db.from("billing_documents").select("id, kind, number, issue_date, due_date, amount, status, sent_at").eq("student_id", s.id).neq("status", "draft").order("id", { ascending: false }),
    db.from("payment_requests").select("token, amount, description, due_date, status, expires_at").eq("student_id", s.id).eq("status", "open").gt("expires_at", new Date().toISOString()),
    db.from("student_promotions").select("code, data, items, applied_at").eq("student_id", s.id).eq("status", "applied"),
    db.from("referrals").select("referrer_id, referred_id, amount, status").or(`referrer_id.eq.${s.id},referred_id.eq.${s.id}`).neq("status", "void")]);
  // Bring a Friend: only the friend's first name is shown to the student.
  const friendIds = (refs ?? []).map(r => r.referrer_id === s.id ? r.referred_id : r.referrer_id);
  const { data: friends } = friendIds.length ? await db.from("students").select("id, first_name").in("id", friendIds) : { data: [] };
  const fname = (id: string) => (friends ?? []).find(f => f.id === id)?.first_name ?? "your friend";
  return json(req, {
    tuition: a.tuition, charges: a.charges, reductions: a.reductions, credit: a.credit, paid: a.paid, balance: a.balance, pending: a.pays.filter(p => p.status === "pending").reduce((t, p) => t + Number(p.amount), 0),
    adjustments: a.adjs.map(x => ({ kind: x.kind, label: x.label, amount: Number(x.amount) })),
    promotions: (promos ?? []).map(p => ({ code: p.code, name: p.data?.name ?? "", items: (p.items ?? []).map((i: Record<string, string>) => ({ label: i.label, status: i.status })) })),
    referrals: (refs ?? []).map(r => ({ role: r.referrer_id === s.id ? "referrer" : "referred", friend: fname(r.referrer_id === s.id ? r.referred_id : r.referrer_id), amount: Number(r.amount), status: r.status })),
    schedule: a.sch.map(r => ({ key: r.k, label: r.label, amount: r.amount, paid: r.paid, open: r.open, due: r.due, status: r.status })),
    next: a.next ? { label: a.next.label, amount: a.next.open, due: a.next.due } : null,
    history: a.pays.filter(p => p.status !== "rejected").map(p => ({ date: p.paid_on || String(p.created_at).slice(0, 10), label: p.description || NAMES[p.stage], method: METHOD[p.method] ?? "", amount: Number(p.amount), status: p.status ?? "confirmed", ref: p.reference ?? "" })),
    documents: docs ?? [], links: (reqs ?? []).map(r => ({ url: PAY_PAGE + "?t=" + r.token, amount: Number(r.amount), description: r.description, due_date: r.due_date })),
    how: { card: !!STRIPE_KEY && (b.methods ?? {}).stripe !== false, publishable_key: b.stripe_pk ?? null, custom: b.allow_custom !== false, min_custom: Number(b.min_custom ?? 50),
      surcharge: feeCfg(b).on ? { rate: feeCfg(b).srate, fixed: feeCfg(b).sfixed, cap: 3, cards: feeCfg(b).cards } : null,
      zelle: (b.methods ?? {}).zelle !== false ? (b.zelle_email || "payment@calacenursingacademy.com") : null, cash_check: (b.methods ?? {}).cash !== false || (b.methods ?? {}).check !== false,
      office: b.office || "CAL ACE Nursing Academy, 1535 Landess Avenue, Unit 103, Milpitas, CA 95035", payee: b.check_payee || "" },
    student: { name: `${s.first_name} ${s.last_name}`, code: s.student_code ?? "" },
    refund: await refundInfo(s, a),
    seat: await seatInfo(s.id),
  });
}

// ---------------------------------------------------------------- refunds (part 5)
// Same calculation as CalaceDocs.refundCalc in assets/billdocs.js, in whole cents.
function refundCalc(p: Record<string, any>, x: { paid: number; prior: number; hours: number; afterDay1: boolean; supplies: string }) {
  const c = (v: unknown) => Math.round(Number(v || 0) * 100), rate = Number(p.rate ?? 11.24), hours = Math.max(0, Number(x.hours || 0));
  const training = Math.round(hours * c(rate)), registration = x.afterDay1 ? c(p.registration ?? 200) : 0, supplies = x.supplies === "used" ? c(p.supplies ?? 174) : 0;
  const settlement = c(x.paid) - training - registration - supplies;
  return { hours, rate, training: training / 100, registration: registration / 100, supplies: supplies / 100, settlement: settlement / 100, due: (settlement - c(x.prior)) / 100 };
}
function paidSplit(a: Awaited<ReturnType<typeof account>>) {
  const ok = a.pays.filter(p => (p.status ?? "confirmed") === "confirmed");
  return { paid: ok.filter(p => Number(p.amount) > 0).reduce((t, p) => t + Number(p.amount), 0), prior: -ok.filter(p => Number(p.amount) < 0).reduce((t, p) => t + Number(p.amount), 0) };
}
async function refundInfo(s: Record<string, any>, a: Awaited<ReturnType<typeof account>>) {
  const pol = a.billing.refund ?? {};
  const { data: reqs } = await db.from("refunds").select("id, kind, status, calculated, approved_amount, created_at, source").eq("student_id", s.id).order("id", { ascending: false });
  const { paid, prior } = paidSplit(a);
  return { enabled: pol.estimator !== false, policy: { hours: Number(pol.hours ?? 160), rate: Number(pol.rate ?? 11.24), registration: Number(pol.registration ?? 200), supplies: Number(pol.supplies ?? 174) },
    paid, prior, hours: s.verified_hours == null ? null : Number(s.verified_hours), start: a.c?.start_date ?? null,
    requests: (reqs ?? []).map(r => ({ id: r.id, status: r.status, kind: r.kind, calculated: r.calculated == null ? null : Number(r.calculated), approved: r.approved_amount == null ? null : Number(r.approved_amount), date: String(r.created_at).slice(0, 10), source: r.source })) };
}
// A student asks CAL ACE to review a refund. It only creates a record for staff: no withdrawal, refund, charge or cancelled installment.
async function refundRequest(req: Request) {
  const s = await studentMe(req), d = await req.json().catch(() => ({})), a = await account(s), pol = a.billing.refund ?? {};
  if (pol.estimator === false) throw new HttpError(409, "Refund review requests are turned off. Please contact the office.");
  const { data: open } = await db.from("refunds").select("id").eq("student_id", s.id).in("status", ["draft", "pending_review", "pending_approval", "approved", "processing"]).limit(1);
  if (open && open.length) throw new HttpError(409, "You already have a refund review in progress. CAL ACE will contact you.");
  const hours = Math.min(Number(pol.hours ?? 160) * 2, Math.max(0, Number(d.hours) || 0)), supplies = ["none", "returned", "used"].includes(d.supplies) ? d.supplies : "none";
  const { paid, prior } = paidSplit(a), r = refundCalc(pol, { paid, prior, hours, afterDay1: !!d.after_day1, supplies });
  const { data: row, error } = await db.from("refunds").insert({ student_id: s.id, kind: "withdrawal", status: "pending_review", source: "student", withdrawal_date: today(), after_day1: !!d.after_day1,
    hours, rate: r.rate, supplies, paid_total: paid, prior_refunds: prior, training_deduction: r.training, registration_deduction: r.registration, supplies_deduction: r.supplies,
    calculated: r.due, policy: pol, student_note: String(d.note ?? "").trim().slice(0, 500) || null, created_by: `Student: ${s.email}` }).select("id, status").single();
  if (error) throw new HttpError(500, "We couldn't send your request. Please try again.");
  return json(req, { ok: true, id: row.id });
}
// Staff who can approve refunds: send an approved refund back to the original card through Stripe, and record it.
async function refundStripe(req: Request) {
  const email = await emailFrom(req);
  const { data: st } = await db.from("staff").select("email, full_name, role, active, permissions").eq("email", email).maybeSingle();
  const perms = (st?.permissions ?? {}) as Record<string, unknown>;
  if (!st?.active || (st.role !== "admin" && !(perms.approve_refunds === true && Number(perms.payments ?? 0) >= 2))) throw new HttpError(403, "Only staff who can approve refunds can send a card refund.");
  const d = await req.json().catch(() => ({}));
  const { data: r } = await db.from("refunds").select("*").eq("id", Number(d.refund_id)).maybeSingle();
  if (!r) throw new HttpError(404, "Refund not found.");
  if (r.status !== "approved") throw new HttpError(409, "Only an approved refund can be sent.");
  const amount = Number(r.approved_amount ?? r.calculated); if (!(amount > 0)) throw new HttpError(400, "There's nothing to refund.");
  const { data: orig } = await db.from("payments").select("*").eq("id", Number(d.payment_id ?? r.payment_id)).eq("student_id", r.student_id).maybeSingle();
  const pi = String(orig?.stripe_event_id || orig?.reference || "").match(/pi_[A-Za-z0-9]+/)?.[0];
  if (!orig || !pi) throw new HttpError(400, "Choose a card payment made through Stripe to refund to.");
  // One card charge can be split across several payment lines (registration, balance, installments: pi_x, pi_x:1, pi_x:2…),
  // so what can go back to the card is the whole charge, less earlier refunds to it.
  const { data: lines } = await db.from("payments").select("amount").eq("student_id", r.student_id).eq("status", "confirmed").gt("amount", 0).like("stripe_event_id", `${pi}%`);
  const charged = (lines ?? []).reduce((t, p) => t + Number(p.amount), 0) || Number(orig.amount);
  const { data: earlier } = await db.from("payments").select("amount").eq("student_id", r.student_id).eq("method", "stripe").lt("amount", 0).like("note", `%${pi}%`);
  const left = charged - (earlier ?? []).reduce((t, p) => t - Number(p.amount), 0);
  if (cents(amount) > cents(left)) throw new HttpError(400, `That card payment only has ${money(Math.max(0, left))} left to refund. Refund the rest another way.`);
  await db.from("refunds").update({ status: "processing", method: "stripe", payment_id: orig.id }).eq("id", r.id);
  let re;
  try { re = await stripe("refunds", { payment_intent: pi, amount: String(cents(amount)), "metadata[refund_id]": String(r.id), "metadata[student_id]": r.student_id }, `refund-${r.id}-${cents(amount)}`); }
  catch (e) { await db.from("refunds").update({ status: "failed", note: (e as Error).message }).eq("id", r.id); throw e; }
  const { data: pay, error } = await db.from("payments").insert({ student_id: r.student_id, stage: orig.stage, amount: -amount, method: "stripe", paid_on: today(), source: "stripe", status: "confirmed",
    stripe_event_id: `re:${re.id}`, reference: re.id, description: "Refund", note: `Refund to card (${pi})`, verified_by: st.full_name || email, verified_at: new Date().toISOString(), created_by: email }).select().single();
  if (error) { console.error(error); throw new HttpError(500, "Stripe sent the refund, but it couldn't be recorded. Record it by hand with reference " + re.id + "."); }
  const { data: done } = await db.from("refunds").update({ status: "refunded", refund_payment_id: pay.id, stripe_refund_id: re.id, reference: re.id, processed_by: email, processed_at: new Date().toISOString() }).eq("id", r.id).select().single();
  return json(req, { refund: done, payment: pay, stripe_status: re.status });
}
// ---------------------------------------------------------------- office terminal (part 6)
// Stripe Terminal, server-driven: staff choose the student and amount in the tracker, the amount appears on the reader,
// the student taps or inserts the card. The payment is recorded by the webhook (payment_intent.succeeded) like any card payment.
const isTerminal = (pi: Record<string, any>) => pi?.metadata?.source === "terminal" || (pi?.payment_method_types ?? []).includes("card_present");
async function addUnmatched(pi: Record<string, any>) {
  const { error } = await db.from("unmatched_transactions").upsert({ provider: "stripe", external_id: pi.id, amount: Number(pi.amount_received || pi.amount) / 100,
    paid_at: new Date(Number(pi.created) * 1000).toISOString(), description: pi.description || (isTerminal(pi) ? "Office terminal payment" : "Stripe payment"),
    suggested_student_id: pi.metadata?.student_id || null, raw: { status: pi.status, terminal: isTerminal(pi), charge: pi.latest_charge ?? null, receipt_email: pi.receipt_email ?? null }, created_by: "Stripe" },
    { onConflict: "provider,external_id", ignoreDuplicates: true });
  if (error) console.error("unmatched", error.message);
}
async function terminalCfg() {
  const { billing } = await settings(), t = (billing.terminal ?? {}) as Record<string, string>;
  if ((billing.methods ?? {}).terminal === false) throw new HttpError(409, "The office terminal is turned off under Billing & Payments → Settings.");
  if ((t.provider || "stripe") !== "stripe") throw new HttpError(409, "The tracker can only send amounts to Stripe Terminal readers. Take the payment on the device, then use Record Payment → Office terminal.");
  if (!t.reader_id) throw new HttpError(409, "Add the terminal's reader ID under Billing & Payments → Settings → Office terminal.");
  return t;
}
async function terminalCharge(req: Request) {
  const me = await staffMe(req), d = await req.json().catch(() => ({})), t = await terminalCfg();
  const { data: s } = await db.from("students").select("*").eq("id", d.student_id).maybeSingle();
  if (!s) throw new HttpError(404, "Student not found.");
  const a = await account(s), amount = Math.round(Number(d.amount) * 100) / 100; checkAmount(a, amount);
  const desc = String(d.description ?? "").trim().slice(0, 120) || "Payment toward balance";
  const pi = await stripe("payment_intents", { amount: String(cents(amount)), currency: "usd", "payment_method_types[]": "card_present", capture_method: "automatic",
    description: `CAL ACE: ${desc} (${s.first_name} ${s.last_name})`, "metadata[student_id]": s.id, "metadata[student]": `${s.first_name} ${s.last_name}`, "metadata[code]": s.student_code ?? "",
    "metadata[source]": "terminal", "metadata[stages]": Array.isArray(d.stages) ? d.stages.join(",") : "", "metadata[by]": me.name }, `term-${s.id}-${cents(amount)}-${Math.floor(Date.now() / 60000)}`);
  const rd = await stripe(`terminal/readers/${encodeURIComponent(t.reader_id)}/process_payment_intent`, { payment_intent: pi.id });
  await db.from("activity_log").insert({ user_email: me.email, action: "Sent to office terminal", student_id: s.id, student_name: `${s.last_name}, ${s.first_name}`, details: `${money(amount)} · ${desc}` });
  return json(req, { pi: pi.id, reader: rd.action?.status ?? null, sandbox: STRIPE_KEY.startsWith("sk_test") });
}
async function terminalStatus(req: Request) {
  await staffMe(req);
  const id = new URL(req.url).searchParams.get("pi") ?? ""; if (!/^pi_[A-Za-z0-9]+$/.test(id)) throw new HttpError(400, "Missing payment.");
  const pi = await stripe(`payment_intents/${id}`);
  const { data: rec } = await db.from("payments").select("id").like("stripe_event_id", id + "%").limit(1);
  return json(req, { status: pi.status, error: pi.last_payment_error?.message ?? null, recorded: !!(rec && rec.length) });
}
async function terminalCancel(req: Request) {
  await staffMe(req); const t = await terminalCfg(), d = await req.json().catch(() => ({}));
  try { await stripe(`terminal/readers/${encodeURIComponent(t.reader_id)}/cancel_action`, {}); } catch (_) { /* nothing on the reader */ }
  if (/^pi_[A-Za-z0-9]+$/.test(String(d.pi ?? ""))) { try { await stripe(`payment_intents/${d.pi}/cancel`, {}); } catch (_) { /* already finished */ } }
  return json(req, { ok: true });
}
async function terminalTest(req: Request) {
  await staffMe(req); const t = await terminalCfg();
  const r = await stripe(`terminal/readers/${encodeURIComponent(t.reader_id)}`);
  return json(req, { label: r.label ?? null, device: r.device_type ?? null, status: r.status ?? null, serial: r.serial_number ?? null, sandbox: STRIPE_KEY.startsWith("sk_test"), simulated: String(r.device_type ?? "").startsWith("simulated") });
}
// Sandbox only: make a simulated reader "tap" a test card, to try the whole flow without hardware.
async function terminalSimulate(req: Request) {
  await staffMe(req); const t = await terminalCfg();
  if (!STRIPE_KEY.startsWith("sk_test")) throw new HttpError(409, "Simulated taps only work in the Stripe Sandbox.");
  await stripe(`test_helpers/terminal/readers/${encodeURIComponent(t.reader_id)}/present_payment_method`, {});
  return json(req, { ok: true });
}
// Card payments in Stripe from the last 30 days that aren't in the ledger yet (taken directly on the terminal, or a missed webhook).
async function unmatchedImport(req: Request) {
  await staffMe(req);
  const since = Math.floor(Date.now() / 1000) - 30 * 86400;
  let after = "", checked = 0, added = 0;
  for (let page = 0; page < 5; page++) {
    const list = await stripe(`payment_intents?limit=100&created[gte]=${since}${after ? "&starting_after=" + after : ""}`);
    const ok = (list.data ?? []).filter((p: Record<string, any>) => p.status === "succeeded");
    checked += ok.length;
    if (ok.length) {
      const ids = ok.map((p: Record<string, any>) => p.id);
      const [{ data: byEvent }, { data: byRef }, { data: have }] = await Promise.all([
        db.from("payments").select("stripe_event_id").in("stripe_event_id", ids), db.from("payments").select("reference").in("reference", ids),
        db.from("unmatched_transactions").select("external_id").eq("provider", "stripe").in("external_id", ids)]);
      const known = new Set([...(byEvent ?? []).map(x => x.stripe_event_id), ...(byRef ?? []).map(x => x.reference), ...(have ?? []).map(x => x.external_id)]);
      for (const p of ok) if (!known.has(p.id)) { await addUnmatched(p); added++; }
    }
    if (!list.has_more) break; after = list.data[list.data.length - 1].id;
  }
  return json(req, { checked, added });
}

// ---------------------------------------------------------------- payment reminders (part 6)
// Runs every morning (pg_cron → this route with the job token), or from the tracker (admins) as a preview or "send now".
// One reminder per installment, due date, timing and channel, ever (billing_reminders is unique on those).
const QUO_KEY = Deno.env.get("QUO_API_KEY") ?? "";
const e164 = (p: unknown) => { const d = String(p ?? "").replace(/\D/g, ""); return d.length === 10 ? "+1" + d : d.length === 11 && d[0] === "1" ? "+" + d : ""; };
async function everyRow(table: string, select: string, filter?: (q: any) => any) {
  const out: any[] = [];
  for (let from = 0; from < 50000; from += 1000) {
    let q = db.from(table).select(select).order("id").range(from, from + 999); if (filter) q = filter(q);
    const { data, error } = await q; if (error) { console.error(table, error.message); break; }
    out.push(...(data ?? [])); if (!data || data.length < 1000) break;
  }
  return out;
}
async function gmailSend(to: string, subject: string, html: string) {
  const g = await gmailToken(); if (!g) throw new Error("No Gmail sending account is connected.");
  const raw = [`From: =?UTF-8?B?${b64("CAL ACE Nursing Academy")}?= <${g.account}>`, `To: ${to}`, `Subject: =?UTF-8?B?${b64(subject)}?=`, "MIME-Version: 1.0",
    "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "", b64(html).replace(/.{76}/g, "$&\r\n")].join("\r\n");
  const r = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", { method: "POST", headers: { Authorization: `Bearer ${g.value}`, "Content-Type": "application/json" },
    body: JSON.stringify({ raw: b64(raw).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") }) });
  if (!r.ok) throw new Error("Gmail " + r.status);
}
async function quoSend(s: Record<string, any>, text: string) {
  if (!QUO_KEY) throw new Error("Quo isn't connected.");
  const { data: q } = await db.from("settings").select("value").eq("key", "quo").maybeSingle(), from = (q?.value ?? {}).phone_number_id, to = e164(s.phone);
  if (!from) throw new Error("No Quo number chosen."); if (!to) throw new Error("No phone number.");
  const r = await fetch("https://api.quo.com/messages", { method: "POST", headers: { Authorization: QUO_KEY, "Quo-Api-Version": "2026-03-30", "Content-Type": "application/json" }, body: JSON.stringify({ content: text, from, to: [to] }) });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error("Quo " + r.status);
  const m = j.data ?? {};
  await db.from("comm_events").upsert({ source: "quo", kind: "sms", direction: "outgoing", external_id: m.id, phone: to, student_id: s.id, who: `${s.first_name} ${s.last_name}`, preview: text.slice(0, 300),
    status: m.status, occurred_at: m.createdAt ?? new Date().toISOString(), read_at: new Date().toISOString(), read_by: "reminders", data: { by: "Payment reminder" } }, { onConflict: "external_id" });
}
const longDate = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });
const dayDiff = (a: string, b: string) => Math.round((Date.parse(a + "T12:00:00Z") - Date.parse(b + "T12:00:00Z")) / 86400000);
function reminderText(s: Record<string, any>, r: { label: string; open: number; due: string }, off: number) {
  const when = off < 0 ? `is due ${longDate(r.due)}` : off === 0 ? `is due today (${longDate(r.due)})` : `was due ${longDate(r.due)} and is now past due`;
  return `Hi ${s.first_name}, this is CAL ACE Nursing Academy. Your ${r.label.toLowerCase()} of ${money(r.open)} ${when}. You can pay in your Student Portal: ${PORTAL} (Billing). Already paid? Thank you, please ignore this message.`;
}
// Reminder emails use the templates staff edit in Email Templates. If one is missing or blank, the standard wording is sent.
type Tpl = { auto_key: string; subject: string | null; body_html: string | null; auto_on: boolean };
const reminderKey = (off: number) => off < 0 ? "pay_reminder_before" : off === 0 ? "pay_reminder_today" : "pay_reminder_past";
function reminderEmail(t: Tpl | undefined, s: Record<string, any>, r: { label: string; open: number; due: string }, off: number) {
  const h = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
  const v: Record<string, string> = { first_name: s.first_name ?? "", last_name: s.last_name ?? "", full_name: [s.first_name, s.last_name].filter(Boolean).join(" "), installment: r.label, amount: money(r.open), due_date: longDate(r.due) };
  // In the message the installment reads as part of a sentence ("your registration of $200.00"); unknown fields become empty.
  const fill = (x: string, html: boolean) => x.replace(/\{(\w+)\}/g, (_m, k) => html ? h(k === "installment" ? v[k].toLowerCase() : v[k]) : v[k] ?? "");
  const body = t?.body_html ?? "", written = /<img/i.test(body) || !!body.replace(/<[^>]+>|&nbsp;/g, "").trim();
  return {
    subject: t?.subject?.trim() ? fill(t.subject, false).replace(/\s+/g, " ").trim() : off > 0 ? `Past due: ${r.label} - CAL ACE Nursing Academy` : `Payment reminder: ${r.label} due ${longDate(r.due)}`,
    html: `<div style="font-family:Arial,sans-serif;font-size:15px;color:#1f2a3c">${written ? fill(body, true) : `<p>${h(reminderText(s, r, off)).replace(PORTAL, `<a href="${PORTAL}">${PORTAL}</a>`)}</p><p>CAL ACE Nursing Academy<br>(408) 256-1347</p>`}</div>`,
  };
}
async function remindersRun(req: Request) {
  const tok = req.headers.get("x-job-token"), d = await req.json().catch(() => ({}));
  let dry = false, by = "Automatic reminders";
  if (tok) { const { data: ok } = await db.rpc("billing_job_ok", { p_token: tok }); if (!ok) throw new HttpError(401, "Not allowed."); }
  else { const me = await staffMe(req); dry = d.send !== true; if (!dry && !me.admin) throw new HttpError(403, "Only admins can send reminders by hand."); by = me.email; }
  const { plans, billing } = await settings(), R = (billing.reminders ?? {}) as Record<string, any>;
  if (tok && !R.enabled) return json(req, { skipped: "Reminders are turned off." });
  const offsets: number[] = (R.offsets ?? [-7, -3, 0, 3]).map(Number), t = today();
  const [studs, cohorts, pays, adjs] = await Promise.all([
    everyRow("students", "*", q => q.not("withdrawn", "is", true).not("dropped", "is", true)),
    everyRow("cohorts", "id, start_date, weekday_end, weekend_end"),
    everyRow("payments", "id, student_id, stage, amount, method, paid_on, created_at, status, reference, description, stripe_event_id, verified_by, created_by"),
    everyRow("billing_adjustments", "id, student_id, kind, label, amount, due_date, created_at", q => q.eq("status", "active"))]);
  const cById = new Map(cohorts.map(c => [c.id, c])), pBy = new Map<string, Pay[]>(), aBy = new Map<string, Adj[]>();
  for (const p of pays) { if (!pBy.has(p.student_id)) pBy.set(p.student_id, []); pBy.get(p.student_id)!.push(p); }
  for (const a of adjs) { if (!aBy.has(a.student_id)) aBy.set(a.student_id, []); aBy.get(a.student_id)!.push(a); }
  const due: { s: Record<string, any>; r: { k: string; label: string; open: number; due: string }; off: number }[] = [];
  for (const s of studs) {
    const a = computeAccount(s, cById.get(s.cohort_id) ?? null, pBy.get(s.id) ?? [], aBy.get(s.id) ?? [], plans, billing);
    if (a.balance <= 0) continue;
    for (const r of a.sch) { if (r.open <= 0 || !r.due || r.status === "pending") continue; const off = dayDiff(t, r.due); if (offsets.includes(off)) due.push({ s, r: { k: r.k, label: r.label, open: r.open, due: r.due }, off }); }
  }
  const { data: tplRows } = await db.from("email_templates").select("auto_key, subject, body_html, auto_on").in("auto_key", ["pay_reminder_before", "pay_reminder_today", "pay_reminder_past"]);
  const tpls = new Map((tplRows ?? []).map(x => [x.auto_key as string, x as Tpl]));
  // Each reminder email can be switched off in Email Templates; texts follow only the billing setting.
  const channels = (s: Record<string, any>, off: number) => [...(R.email !== false && s.email && tpls.get(reminderKey(off))?.auto_on !== false ? ["email"] : []), ...(R.sms && QUO_KEY && e164(s.phone) ? ["sms"] : [])];
  if (dry) return json(req, { date: t, enabled: !!R.enabled, preview: due.slice(0, 300).map(x => ({ student_id: x.s.id, name: `${x.s.last_name}, ${x.s.first_name}`, label: x.r.label, amount: x.r.open, due: x.r.due, offset: x.off, channels: channels(x.s, x.off) })), total: due.length });
  let sent = 0, failed = 0;
  for (const x of due.slice(0, 300)) for (const ch of channels(x.s, x.off)) {
    const { data: row, error } = await db.from("billing_reminders").insert({ student_id: x.s.id, stage: x.r.k, due_date: x.r.due, offset_days: x.off, channel: ch, amount: x.r.open }).select("id").maybeSingle();
    if (error || !row) continue;   // already sent for this installment, date, timing and channel
    try {
      if (ch === "email") { const m = reminderEmail(tpls.get(reminderKey(x.off)), x.s, x.r, x.off); await gmailSend(x.s.email, m.subject, m.html); }
      else await quoSend(x.s, reminderText(x.s, x.r, x.off));
      sent++;
    } catch (e) { failed++; await db.from("billing_reminders").update({ status: "failed", detail: String((e as Error).message).slice(0, 200) }).eq("id", row.id); }
  }
  if (sent || failed) await db.from("activity_log").insert({ user_email: by, action: "Payment reminders sent", details: `${sent} sent${failed ? `, ${failed} failed` : ""} (${t})` });
  return json(req, { date: t, sent, failed, total: due.length });
}
async function docRoute(req: Request) {
  const s = await studentMe(req), id = Number(new URL(req.url).searchParams.get("id"));
  const { data: d } = await db.from("billing_documents").select("*").eq("id", id).eq("student_id", s.id).maybeSingle();
  if (!d) throw new HttpError(404, "Document not found.");
  const { billing } = await settings();
  return json(req, { doc: d, docs_cfg: { logo_url: billing.docs?.logo_url ?? null, letterhead_url: billing.docs?.letterhead_url ?? null } });
}
async function config(req: Request) {
  const { billing } = await settings();
  return json(req, { publishable_key: billing.stripe_pk ?? null, card: !!STRIPE_KEY && (billing.methods ?? {}).stripe !== false,
    mode: String(billing.stripe_pk ?? "").startsWith("pk_live") ? "live" : "sandbox", webhook: !!STRIPE_WHSEC, server_mode: STRIPE_KEY.startsWith("sk_live") ? "live" : STRIPE_KEY ? "sandbox" : null });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  const route = new URL(req.url).pathname.split("/").filter(Boolean).pop();
  try {
    if (route === "webhook" && req.method === "POST") return await webhook(req);
    if (req.method === "GET") switch (route) {
      case "config": return await config(req);
      case "account": return await accountRoute(req);
      case "doc": return await docRoute(req);
      case "link": return await linkInfo(req);
      case "terminal-status": return await terminalStatus(req);
    }
    if (req.method === "POST") switch (route) {
      case "intent": return await intent(req);
      case "quote": return await quote(req);
      case "link-intent": return await linkIntent(req);
      case "seat-choose": return await seatChoose(req);
      case "request": return await request(req);
      case "cancel-request": return await cancelRequest(req);
      case "ceu-request": return await ceuRequest(req);
      case "ceu-sent": return await ceuSent(req);
      case "ceu-cancel": return await ceuCancel(req);
      case "refund-request": return await refundRequest(req);
      case "refund-stripe": return await refundStripe(req);
      case "terminal-charge": return await terminalCharge(req);
      case "terminal-cancel": return await terminalCancel(req);
      case "terminal-test": return await terminalTest(req);
      case "terminal-simulate": return await terminalSimulate(req);
      case "unmatched-import": return await unmatchedImport(req);
      case "reminders-run": return await remindersRun(req);
    }
    return json(req, { error: "Not found" }, 404);
  } catch (e) {
    const st = e instanceof HttpError ? e.status : 500;
    if (!(e instanceof HttpError)) console.error(e);
    return json(req, { error: e instanceof HttpError ? e.message : "Something went wrong. Please try again." }, st);
  }
});
