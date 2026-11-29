// CAL ACE: RNA registration (jpaulcorpuz-gif.github.io/rna), replacing the Google Form.
//
//   GET  options    upcoming RNA classes (Class Configuration → RNA) with seats left, fees, the Stripe link
//   POST register   {first_name, last_name, email, phone, address, cna, class_id|"waitlist"} -> {token}
//                   adds the sign-up to the tracker's RNA list; confirmation email when Gmail is connected
//   POST upload     multipart: token, kind ("license" | "receipt"), file, method?
//                   CNA certificate → "RNA/HHA documents" Drive folder; payment proof → "Payment receipts" folder

import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const CLIENT_ID = Deno.env.get("GOOGLE_CLIENT_ID") ?? "";
const CLIENT_SECRET = Deno.env.get("GOOGLE_CLIENT_SECRET") ?? "";
const ALLOWED_ORIGINS = ["https://jpaulcorpuz-gif.github.io", "http://localhost:5173"];
const TZ = "America/Los_Angeles", MAX_PER_HOUR = 6;
const CNA = ["Yes", "No", "not yet, but i just passed the exams"];
const UP_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/heic", "image/heif", "image/webp"];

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

type Settings = { registration_fee: number; total: number; balance: number; stripe_link: string; location: string; open: boolean };
async function settings(): Promise<Settings> {
  const { data } = await db.from("settings").select("value").eq("key", "rna").maybeSingle();
  return { registration_fee: 50, total: 600, balance: 550, stripe_link: "https://buy.stripe.com/8wM8xK6XvcYX8WkdQZ", location: "1535 Landess Ave, Unit 103, Milpitas, CA 95035", open: true, ...((data?.value ?? {}) as Partial<Settings>) };
}
type Klass = { id: number; day: string; end_day: string | null; title: string | null; start_time: string | null; end_time: string | null; location: string | null; seats: number | null; archived: boolean; site_id: number | null };
async function classes() {
  const { data } = await db.from("program_classes").select("id, day, end_day, title, start_time, end_time, location, seats, archived, site_id").eq("program", "rna").gte("day", today()).order("day");
  return ((data ?? []) as Klass[]).filter(c => !c.archived);
}
async function taken(days: string[]) {
  const n = new Map<string, number>(); if (!days.length) return n;
  const { data } = await db.from("rna_hha_registrations").select("data").eq("program", "RNA");
  (data ?? []).forEach(r => { const sd = String((r.data as Record<string, string>)?.["Start Date"] ?? ""); days.forEach(d => { if (sd === mdyOf(d)) n.set(d, (n.get(d) ?? 0) + 1); }); });
  return n;
}
const when = (c: Klass) => [dayLabel(c.day) + (c.end_day && c.end_day !== c.day ? " – " + dayLabel(c.end_day) : ""), c.start_time ? `${tl(c.start_time)}${c.end_time ? " to " + tl(c.end_time) : ""}` : ""].filter(Boolean).join(", ");

async function options(req: Request) {
  const s = await settings(), list = await classes(), t = await taken(list.map(c => c.day));
  return json(req, { open: s.open !== false, fees: { registration: s.registration_fee, total: s.total, balance: s.balance }, stripe_link: s.stripe_link, location: s.location,
    classes: list.map(c => ({ id: c.id, day: c.day, label: when(c), title: c.title, location: c.location, seats_left: c.seats ? Math.max(0, c.seats - (t.get(c.day) ?? 0)) : null })) });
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
async function confirm(to: string, first: string, cls: string, s: Settings) {
  const g = await gmail(); if (!g) return false;
  const pay = `${s.stripe_link}?prefilled_email=${encodeURIComponent(to)}`;
  const html = `<div style="background:#F0FDF7;padding:24px 12px;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#fff;border-radius:14px;overflow:hidden;border:1px solid #D3EDE3">
  <tr><td style="background:#0F766E;color:#fff;padding:22px 26px"><div style="font-size:21px;font-weight:700">RNA registration received</div><div style="font-size:14px;opacity:.9;margin-top:4px">CAL ACE Nursing Academy</div></td></tr>
  <tr><td style="padding:24px 26px;font-size:15px;color:#12302D">
    <p style="margin:0 0 12px">Hi ${esc(first)},</p>
    <p style="margin:0 0 12px">Thank you for registering for <b>RNA Training</b>. Your class: <b>${esc(cls)}</b>.</p>
    <p style="margin:0 0 12px">To reserve your spot, pay the <b>$${s.registration_fee} non-refundable registration fee</b>. It applies toward the $${s.total} tuition (balance $${s.balance}).</p>
    <p style="margin:18px 0;text-align:center"><a href="${pay}" style="background:#F59E0B;color:#2A1A00;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:12px;display:inline-block">Pay $${s.registration_fee} by card</a></p>
    <p style="margin:0 0 6px">Other ways to pay:</p><ul style="margin:0 0 12px;padding-left:18px"><li>Zelle: payments@calacenursingacademy.com</li><li>Check: CAL ACE Nursing Academy</li><li>Cash or credit card: visit the office in Milpitas</li></ul>
    <p style="margin:0 0 12px">If you paid by Zelle, upload your screenshot on the registration page or text it to (408) 256-0763.</p>
    <p style="margin:0;color:#5E716E;font-size:13px">Questions? Call or text (408) 256-0763, or email calace@cna.school. ${esc(s.location)}</p></td></tr></table></div>`;
  const raw = [`From: =?UTF-8?B?${b64("CAL ACE Nursing Academy")}?= <${g.account}>`, `To: ${to}`, `Subject: =?UTF-8?B?${b64("Your RNA registration at CAL ACE")}?=`, "MIME-Version: 1.0", "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "", b64(html)].join("\r\n");
  const r = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", { method: "POST", headers: { Authorization: `Bearer ${g.v}`, "Content-Type": "application/json" }, body: JSON.stringify({ raw: b64(raw).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") }) });
  return r.ok;
}

async function register(req: Request) {
  const d = await req.json().catch(() => ({}));
  if (clean(d.company)) return json(req, { ok: true });   // honeypot
  const ip = await ipKey(req), since = new Date(Date.now() - 3600_000).toISOString();
  const { count } = await db.from("registration_attempts").select("id", { count: "exact", head: true }).eq("ip_hash", ip).gte("at", since);
  await db.from("registration_attempts").insert({ ip_hash: ip });
  if ((count ?? 0) >= MAX_PER_HOUR) throw new HttpError(429, "Too many registrations from this connection. Wait an hour, or call (408) 256-0763.");
  const s = await settings(); if (s.open === false) throw new HttpError(403, "RNA registration is closed right now. Please call (408) 256-0763.");
  const first = clean(d.first_name, 60), last = clean(d.last_name, 60), email = clean(d.email, 160).toLowerCase(), phone = clean(d.phone, 30), address = clean(d.address, 300);
  const cna = CNA.find(x => x.toLowerCase() === String(d.cna ?? "").toLowerCase()) ?? "";
  const miss = [!first && "first name", !last && "last name", !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && "a valid email", phone.replace(/\D/g, "").length !== 10 && "a 10-digit phone number", address.length < 6 && "home address with city", !cna && "your CNA certification answer"].filter(Boolean);
  if (miss.length) throw new HttpError(400, "Please enter " + miss.join(", ") + ".");
  let cls = "Waitlist (Class TBA)", startDate = "";
  if (d.class_id && d.class_id !== "waitlist") {
    const c = (await classes()).find(x => x.id === Number(d.class_id));
    if (!c) throw new HttpError(409, "That class date is no longer available. Refresh the page and choose again.", { refresh: true });
    if (c.seats && ((await taken([c.day])).get(c.day) ?? 0) >= c.seats) throw new HttpError(409, "That class is full now. Choose the waitlist or another date.", { refresh: true });
    cls = when(c); startDate = mdyOf(c.day);
  }
  const { data: dup } = await db.from("rna_hha_registrations").select("id, data").eq("program", "RNA").ilike("email", email);
  if ((dup ?? []).some(r => String((r.data as Record<string, string>)["Start Date"] ?? "") === startDate && !(r.data as Record<string, string>).Complete))
    throw new HttpError(409, `This email is already registered for ${startDate ? cls : "the RNA waitlist"}. Call or text (408) 256-0763 to make changes.`);
  const data: Record<string, string> = { Program: "RNA", "Full Name": `${first} ${last}`, "First Name": first, "Last Name": last, Email: email, Phone: phone, Address: address,
    "CNA Certification": cna, "Start Date": startDate, "RNA Date": cls, Registered: stamp(), "Added By": "RNA Registration page", "Registration $50": "", "Paid in Full": "" };
  if (!startDate) data.Waitlist = "TRUE";
  const { data: row, error } = await db.from("rna_hha_registrations").insert({ program: "RNA", full_name: `${first} ${last}`, email, phone, data }).select("id").single();
  if (error) { console.error(error); throw new HttpError(500, "We couldn't save your registration. Please try again."); }
  await db.from("registration_attempts").update({ ok: true }).eq("ip_hash", ip).gte("at", since);
  const token = crypto.randomUUID() + crypto.randomUUID();
  await db.from("registration_tokens").insert({ token_hash: await sha(token), table_name: "rna_hha_registrations", record_id: row.id, expires_at: new Date(Date.now() + 86400_000).toISOString() });
  let sent = false; try { sent = await confirm(email, first, cls, s); } catch (e) { console.error("email", e); }
  return json(req, { ok: true, token, class_label: cls, email_sent: sent, pay_link: `${s.stripe_link}?prefilled_email=${encodeURIComponent(email)}`, fees: { registration: s.registration_fee, total: s.total, balance: s.balance } });
}

// ---------------------------------------------------------------- uploads (CNA certificate, payment proof)
async function driveToken() {
  const { data } = await db.from("drive_connection").select("refresh_token").eq("id", 1).maybeSingle();
  if (!data?.refresh_token) throw new HttpError(503, "Uploads aren't available right now. Email it to calace@cna.school or text it to (408) 256-0763.");
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, refresh_token: data.refresh_token, grant_type: "refresh_token" }) });
  const j = await r.json(); if (!r.ok) throw new HttpError(503, "Uploads aren't available right now. Email it to calace@cna.school or text it to (408) 256-0763.");
  return j.access_token as string;
}
async function upload(req: Request) {
  const form = await req.formData();
  const { data: tk } = await db.from("registration_tokens").select("*").eq("token_hash", await sha(String(form.get("token") ?? ""))).maybeSingle();
  if (!tk || Date.parse(tk.expires_at) < Date.now()) throw new HttpError(401, "This upload link has expired. Email your file to calace@cna.school or text it to (408) 256-0763.");
  const kind = form.get("kind") === "license" ? "license" : "receipt", file = form.get("file");
  if (!(file instanceof File) || !file.size) throw new HttpError(400, "Choose a photo or PDF.");
  if (file.size > 10 * 1024 * 1024) throw new HttpError(413, "Files can be up to 10 MB. Try a smaller photo or a PDF.");
  if (file.type && !UP_TYPES.includes(file.type)) throw new HttpError(415, "Upload a PDF or a photo (JPG, PNG or HEIC).");
  const { data: row } = await db.from("rna_hha_registrations").select("id, data").eq("id", tk.record_id).maybeSingle();
  if (!row) throw new HttpError(404, "Registration not found.");
  const { data: fs } = await db.from("settings").select("value").eq("key", "drive_folders").maybeSingle();
  const folders = (fs?.value ?? {}) as Record<string, { id: string }>, folder = folders[kind === "license" ? "rna_hha" : "receipt"];
  if (!folder?.id) throw new HttpError(503, `${kind === "license" ? "Certificate" : "Receipt"} uploads aren't set up yet. Email it to calace@cna.school or text it to (408) 256-0763.`);
  const d = row.data as Record<string, string>, method = clean(form.get("method"), 20) || "Zelle";
  const ext = (file.name.match(/\.([A-Za-z0-9]{1,5})$/)?.[1] ?? (file.type.split("/")[1] || "pdf")).toLowerCase();
  const name = `${d["Full Name"]} - RNA ${kind === "license" ? "CNA certificate" : "registration fee " + method} - ${today()}.${ext}`.replace(/[\\/:*?"<>|]+/g, " ");
  const token = await driveToken(), bnd = "calace" + crypto.randomUUID().replace(/-/g, ""), type = file.type || "application/octet-stream";
  const meta = JSON.stringify({ name, parents: [folder.id], mimeType: type, description: `Uploaded by ${d.Email} from the RNA registration page` });
  const up = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,name,webViewLink", { method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": `multipart/related; boundary=${bnd}` },
    body: new Blob([`--${bnd}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${bnd}\r\nContent-Type: ${type}\r\n\r\n`, file, `\r\n--${bnd}--`]) });
  if (!up.ok) { console.error("drive", up.status, await up.text().catch(() => "")); throw new HttpError(502, "We couldn't save your file just now. Try again, or email it to calace@cna.school."); }
  const g = await up.json();
  const patch = kind === "license" ? { "CNA License File": g.webViewLink } : { "Payment Proof File": g.webViewLink, "Registration $50 Comment": `${method} proof uploaded ${mdyOf(today())} (check it, then tick Registration $50)` };
  await db.from("rna_hha_registrations").update({ data: { ...d, ...patch } }).eq("id", row.id);
  return json(req, { ok: true, name: g.name });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  const route = new URL(req.url).pathname.split("/").filter(Boolean).pop();
  try {
    if (route === "options" && req.method === "GET") return await options(req);
    if (route === "register" && req.method === "POST") return await register(req);
    if (route === "upload" && req.method === "POST") return await upload(req);
    return json(req, { error: "Not found" }, 404);
  } catch (e) {
    const st = e instanceof HttpError ? e.status : 500;
    if (!(e instanceof HttpError)) console.error(e);
    return json(req, { error: e instanceof HttpError ? e.message : "Something went wrong. Please try again.", ...(e instanceof HttpError ? e.extra : {}) }, st);
  }
});
