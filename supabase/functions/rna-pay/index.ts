// CAL ACE: RNA / HHA registration fee by card, recorded in strmera.
//
// The rna function's pay link (settings "rna"/"hha" -> stripe_link) points here, so the registration page button and the
// confirmation email both open:
//   GET  pay/rna|hha?prefilled_email=   Stripe Checkout for the fee, tied to that email's latest RNA/HHA sign-up
//   GET  paid?session_id=               Stripe sends the student back here: ticks "Registration $50" on the sign-up
//   POST sync  (x-job-token)            every 30 minutes: records paid checkouts whose student closed the tab first
// Card details go straight to Stripe; CAL ACE never sees them.

import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const db = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const STRIPE_KEY = Deno.env.get("STRIPE_SECRET_KEY") ?? "";
const FN_URL = SUPABASE_URL + "/functions/v1/rna-pay";
type Prog = "rna" | "hha";
const LABEL: Record<Prog, string> = { rna: "RNA", hha: "HHA" };
const PAGE: Record<Prog, string> = { rna: "https://register.calacenursingacademy.com/rna/", hha: "https://register.calacenursingacademy.com/hha/" };
const OLD_LINK = "https://buy.stripe.com/8wM8xK6XvcYX8WkdQZ";
const progOf = (v: unknown): Prog => String(v ?? "").toLowerCase() === "hha" ? "hha" : "rna";
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const mdy = (iso: string) => { const [y, m, d] = iso.split("-").map(Number); return `${m}/${d}/${y}`; };
const isTrue = (v: unknown) => /^true$/i.test(String(v ?? ""));
const go = (url: string) => new Response(null, { status: 303, headers: { Location: url } });
const back = (p: Prog, q: string) => go(`${PAGE[p]}?${q}#register`);
const err = (p: Prog, m: string) => back(p, "payerr=" + encodeURIComponent(m));

async function stripe(path: string, body?: Record<string, string>) {
  const r = await fetch("https://api.stripe.com/v1/" + path, { method: body ? "POST" : "GET",
    headers: { Authorization: `Bearer ${STRIPE_KEY}`, ...(body ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) }, body: body ? new URLSearchParams(body) : undefined });
  const j = await r.json(); if (!r.ok) { console.error("stripe", path.split("?")[0], r.status, j?.error?.message); throw new Error(j?.error?.message || "Stripe " + r.status); }
  return j;
}

async function pay(p: Prog, email: string) {
  if (!STRIPE_KEY) return go(`${OLD_LINK}?prefilled_email=${encodeURIComponent(email)}`);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return err(p, "Please register first, then pay from the confirmation screen or email.");
  const { data: rows } = await db.from("rna_hha_registrations").select("id, full_name, email, data").eq("program", LABEL[p]).ilike("email", email).order("id", { ascending: false }).limit(5);
  const list = (rows ?? []) as { id: number; full_name: string; email: string; data: Record<string, string> }[];
  const row = list.find(r => !isTrue(r.data?.["Registration $50"]) && !isTrue(r.data?.Complete)) ?? null;
  if (!row) return list.length ? back(p, "paid=1") : err(p, `We couldn't find an ${LABEL[p]} registration for ${email}. Please register first, or call (408) 256-1347.`);
  const { data: s } = await db.from("settings").select("value").eq("key", p).maybeSingle();
  const fee = Number((s?.value as Record<string, unknown>)?.registration_fee) || 50, what = `${LABEL[p]} ${p === "hha" ? "initial deposit" : "registration fee"}`;
  try {
    const cs = await stripe("checkout/sessions", {
      mode: "payment", "line_items[0][quantity]": "1", "line_items[0][price_data][currency]": "usd", "line_items[0][price_data][unit_amount]": String(Math.round(fee * 100)),
      "line_items[0][price_data][product_data][name]": `CAL ACE ${what}`, customer_email: row.email,
      success_url: `${FN_URL}/paid?session_id={CHECKOUT_SESSION_ID}`, cancel_url: `${PAGE[p]}#register`,
      "metadata[kind]": "rna_hha", "metadata[reg_id]": String(row.id), "metadata[program]": LABEL[p],
      "payment_intent_data[description]": `CAL ACE: ${what} (${row.full_name})`, "payment_intent_data[receipt_email]": row.email,
      "payment_intent_data[metadata][kind]": "rna_hha", "payment_intent_data[metadata][reg_id]": String(row.id) });
    return go(cs.url);
  } catch (_e) { return err(p, "We couldn't open the card payment page. Please try again or call (408) 256-1347."); }
}

// Notes one paid checkout on its sign-up. Safe to repeat: a payment already noted is skipped.
async function record(cs: Record<string, any>): Promise<Prog | null> {
  if (cs?.metadata?.kind !== "rna_hha" || cs.payment_status !== "paid") return null;
  const { data: row } = await db.from("rna_hha_registrations").select("id, program, data").eq("id", Number(cs.metadata.reg_id)).maybeSingle();
  if (!row) return null;
  const d = (row.data ?? {}) as Record<string, string>, pi = String(cs.payment_intent ?? cs.id);
  if (String(d["Stripe Payment"] ?? "").split(", ").includes(pi)) return progOf(row.program);
  const note = `Card (Stripe) $${Number(cs.amount_total ?? 0) / 100} paid ${mdy(today())}`;
  const patch = { "Registration $50": "TRUE", "Registration $50 Comment": d["Registration $50 Comment"] ? `${d["Registration $50 Comment"]}; ${note}` : note,
    "Stripe Payment": [d["Stripe Payment"], pi].filter(Boolean).join(", ") };
  const { error } = await db.from("rna_hha_registrations").update({ data: { ...d, ...patch } }).eq("id", row.id);
  if (error) { console.error("record", error.message); return null; }
  return progOf(row.program);
}

async function paid(id: string) {
  if (!/^cs_[A-Za-z0-9_]+$/.test(id) || !STRIPE_KEY) return err("rna", "We couldn't confirm the payment here. The office will check it.");
  try {
    const cs = await stripe("checkout/sessions/" + id), p = (await record(cs)) ?? progOf(cs?.metadata?.program);
    return cs.payment_status === "paid" ? back(p, "paid=1") : err(p, "The payment didn't go through, so you weren't charged. Please try again.");
  } catch (_e) { return err("rna", "We couldn't confirm the payment here. If you were charged, the office will see it."); }
}

async function sync(req: Request) {
  const { data: ok } = await db.rpc("rna_job_ok", { p_token: req.headers.get("x-job-token") ?? "" });
  if (!ok) return new Response(JSON.stringify({ error: "Not allowed." }), { status: 401 });
  if (!STRIPE_KEY) return Response.json({ skipped: "No Stripe key." });
  const since = Math.floor(Date.now() / 1000) - 3 * 86400;
  let after = "", seen = 0;
  for (let page = 0; page < 10; page++) {
    const j = await stripe(`checkout/sessions?limit=100&status=complete&created[gte]=${since}${after ? "&starting_after=" + after : ""}`);
    for (const cs of j.data ?? []) if (await record(cs)) seen++;
    if (!j.has_more || !j.data?.length) break;
    after = j.data[j.data.length - 1].id;
  }
  return Response.json({ ok: true, rna_hha_payments: seen });
}

Deno.serve(async (req) => {
  const u = new URL(req.url), parts = u.pathname.split("/").filter(Boolean), i = parts.indexOf("rna-pay"), route = parts[i + 1] ?? "";
  try {
    if (route === "pay" && req.method === "GET") return await pay(progOf(parts[i + 2]), String(u.searchParams.get("prefilled_email") ?? "").trim().toLowerCase());
    if (route === "paid" && req.method === "GET") return await paid(u.searchParams.get("session_id") ?? "");
    if (route === "sync" && req.method === "POST") return await sync(req);
    return new Response("Not found", { status: 404 });
  } catch (e) { console.error(e); return err("rna", "Something went wrong. Please call (408) 256-1347."); }
});
