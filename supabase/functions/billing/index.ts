// CAL ACE: Billing & Payments on the server. Online card payments (Stripe Payment Element), payment links, and the
// Stripe webhook that records confirmed payments in the shared ledger.
//
// Student (Student Portal sign-in)
//   GET  account                     tuition, schedule with due dates, payments, documents, open payment links, how to pay, refund estimator data
//   POST intent  { option: "next" | "full" | "custom", amount? }   a Stripe PaymentIntent for the student's own balance
//   GET  doc?id=                     one of the student's own invoices / receipts / statements (snapshot to draw the PDF)
//   POST refund-request { hours, after_day1, supplies, note }   ask CAL ACE to review a refund (changes nothing else)
// Anyone with the link
//   GET  link?t=                     what a payment link is for (first name, amount, description)
//   POST link-intent { t }           a PaymentIntent for that link
// Staff
//   POST request { student_id, amount, description, stages, due_date, invoice_id }  create a payment link
//   POST cancel-request { id }
//   POST refund-stripe { refund_id, payment_id }   send an approved refund back to the original card (approvers only)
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
const ALLOWED_ORIGINS = ["https://jpaulcorpuz-gif.github.io", "http://localhost:5173"];
const PORTAL = "https://jpaulcorpuz-gif.github.io/student/";
const PAY_PAGE = "https://jpaulcorpuz-gif.github.io/student/pay/";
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
const METHOD: Record<string, string> = { stripe: "Card via Stripe", zelle: "Zelle", cash: "Cash", check: "Check", terminal: "Terminal" };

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
  return { email, name: st.full_name || email };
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
  const adjs = (adj ?? []) as { kind: string; label: string; amount: number; due_date: string | null; created_at: string }[];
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
async function createIntent(s: Record<string, any>, amount: number, description: string, meta: Record<string, string>, idem: string) {
  const pi = await stripe("payment_intents", {
    amount: String(cents(amount)), currency: "usd", "automatic_payment_methods[enabled]": "true", description: `CAL ACE: ${description} (${s.first_name} ${s.last_name})`,
    ...(s.email ? { receipt_email: s.email } : {}), "metadata[student_id]": s.id, "metadata[student]": `${s.first_name} ${s.last_name}`, "metadata[code]": s.student_code ?? "", ...Object.fromEntries(Object.entries(meta).map(([k, v]) => [`metadata[${k}]`, v])),
  }, idem);
  return { client_secret: pi.client_secret, amount, id: pi.id };
}
function checkAmount(a: Awaited<ReturnType<typeof account>>, amount: number) {
  if (!(amount > 0)) throw new HttpError(400, "Enter an amount.");
  if (a.balance <= 0) throw new HttpError(400, "There's nothing left to pay on this account.");
  if (cents(amount) > cents(a.balance)) throw new HttpError(400, `That's more than the balance of ${money(a.balance)}.`);
}
async function intent(req: Request) {
  const s = await studentMe(req), d = await req.json().catch(() => ({})), a = await account(s);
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
  const idem = `stu-${s.id}-${cents(amount)}-${d.option ?? "next"}-${a.pays.length}-${today()}`;
  return json(req, await createIntent(s, amount, desc, { source: "portal", option: String(d.option ?? "next") }, idem));
}
async function linkInfo(req: Request) {
  const t = new URL(req.url).searchParams.get("t") ?? "";
  const { data: r } = await db.from("payment_requests").select("*").eq("token", t).maybeSingle();
  if (!r) throw new HttpError(404, "This payment link isn't valid. Ask CAL ACE for a new one.");
  const { data: s } = await db.from("students").select("first_name, last_name, student_code").eq("id", r.student_id).maybeSingle();
  return json(req, { status: r.status === "open" && new Date(r.expires_at) < new Date() ? "expired" : r.status, amount: Number(r.amount), description: r.description, due_date: r.due_date,
    first_name: s?.first_name ?? "", code: s?.student_code ?? "", paid_at: r.paid_at });
}
async function linkIntent(req: Request) {
  const d = await req.json().catch(() => ({}));
  const { data: r } = await db.from("payment_requests").select("*").eq("token", String(d.t ?? "")).maybeSingle();
  if (!r) throw new HttpError(404, "This payment link isn't valid. Ask CAL ACE for a new one.");
  if (r.status === "paid") throw new HttpError(409, "This link has already been paid. Thank you!");
  if (r.status !== "open" || new Date(r.expires_at) < new Date()) throw new HttpError(409, "This payment link has expired. Ask CAL ACE for a new one.");
  const { data: s } = await db.from("students").select("*").eq("id", r.student_id).maybeSingle();
  if (!s) throw new HttpError(404, "This payment link isn't valid.");
  const a = await account(s); checkAmount(a, Number(r.amount));
  return json(req, await createIntent(s, Number(r.amount), r.description, { source: "link", request_id: String(r.id), stages: (r.stages ?? []).join(",") }, `link-${r.id}-${cents(Number(r.amount))}`));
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
  if (!sid) return new Response("not a CAL ACE student payment");
  const { data: done } = await db.from("payments").select("id").like("stripe_event_id", pi.id + "%").limit(1);
  if (done && done.length) return new Response("already recorded");   // Stripe retries: never record twice
  const { data: s } = await db.from("students").select("*").eq("id", sid).maybeSingle();
  if (!s) return new Response("student gone");
  const a = await account(s), amount = pi.amount_received / 100, paidOn = today();
  // Split the payment over the open installments: the link's installments first, then in order.
  const first = String(pi.metadata?.stages ?? "").split(",").filter(Boolean);
  const order = [...a.sch.filter(r => first.includes(r.k)), ...a.sch.filter(r => !first.includes(r.k))];
  let left = cents(amount); const rows: Record<string, unknown>[] = [];
  for (const r of order) { if (left <= 0) break; const take = Math.min(left, cents(r.open)); if (take <= 0) continue; rows.push({ stage: r.k, amount: take / 100 }); left -= take; }
  if (left > 0) rows.push({ stage: (order[order.length - 1] ?? { k: "final" }).k, amount: left / 100 });   // overpayment stays visible on the last installment
  const desc = pi.metadata?.source === "link" ? (await db.from("payment_requests").select("description").eq("id", Number(pi.metadata.request_id)).maybeSingle()).data?.description : null;
  const ins = rows.map((r, i) => ({ student_id: s.id, stage: r.stage, amount: r.amount, method: "stripe", paid_on: paidOn, source: "stripe", status: "confirmed",
    stripe_event_id: i === 0 ? pi.id : `${pi.id}:${i}`, reference: pi.latest_charge ?? pi.id, description: desc ?? NAMES[r.stage as string], verified_by: "Stripe", verified_at: new Date().toISOString(),
    note: pi.metadata?.source === "link" ? "Paid with a payment link" : "Paid in the Student Portal" }));
  const { data: saved, error } = await db.from("payments").insert(ins).select();
  if (error) { if (/duplicate/i.test(error.message)) return new Response("already recorded"); console.error(error); return new Response("error", { status: 500 }); }
  if (pi.metadata?.source === "link") await db.from("payment_requests").update({ status: "paid", paid_at: new Date().toISOString(), stripe_pi: pi.id }).eq("id", Number(pi.metadata.request_id));
  // Official Receipt for the payment, with the account as it is now.
  try {
    const after = await account(s), number = await nextNumber("receipt");
    const data = { ...snapshot(after, "Stripe"), payment: { id: saved![0].id, amount, label: desc ?? rows.map(r => NAMES[r.stage as string]).join(" + "), method: "Card via Stripe", date: paidOn, ref: pi.latest_charge ?? pi.id, by: "Stripe (online payment)" } };
    await db.from("billing_documents").insert({ kind: "receipt", number, student_id: s.id, payment_id: saved![0].id, amount, status: "issued", data, created_by: "Stripe" });
    if (s.email) await mailReceipt(s, number, amount, after.balance);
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
  const j = await r.json(); return r.ok ? { value: j.access_token as string, account: c.account_email as string } : null;
}
const b64 = (s: string) => { const b = new TextEncoder().encode(s); let x = ""; for (const c of b) x += String.fromCharCode(c); return btoa(x); };
async function mailReceipt(s: Record<string, any>, number: string, amount: number, balance: number) {
  const g = await gmailToken(); if (!g) return;
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;color:#1f2a3c"><p>Hi ${s.first_name},</p><p>Thank you! We received your card payment of <b>${money(amount)}</b>.</p>
    <p>Official Receipt: <b>${number}</b><br>Remaining balance: <b>${money(balance)}</b></p><p>You can view and download your receipt in your <a href="${PORTAL}">Student Portal</a> under Billing.</p><p>CAL ACE Nursing Academy</p></div>`;
  const raw = [`From: =?UTF-8?B?${b64("CAL ACE Nursing Academy")}?= <${g.account}>`, `To: ${s.email}`, `Subject: =?UTF-8?B?${b64(`Payment received: Official Receipt ${number}`)}?=`, "MIME-Version: 1.0",
    "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "", b64(html)].join("\r\n");
  const enc = b64(raw).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", { method: "POST", headers: { Authorization: `Bearer ${g.value}`, "Content-Type": "application/json" }, body: JSON.stringify({ raw: enc }) });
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
      zelle: (b.methods ?? {}).zelle !== false ? (b.zelle_email || "payment@calacenursingacademy.com") : null, cash_check: (b.methods ?? {}).cash !== false || (b.methods ?? {}).check !== false,
      office: b.office || "CAL ACE Nursing Academy, 1535 Landess Avenue, Unit 103, Milpitas, CA 95035", payee: b.check_payee || "" },
    student: { name: `${s.first_name} ${s.last_name}`, code: s.student_code ?? "" },
    refund: await refundInfo(s, a),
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
  const { data: earlier } = await db.from("payments").select("amount").eq("student_id", r.student_id).eq("method", "stripe").lt("amount", 0).like("note", `%${pi}%`);
  const left = Number(orig.amount) - (earlier ?? []).reduce((t, p) => t - Number(p.amount), 0);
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
    }
    if (req.method === "POST") switch (route) {
      case "intent": return await intent(req);
      case "link-intent": return await linkIntent(req);
      case "request": return await request(req);
      case "cancel-request": return await cancelRequest(req);
      case "refund-request": return await refundRequest(req);
      case "refund-stripe": return await refundStripe(req);
    }
    return json(req, { error: "Not found" }, 404);
  } catch (e) {
    const st = e instanceof HttpError ? e.status : 500;
    if (!(e instanceof HttpError)) console.error(e);
    return json(req, { error: e instanceof HttpError ? e.message : "Something went wrong. Please try again." }, st);
  }
});
