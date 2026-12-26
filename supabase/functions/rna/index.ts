// CAL ACE: RNA and HHA registration (jpaulcorpuz-gif.github.io/rna and /hha), replacing the Google Forms.
//
//   GET  options?program=rna|hha    upcoming classes (Class Configuration → RNA / HHA) with seats left, fees, the Stripe link
//   POST register   {program, first_name, last_name, email, phone, address, cna, license_number?, class_id|"waitlist"} -> {token}
//                   adds the sign-up to the tracker's RNA or HHA list; confirmation email when Gmail is connected
//   POST upload     multipart: token, kind, file, method?
//                   kind: license | live_scan | tb_test | physical_exam → "RNA/HHA documents" Drive folder; receipt → "Payment receipts"

import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const CLIENT_ID = Deno.env.get("GOOGLE_CLIENT_ID") ?? "";
const CLIENT_SECRET = Deno.env.get("GOOGLE_CLIENT_SECRET") ?? "";
const ALLOWED_ORIGINS = ["https://jpaulcorpuz-gif.github.io", "https://strmera.calacenursingacademy.com", "https://www.calace.one", "https://portal.calacenursingacademy.com", "https://register.calacenursingacademy.com", "http://localhost:5173"];
const TZ = "America/Los_Angeles", MAX_PER_HOUR = 6;
const CNA = ["Yes", "No", "not yet, but i just passed the exams"];
const UP_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/heic", "image/heif", "image/webp"];
type Prog = "rna" | "hha";
const PROG: Record<Prog, { label: string; name: string; total: number; balance: number }> = {
  rna: { label: "RNA", name: "RNA Training", total: 600, balance: 550 },
  hha: { label: "HHA", name: "Home Health Aide (HHA) program", total: 650, balance: 600 },
};
// Upload kinds → [tracker file column, words for the file name, Drive folder]
const KINDS: Record<string, [string, string, string]> = {
  license: ["CNA License File", "CNA license", "rna_hha"], live_scan: ["Live Scan File", "Live Scan", "rna_hha"],
  tb_test: ["TB Test File", "TB test", "rna_hha"], physical_exam: ["Physical Exam File", "Physical exam", "rna_hha"], receipt: ["Payment Proof File", "registration fee", "receipt"],
  bls_card: ["BLS Card File", "current BLS card", "rna_hha"],
};
const TABLES = ["rna_hha_registrations", "bls_registrations"];

const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
class HttpError extends Error { constructor(public status: number, message: string, public extra: Record<string, unknown> = {}) { super(message); } }
function cors(req: Request): Record<string, string> {
  const o = req.headers.get("origin") ?? "";
  return { "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(o) ? o : ALLOWED_ORIGINS[0], "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Vary": "Origin" };
}
const json = (req: Request, body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });
const clean = (v: unknown, max = 200) => String(v ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const mdyOf = (iso: string) => { const [y, m, d] = iso.split("-").map(Number); return `${m}/${d}/${y}`; };
const stamp = () => { const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: TZ, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(new Date()).map(x => [x.type, x.value])); return `${p.month}/${p.day}/${p.year} ${p.hour}:${p.minute}:${p.second}`; };
const dayLabel = (iso: string) => { const [y, m, d] = iso.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric", year: "numeric" }); };
const tl = (t: string | null) => { if (!t) return ""; const [h, m] = t.split(":").map(Number); return `${(h % 12) || 12}${m ? ":" + String(m).padStart(2, "0") : ""}${h < 12 ? "am" : "pm"}`; };
async function sha(s: string) { const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)); return Array.from(new Uint8Array(b)).map(x => x.toString(16).padStart(2, "0")).join(""); }
async function ipKey(req: Request) { const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || req.headers.get("cf-connecting-ip") || "unknown"; return sha(SUPABASE_URL + "|" + ip); }
const progOf = (v: unknown): Prog => String(v ?? "").toLowerCase() === "hha" ? "hha" : "rna";

type Settings = { registration_fee: number; total: number; balance: number; stripe_link: string; location: string; open: boolean };
async function settings(p: Prog): Promise<Settings> {
  const { data } = await db.from("settings").select("value").eq("key", p).maybeSingle();
  return { registration_fee: 50, total: PROG[p].total, balance: PROG[p].balance, stripe_link: "https://buy.stripe.com/8wM8xK6XvcYX8WkdQZ", location: "1535 Landess Ave, Unit 103, Milpitas, CA 95035", open: true, ...((data?.value ?? {}) as Partial<Settings>) };
}
type Klass = { id: number; day: string; end_day: string | null; title: string | null; start_time: string | null; end_time: string | null; location: string | null; notes: string | null; seats: number | null; archived: boolean };
async function classes(p: Prog) {
  const { data } = await db.from("program_classes").select("id, day, end_day, title, start_time, end_time, location, notes, seats, archived").eq("program", p).gte("day", today()).order("day");
  return ((data ?? []) as Klass[]).filter(c => !c.archived);
}
async function taken(p: Prog, days: string[]) {
  const n = new Map<string, number>(); if (!days.length) return n;
  const { data } = await db.from("rna_hha_registrations").select("data").eq("program", PROG[p].label);
  (data ?? []).forEach(r => { const sd = String((r.data as Record<string, string>)?.["Start Date"] ?? ""); days.forEach(d => { if (sd === mdyOf(d)) n.set(d, (n.get(d) ?? 0) + 1); }); });
  return n;
}
// "Jan 9, 10, 16 & 17, 2027 · 7:30am to 6pm" when the class has a title listing its days; otherwise the date (range).
const when = (c: Klass) => {
  const time = c.start_time ? `${tl(c.start_time)}${c.end_time ? " to " + tl(c.end_time) : ""}` : "";
  const days = c.title && /\d/.test(c.title) ? `${c.title}, ${c.day.slice(0, 4)}` : dayLabel(c.day) + (c.end_day && c.end_day !== c.day ? " – " + dayLabel(c.end_day) : "");
  return [days, time].filter(Boolean).join(", ");
};

// ---------------------------------------------------------------- BLS (its own list: bls_registrations, same shape as the Google Form)
const ORD = (n: number) => n + (n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th");
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
type Bls = { initial_fee: number; renewal_fee: number; location: string; open: boolean };
async function blsSettings(): Promise<Bls> { const { data } = await db.from("settings").select("value").eq("key", "bls").maybeSingle(); return { initial_fee: 90, renewal_fee: 80, location: "1535 Landess Ave Ste 103 Milpitas, CA 95035", open: true, ...((data?.value ?? {}) as Partial<Bls>) }; }
async function blsClasses() {
  const { data } = await db.from("program_classes").select("id, day, end_day, title, start_time, end_time, location, notes, seats, archived").eq("program", "bls").gte("day", today()).order("day").order("start_time");
  return ((data ?? []) as Klass[]).filter(c => !c.archived);
}
const blsText = (c: Klass, s: Bls) => { const [, m, d] = c.day.split("-").map(Number); return `${MONTHS[m - 1]} ${ORD(d)}, starts at ${tl(c.start_time || "13:00")}, ${c.location || "CAL ACE Nursing Academy - " + s.location}`; };
// Supabase returns at most 1,000 rows per request and says nothing about the rest, so read the sign-ups in pages.
// A failed read stops here with an error: with sign-ups missing, a full class would look open.
async function blsTaken(ids: number[]) {
  const n = new Map<number, number>(); if (!ids.length) return n;
  const since = new Date(Date.now() - 400 * 86400_000).toISOString(), rows: { data: unknown }[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("bls_registrations").select("id, data").gte("imported_at", since).order("id").range(from, from + 999);
    if (error) throw new Error("Couldn't read bls_registrations: " + error.message);
    rows.push(...(data ?? [])); if (!data || data.length < 1000) break;
  }
  rows.forEach(r => { const id = Number((r.data as Record<string, string>)["Class ID"]); if (ids.includes(id)) n.set(id, (n.get(id) ?? 0) + 1); });
  return n;
}
async function blsOptions(req: Request) {
  const s = await blsSettings(), list = await blsClasses(), t = await blsTaken(list.map(c => c.id));
  return json(req, { program: "bls", open: s.open !== false, fees: { initial: s.initial_fee, renewal: s.renewal_fee }, location: s.location,
    classes: list.map(c => ({ id: c.id, day: c.day, label: `${dayLabel(c.day)}, starts at ${tl(c.start_time || "13:00")}`, title: c.title, location: c.location, notes: c.notes, seats_left: c.seats ? Math.max(0, c.seats - (t.get(c.id) ?? 0)) : null })) });
}
async function blsRegister(req: Request, d: Record<string, unknown>, ip: string, since: string) {
  const s = await blsSettings(); if (s.open === false) throw new HttpError(403, "BLS registration is closed right now. Please call (408) 256-1347.");
  const name = clean(d.full_name, 120), email = clean(d.email, 160).toLowerCase(), phone = clean(d.phone, 30), address = clean(d.address, 300);
  const cert = d.certification === "Renewal" ? "Renewal" : d.certification === "Initial" ? "Initial" : "";
  const miss = [name.split(" ").length < 2 && "your full name (first and last)", !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && "a valid email", phone.replace(/\D/g, "").length !== 10 && "a 10-digit phone number", address.length < 6 && "home address with city", !cert && "Initial certification or Renewal"].filter(Boolean);
  if (miss.length) throw new HttpError(400, "Please enter " + miss.join(", ") + ".");
  const c = (await blsClasses()).find(x => x.id === Number(d.class_id));
  if (!c) throw new HttpError(409, "Choose a BLS date. If none are listed, call (408) 256-1347.", { refresh: true });
  if (c.seats && ((await blsTaken([c.id])).get(c.id) ?? 0) >= c.seats) throw new HttpError(409, "That class is full now. Choose another date.", { refresh: true });
  const { data: dup } = await db.from("bls_registrations").select("id, data").ilike("email", email);
  if ((dup ?? []).some(r => String((r.data as Record<string, string>)["Class ID"] ?? "") === String(c.id))) throw new HttpError(409, "This email is already registered for that BLS class. Call (408) 256-1347 to make changes.");
  const fee = cert === "Renewal" ? s.renewal_fee : s.initial_fee, text = blsText(c, s);
  const data: Record<string, string> = { Timestamp: stamp(), "Full Name": name, Email: email, "Phone Number": phone, "Home Address with City": address, "BLS Dates": text,
    Certification: `${cert} ($${fee})`, "Class ID": String(c.id), "Added By": "BLS Registration page" };
  const { data: row, error } = await db.from("bls_registrations").insert({ full_name: name, email, phone, data }).select("id").single();
  if (error) { console.error(error); throw new HttpError(500, "We couldn't save your registration. Please try again."); }
  await db.from("registration_attempts").update({ ok: true }).eq("ip_hash", ip).gte("at", since);
  const token = crypto.randomUUID() + crypto.randomUUID();
  await db.from("registration_tokens").insert({ token_hash: await sha(token), table_name: "bls_registrations", record_id: row.id, expires_at: new Date(Date.now() + 7 * 86400_000).toISOString() });
  let sent = false;
  try {
    const g = await gmail();
    if (g) {
      const when = `${dayLabel(c.day)}, starts at ${tl(c.start_time || "13:00")}`;
      const html = `<div style="background:#F0FDF7;padding:24px 12px;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#fff;border-radius:14px;overflow:hidden;border:1px solid #D3EDE3">
  <tr><td style="background:#0F766E;color:#fff;padding:22px 26px"><div style="font-size:21px;font-weight:700">You're registered for BLS</div><div style="font-size:14px;opacity:.9;margin-top:4px">CAL ACE Nursing Academy · American Heart Association</div></td></tr>
  <tr><td style="padding:24px 26px;font-size:15px;color:#12302D">
    <p style="margin:0 0 12px">Hi ${esc(name.split(" ")[0])},</p>
    <p style="margin:0 0 12px">Your CPR / BLS class: <b>${esc(when)}</b> (4.5 hours).</p>
    <p style="margin:0 0 12px"><b>Location:</b> 1535 Landess Avenue, Unit 103, Milpitas, CA. Please go inside the supermarket.</p>
    <p style="margin:0 0 12px"><b>Fee:</b> ${cert} certification <b>$${fee}</b>, paid by cash or credit/debit card during the class.</p>
    <p style="margin:0 0 12px"><b>What to wear:</b> comfortable casual clothing or scrubs.</p>
    <p style="margin:0 0 12px">You'll receive your downloadable AHA card within 24 hours after the class.</p>
    <p style="margin:0;color:#5E716E;font-size:13px">Questions? Call (408) 256-1347.</p></td></tr></table></div>`;
      const raw = [`From: =?UTF-8?B?${b64("CAL ACE Nursing Academy")}?= <${g.account}>`, `To: ${email}`, `Subject: =?UTF-8?B?${b64("Your BLS class at CAL ACE: " + when)}?=`, "MIME-Version: 1.0", "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "", b64(html)].join("\r\n");
      const r = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", { method: "POST", headers: { Authorization: `Bearer ${g.v}`, "Content-Type": "application/json" }, body: JSON.stringify({ raw: b64(raw).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") }) });
      sent = r.ok;
    }
  } catch (e) { console.error("email", e); }
  return json(req, { ok: true, token, class_label: `${dayLabel(c.day)}, starts at ${tl(c.start_time || "13:00")}`, fee, certification: cert, email_sent: sent });
}

async function options(req: Request) {
  if (String(new URL(req.url).searchParams.get("program")).toLowerCase() === "bls") return await blsOptions(req);
  const p = progOf(new URL(req.url).searchParams.get("program"));
  const s = await settings(p), list = await classes(p), t = await taken(p, list.map(c => c.day));
  return json(req, { program: p, open: s.open !== false, fees: { registration: s.registration_fee, total: s.total, balance: s.balance }, stripe_link: s.stripe_link, location: s.location,
    classes: list.map(c => ({ id: c.id, day: c.day, label: when(c), title: c.title, location: c.location, notes: c.notes, seats_left: c.seats ? Math.max(0, c.seats - (t.get(c.day) ?? 0)) : null })) });
}

// ---------------------------------------------------------------- Gmail (confirmation)
const b64 = (s: string) => { const b = new TextEncoder().encode(s); let x = ""; for (const c of b) x += String.fromCharCode(c); return btoa(x); };
async function gmail() {
  const { data: rows } = await db.from("drive_connection").select("id, refresh_token, account_email, scopes");
  const c = (rows ?? []).find(r => r.id === 2) ?? (rows ?? []).find(r => r.id === 1 && String(r.scopes ?? "").includes("gmail.send"));
  if (!c?.refresh_token) return null;
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, refresh_token: c.refresh_token, grant_type: "refresh_token" }) });
  const j = await r.json(); return r.ok ? { v: j.access_token as string, account: c.account_email as string } : null;
}
async function confirm(p: Prog, to: string, first: string, cls: string, s: Settings) {
  const g = await gmail(); if (!g) return false;
  const pay = `${s.stripe_link}?prefilled_email=${encodeURIComponent(to)}`, hha = p === "hha";
  const html = `<div style="background:#F0FDF7;padding:24px 12px;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#fff;border-radius:14px;overflow:hidden;border:1px solid #D3EDE3">
  <tr><td style="background:#0F766E;color:#fff;padding:22px 26px"><div style="font-size:21px;font-weight:700">${PROG[p].label} registration received</div><div style="font-size:14px;opacity:.9;margin-top:4px">CAL ACE Nursing Academy</div></td></tr>
  <tr><td style="padding:24px 26px;font-size:15px;color:#12302D">
    <p style="margin:0 0 12px">Hi ${esc(first)},</p>
    <p style="margin:0 0 12px">Thank you for registering for the <b>${PROG[p].name}</b>. Your class: <b>${esc(cls)}</b>.</p>
    <p style="margin:0 0 12px">${hha ? `To reserve your spot, pay the <b>$${s.registration_fee} initial deposit</b>. The remaining $${s.balance} is due on the first day ($${s.total} total).` : `To reserve your spot, pay the <b>$${s.registration_fee} non-refundable registration fee</b>. It applies toward the $${s.total} tuition (balance $${s.balance}).`}</p>
    <p style="margin:18px 0;text-align:center"><a href="${pay}" style="background:#F59E0B;color:#2A1A00;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:12px;display:inline-block">Pay $${s.registration_fee} by card</a></p>
    <p style="margin:0 0 6px">Other ways to pay:</p><ul style="margin:0 0 12px;padding-left:18px"><li>Zelle: payments@calacenursingacademy.com</li><li>Check: CAL ACE Nursing Academy</li><li>Cash or credit card: visit the office in Milpitas</li></ul>
    ${hha ? `<p style="margin:0 0 6px"><b>Clinical requirements</b> (bring or upload before your clinical days):</p><ul style="margin:0 0 12px;padding-left:18px"><li>Live Scan Form</li><li>TB Test / Tuberculosis Screening</li><li>Physical Examination Form</li></ul>` : ""}
    <p style="margin:0;color:#5E716E;font-size:13px">Questions? Call or text (408) 256-1347${hha ? " or email deniese@calacenursingacademy.com" : ", or email calace@cna.school"}. ${esc(s.location)}</p></td></tr></table></div>`;
  const raw = [`From: =?UTF-8?B?${b64("CAL ACE Nursing Academy")}?= <${g.account}>`, `To: ${to}`, `Subject: =?UTF-8?B?${b64(`Your ${PROG[p].label} registration at CAL ACE`)}?=`, "MIME-Version: 1.0", "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "", b64(html)].join("\r\n");
  const r = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", { method: "POST", headers: { Authorization: `Bearer ${g.v}`, "Content-Type": "application/json" }, body: JSON.stringify({ raw: b64(raw).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") }) });
  return r.ok;
}

async function register(req: Request) {
  const d = await req.json().catch(() => ({}));
  if (clean(d.company)) return json(req, { ok: true });   // honeypot
  const p = progOf(d.program), P = PROG[p];
  const ip = await ipKey(req), since = new Date(Date.now() - 3600_000).toISOString();
  const { count } = await db.from("registration_attempts").select("id", { count: "exact", head: true }).eq("ip_hash", ip).gte("at", since);
  await db.from("registration_attempts").insert({ ip_hash: ip });
  if ((count ?? 0) >= MAX_PER_HOUR) throw new HttpError(429, "Too many registrations from this connection. Wait an hour, or call (408) 256-1347.");
  if (String(d.program).toLowerCase() === "bls") return await blsRegister(req, d, ip, since);
  const s = await settings(p); if (s.open === false) throw new HttpError(403, `${P.label} registration is closed right now. Please call (408) 256-1347.`);
  const first = clean(d.first_name, 60), last = clean(d.last_name, 60), email = clean(d.email, 160).toLowerCase(), phone = clean(d.phone, 30), address = clean(d.address, 300), license = clean(d.license_number, 40);
  const cna = CNA.find(x => x.toLowerCase() === String(d.cna ?? "").toLowerCase()) ?? "";
  const miss = [!first && "first name", !last && "last name", !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && "a valid email", phone.replace(/\D/g, "").length !== 10 && "a 10-digit phone number", address.length < 6 && "home address with city", !cna && "your CNA certification answer"].filter(Boolean);
  if (miss.length) throw new HttpError(400, "Please enter " + miss.join(", ") + ".");
  if (p === "hha" && cna === "No") throw new HttpError(400, "The HHA program requires an active California CNA license. Call (408) 256-1347 if you have questions.");
  let cls = "Waitlist (Class TBA)", startDate = "";
  if (d.class_id && d.class_id !== "waitlist") {
    const c = (await classes(p)).find(x => x.id === Number(d.class_id));
    if (!c) throw new HttpError(409, "That class date is no longer available. Refresh the page and choose again.", { refresh: true });
    if (c.seats && ((await taken(p, [c.day])).get(c.day) ?? 0) >= c.seats) throw new HttpError(409, "That class is full now. Choose the waitlist or another date.", { refresh: true });
    cls = when(c); startDate = mdyOf(c.day);
  }
  const { data: dup } = await db.from("rna_hha_registrations").select("id, data").eq("program", P.label).ilike("email", email);
  if ((dup ?? []).some(r => String((r.data as Record<string, string>)["Start Date"] ?? "") === startDate && !(r.data as Record<string, string>).Complete))
    throw new HttpError(409, `This email is already registered for ${startDate ? cls : `the ${P.label} waitlist`}. Call or text (408) 256-1347 to make changes.`);
  const data: Record<string, string> = { Program: P.label, "Full Name": `${first} ${last}`, "First Name": first, "Last Name": last, Email: email, Phone: phone, Address: address,
    "CNA Certification": cna, "Start Date": startDate, "RNA Date": cls, Registered: stamp(), "Added By": `${P.label} Registration page`, "Registration $50": "", "Paid in Full": "" };
  if (license) data["CNA License Number"] = license;
  if (!startDate) data.Waitlist = "TRUE";
  const { data: row, error } = await db.from("rna_hha_registrations").insert({ program: P.label, full_name: `${first} ${last}`, email, phone, data }).select("id").single();
  if (error) { console.error(error); throw new HttpError(500, "We couldn't save your registration. Please try again."); }
  await db.from("registration_attempts").update({ ok: true }).eq("ip_hash", ip).gte("at", since);
  const token = crypto.randomUUID() + crypto.randomUUID();
  await db.from("registration_tokens").insert({ token_hash: await sha(token), table_name: "rna_hha_registrations", record_id: row.id, expires_at: new Date(Date.now() + 7 * 86400_000).toISOString() });
  let sent = false; try { sent = await confirm(p, email, first, cls, s); } catch (e) { console.error("email", e); }
  return json(req, { ok: true, token, class_label: cls, email_sent: sent, pay_link: `${s.stripe_link}?prefilled_email=${encodeURIComponent(email)}`, fees: { registration: s.registration_fee, total: s.total, balance: s.balance } });
}

// ---------------------------------------------------------------- uploads (CNA license, clinical documents, payment proof)
async function driveToken() {
  const { data } = await db.from("drive_connection").select("refresh_token").eq("id", 1).maybeSingle();
  if (!data?.refresh_token) throw new HttpError(503, "Uploads aren't available right now. Email it to calace@cna.school or text it to (408) 256-1347.");
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, refresh_token: data.refresh_token, grant_type: "refresh_token" }) });
  const j = await r.json(); if (!r.ok) throw new HttpError(503, "Uploads aren't available right now. Email it to calace@cna.school or text it to (408) 256-1347.");
  return j.access_token as string;
}
async function upload(req: Request) {
  const form = await req.formData();
  const { data: tk } = await db.from("registration_tokens").select("*").eq("token_hash", await sha(String(form.get("token") ?? ""))).maybeSingle();
  if (!tk || Date.parse(tk.expires_at) < Date.now()) throw new HttpError(401, "This upload link has expired. Email your file to calace@cna.school or text it to (408) 256-1347.");
  const kind = String(form.get("kind") ?? ""), K = KINDS[kind], file = form.get("file");
  if (!K) throw new HttpError(400, "Unknown document.");
  if (!(file instanceof File) || !file.size) throw new HttpError(400, "Choose a photo or PDF.");
  if (file.size > 10 * 1024 * 1024) throw new HttpError(413, "Files can be up to 10 MB. Try a smaller photo or a PDF.");
  if (file.type && !UP_TYPES.includes(file.type)) throw new HttpError(415, "Upload a PDF or a photo (JPG, PNG or HEIC).");
  const table = TABLES.includes(tk.table_name) ? tk.table_name : "rna_hha_registrations";
  const { data: row0 } = await db.from(table).select(table === "bls_registrations" ? "id, data" : "id, program, data").eq("id", tk.record_id).maybeSingle();
  const row = row0 as { id: number; program?: string; data: Record<string, string> } | null;
  if (!row) throw new HttpError(404, "Registration not found.");
  if (table === "bls_registrations") row.program = "BLS";
  const { data: fs } = await db.from("settings").select("value").eq("key", "drive_folders").maybeSingle();
  const folder = ((fs?.value ?? {}) as Record<string, { id: string }>)[K[2]];
  if (!folder?.id) throw new HttpError(503, `${K[1][0].toUpperCase() + K[1].slice(1)} uploads aren't set up yet. Email it to calace@cna.school or text it to (408) 256-1347.`);
  const d = row.data as Record<string, string>, method = clean(form.get("method"), 20) || "Zelle", label = row.program || "RNA";
  const ext = (file.name.match(/\.([A-Za-z0-9]{1,5})$/)?.[1] ?? (file.type.split("/")[1] || "pdf")).toLowerCase();
  const name = `${d["Full Name"]} - ${label} ${K[1]}${kind === "receipt" ? " " + method : ""} - ${today()}.${ext}`.replace(/[\\/:*?"<>|]+/g, " ");
  const token = await driveToken(), bnd = "calace" + crypto.randomUUID().replace(/-/g, ""), type = file.type || "application/octet-stream";
  const meta = JSON.stringify({ name, parents: [folder.id], mimeType: type, description: `Uploaded by ${d.Email} from the ${label} registration page` });
  const up = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,name,webViewLink", { method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": `multipart/related; boundary=${bnd}` },
    body: new Blob([`--${bnd}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${bnd}\r\nContent-Type: ${type}\r\n\r\n`, file, `\r\n--${bnd}--`]) });
  if (!up.ok) { console.error("drive", up.status, await up.text().catch(() => "")); throw new HttpError(502, "We couldn't save your file just now. Try again, or email it to calace@cna.school."); }
  const g = await up.json();
  const patch: Record<string, string> = { [K[0]]: g.webViewLink };
  if (kind === "receipt") patch["Registration $50 Comment"] = `${method} proof uploaded ${mdyOf(today())} (check it, then tick Registration $50)`;
  await db.from(table).update({ data: { ...d, ...patch } }).eq("id", row.id);
  return json(req, { ok: true, name: g.name });
}

// ---------------------------------------------------------------- staff upload from the tracker card
// multipart: record_id, field (a file column), file. Ticks the matching requirement (e.g. "Live Scan") when it's a document.
const STAFF_FILES: Record<string, [string | null, string, string]> = {
  "CNA License File": ["CNA License", "CNA license", "rna_hha"], "Live Scan File": ["Live Scan", "Live Scan", "rna_hha"], "Physical Exam File": ["Physical Exam", "Physical exam", "rna_hha"],
  "TB Test File": ["TB Test", "TB test", "rna_hha"], "283D File": ["283D", "283D", "rna_hha"], "Payment Proof File": [null, "payment proof", "receipt"],
  "BLS Card File": [null, "BLS card", "rna_hha"],
};
async function staffUpload(req: Request) {
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: u } = jwt ? await db.auth.getUser(jwt) : { data: null };
  const email = u?.user?.email?.toLowerCase(); if (!email) throw new HttpError(401, "Please sign in again.");
  const { data: st } = await db.from("staff").select("role, active, permissions").eq("email", email).maybeSingle();
  if (!st?.active) throw new HttpError(403, "This account isn't on the staff list.");
  if (st.role !== "admin" && Number((st.permissions as Record<string, unknown>)?.programs ?? 0) < 2) throw new HttpError(403, "You can view RNA/HHA sign-ups but not change them. Ask an admin for edit access.");
  const form = await req.formData(), field = String(form.get("field") ?? ""), F = STAFF_FILES[field], file = form.get("file");
  if (!F) throw new HttpError(400, "Unknown document.");
  if (!(file instanceof File) || !file.size) throw new HttpError(400, "Choose a photo or PDF.");
  if (file.size > 10 * 1024 * 1024) throw new HttpError(413, "Files can be up to 10 MB.");
  if (file.type && !UP_TYPES.includes(file.type)) throw new HttpError(415, "Upload a PDF or a photo (JPG, PNG or HEIC).");
  const table = form.get("table") === "bls_registrations" ? "bls_registrations" : "rna_hha_registrations";
  const { data: row0 } = await db.from(table).select(table === "bls_registrations" ? "id, data" : "id, program, data").eq("id", Number(form.get("record_id"))).maybeSingle();
  const row = row0 as { id: number; program?: string; data: Record<string, string> } | null;
  if (!row) throw new HttpError(404, "That sign-up no longer exists.");
  if (table === "bls_registrations") row.program = "BLS";
  const { data: fs } = await db.from("settings").select("value").eq("key", "drive_folders").maybeSingle();
  const folder = ((fs?.value ?? {}) as Record<string, { id: string }>)[F[2]];
  if (!folder?.id) throw new HttpError(409, `Choose the ${F[2] === "receipt" ? "Payment receipts" : "RNA/HHA documents"} folder on the Google Cloud page first.`);
  const d = row.data as Record<string, string>, label = row.program || "RNA";
  const ext = (file.name.match(/\.([A-Za-z0-9]{1,5})$/)?.[1] ?? (file.type.split("/")[1] || "pdf")).toLowerCase();
  const name = `${d["Full Name"] || "Sign-up " + row.id} - ${label} ${F[1]} - ${today()}.${ext}`.replace(/[\\/:*?"<>|]+/g, " ");
  const token = await driveToken(), bnd = "calace" + crypto.randomUUID().replace(/-/g, ""), type = file.type || "application/octet-stream";
  const meta = JSON.stringify({ name, parents: [folder.id], mimeType: type, description: `Uploaded from the CAL ACE tracker by ${email}` });
  const up = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,name,webViewLink", { method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": `multipart/related; boundary=${bnd}` },
    body: new Blob([`--${bnd}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${bnd}\r\nContent-Type: ${type}\r\n\r\n`, file, `\r\n--${bnd}--`]) });
  if (!up.ok) { console.error("drive", up.status, await up.text().catch(() => "")); throw new HttpError(502, "Google Drive couldn't save the file. Try again."); }
  const g = await up.json(), patch: Record<string, string> = { [field]: g.webViewLink };
  if (F[0]) patch[F[0]] = "TRUE";
  // Saved as the staff member so the change log shows who uploaded it.
  const asUser = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_ANON_KEY")!, { auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${jwt}` } } });
  const { error } = await asUser.from(table).update({ data: { ...d, ...patch } }).eq("id", row.id);
  if (error) throw new HttpError(500, "The file is in Drive, but the sign-up couldn't be updated: " + error.message);
  return json(req, { ok: true, url: g.webViewLink, name: g.name, ticked: F[0] });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  const route = new URL(req.url).pathname.split("/").filter(Boolean).pop();
  try {
    if (route === "options" && req.method === "GET") return await options(req);
    if (route === "register" && req.method === "POST") return await register(req);
    if (route === "upload" && req.method === "POST") return await upload(req);
    if (route === "staff-upload" && req.method === "POST") return await staffUpload(req);
    return json(req, { error: "Not found" }, 404);
  } catch (e) {
    const st = e instanceof HttpError ? e.status : 500;
    if (!(e instanceof HttpError)) console.error(e);
    return json(req, { error: e instanceof HttpError ? e.message : "Something went wrong. Please try again.", ...(e instanceof HttpError ? e.extra : {}) }, st);
  }
});
