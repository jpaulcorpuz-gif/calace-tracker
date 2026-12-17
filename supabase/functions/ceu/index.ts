// CAL ACE: CEU registration (jpaulcorpuz-gif.github.io/ceu) and QR check-in (…/ceu/checkin).
//
// Public
//   GET  options                         upcoming CEU classes (Class Configuration → CEU), seats left, fees
//   POST register  {first_name, last_name, email, phone, city, class_ids[], force?}
//                                        one registration (and QR code) per class date; confirmation email when Gmail is connected
// Instructors (check-in page; PIN set by an admin in the tracker)
//   POST login     {pin, instructor}     -> {token}   5 wrong PINs from one connection lock it for 15 minutes
//   POST roster    {token, date}         everyone registered for that date
//   POST checkin   {token, code, date, force?, cash?}
//   POST cash      {token, code, paid}   POST undo {token, code}
//   POST walkin    {token, date, first_name, last_name, phone, email?, class_ids[]}
// Staff (tracker JWT)
//   POST resend    {id}                  re-send a confirmation email
//   POST pull-old  {}                    admin: bring in sign-ups the old Apps Script form added to Project1 since the import

import { createClient } from "npm:@supabase/supabase-js@2";
import QRCode from "npm:qrcode@1.5.4";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const CLIENT_ID = Deno.env.get("GOOGLE_CLIENT_ID") ?? "";
const CLIENT_SECRET = Deno.env.get("GOOGLE_CLIENT_SECRET") ?? "";
const ALLOWED_ORIGINS = ["https://jpaulcorpuz-gif.github.io", "https://strmera.calacenursingacademy.com", "https://www.calace.one", "https://portal.calacenursingacademy.com", "https://register.calacenursingacademy.com", "http://localhost:5173"];
const TZ = "America/Los_Angeles";
const PROJECT1 = "1hA6BOEEROph7AAY35LkmYNy7KbWXd4Nhpl9WUsYAyXU";
const TOPIC_KEY = "Topics and Dates you will attend?";
const MAX_PER_HOUR = 8, PIN_TRIES = 5, PIN_LOCK_MIN = 15, SESSION_HOURS = 14;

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
const validEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const pt = (d = new Date()) => Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: TZ, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(d).map(p => [p.type, p.value]));
const mdy = (d = new Date()) => { const p = pt(d); return `${p.month}/${p.day}/${p.year}`; };
const stamp = (d = new Date()) => { const p = pt(d); return `${p.month}/${p.day}/${p.year} ${p.hour}:${p.minute}:${p.second}`; };
const clock = (d = new Date()) => new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" }).format(d);
const dayLabel = (iso: string) => { const [y, m, d] = iso.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric", year: "numeric" }); };
const timeLabel = (t: string | null) => { const [h, m] = String(t || "13:00").split(":").map(Number); return `${(h % 12) || 12}:${String(m || 0).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
const money = (n: number) => "$" + n.toFixed(2);
async function sha(s: string) { const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)); return Array.from(new Uint8Array(b)).map(x => x.toString(16).padStart(2, "0")).join(""); }
async function ipKey(req: Request) { const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || req.headers.get("cf-connecting-ip") || "unknown"; return sha(SUPABASE_URL + "|" + ip); }

type Settings = { price_per_unit: number; units_per_topic: number; max_units_per_day: number; start_time: string; text_number: string; location: string; open: boolean };
async function settings(): Promise<Settings> {
  const { data } = await db.from("settings").select("value").eq("key", "ceu").maybeSingle();
  return { price_per_unit: 9.5, units_per_topic: 3, max_units_per_day: 6, start_time: "13:00", text_number: "(408) 256-1347", location: "", open: true, ...((data?.value ?? {}) as Partial<Settings>) };
}
type Klass = { id: number; day: string; title: string; units: number | null; start_time: string | null; location: string | null; seats: number | null; archived: boolean; site_id: number | null };
async function classes(from: string, to?: string) {
  let q = db.from("program_classes").select("id, day, title, units, start_time, location, seats, archived, site_id").eq("program", "ceu").gte("day", from).order("day").order("id");
  if (to) q = q.lte("day", to);
  const { data } = await q; return (data ?? []) as Klass[];
}
async function takenCounts(ids: number[]) {
  const n = new Map<number, number>(); if (!ids.length) return n;
  const { data } = await db.from("ceu_registrations").select("class_ids, data").overlaps("class_ids", ids);
  (data ?? []).forEach(r => { if ((r.data as Record<string, string>)?.Cancelled) return; (r.class_ids as number[] ?? []).forEach(id => n.set(id, (n.get(id) ?? 0) + 1)); });
  return n;
}

// ---------------------------------------------------------------- public: options
async function options(req: Request) {
  const s = await settings(), list = (await classes(today())).filter(c => !c.archived && c.title);
  const taken = await takenCounts(list.map(c => c.id));
  return json(req, {
    today: today(), open: s.open !== false,
    fee: { per_unit: s.price_per_unit, max_units_per_day: s.max_units_per_day }, text_number: s.text_number, location: s.location,
    classes: list.map(c => ({ id: c.id, day: c.day, topic: c.title, units: c.units || s.units_per_topic, time: timeLabel(c.start_time || s.start_time), location: c.location || s.location,
      seats_left: c.seats ? Math.max(0, c.seats - (taken.get(c.id) ?? 0)) : null })),
  });
}

// ---------------------------------------------------------------- QR + email
async function qrPng(text: string): Promise<Uint8Array> {
  try { return new Uint8Array(await QRCode.toBuffer(text, { type: "png", width: 440, margin: 2, errorCorrectionLevel: "M" })); }
  catch (e) {
    console.error("qrcode lib", e);
    const r = await fetch("https://quickchart.io/qr?size=440&margin=2&ecLevel=M&text=" + encodeURIComponent(text));
    if (!r.ok) throw new Error("QR unavailable");
    return new Uint8Array(await r.arrayBuffer());
  }
}
const toB64 = (u: Uint8Array) => { let x = ""; for (let i = 0; i < u.length; i += 0x8000) x += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(x); };
const b64 = (s: string) => toB64(new TextEncoder().encode(s));
const b64u = (s: string) => b64(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
let gtoken: { value: string; exp: number; account: string } | null = null;
async function gmail(): Promise<{ value: string; account: string } | null> {
  const { data: rows } = await db.from("drive_connection").select("id, refresh_token, account_email, scopes");
  const c = (rows ?? []).find(r => r.id === 2) ?? (rows ?? []).find(r => r.id === 1 && String(r.scopes ?? "").includes("gmail.send"));
  if (!c?.refresh_token) return null;
  if (gtoken && gtoken.account === c.account_email && gtoken.exp > Date.now() + 60_000) return gtoken;
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, refresh_token: c.refresh_token, grant_type: "refresh_token" }) });
  const j = await r.json(); if (!r.ok) return null;
  gtoken = { value: j.access_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000, account: c.account_email };
  return gtoken;
}
type Reg = { code: string; day: string; label: string; topics: string[]; units: number; amount: number; location: string };
function emailHtml(first: string, regs: Reg[], s: Settings) {
  const multi = regs.length > 1, units = regs.reduce((a, r) => a + r.units, 0), total = regs.reduce((a, r) => a + r.amount, 0);
  const blocks = regs.map((r, i) => `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #A7F3D0;border-radius:12px;margin:0 0 16px;border-collapse:separate">
      <tr><td style="background:#D1FAE5;padding:12px 16px;border-radius:12px 12px 0 0">
        ${multi ? `<div style="font-size:12px;color:#0F766E;font-weight:700;text-transform:uppercase;letter-spacing:.5px">Class ${i + 1} of ${regs.length}</div>` : ""}
        <div style="font-size:17px;font-weight:700;color:#0B4F4A">${esc(r.label)}</div></td></tr>
      <tr><td style="padding:14px 16px">
        ${r.topics.map(t => `<div style="font-size:15px;color:#12302D;margin:0 0 4px">&#8226; ${esc(t)}</div>`).join("")}
        <div style="font-size:14px;color:#5E716E;margin-top:6px">${r.units} units &nbsp;&middot;&nbsp; <strong style="color:#12302D">${money(r.amount)} cash</strong></div>
        <div style="text-align:center;margin:16px 0 4px"><img src="cid:qr${i}" width="200" height="200" alt="Check-in QR code for ${esc(r.label)}" style="display:block;margin:0 auto;border:0">
          <div style="font-family:Consolas,Menlo,monospace;font-size:16px;letter-spacing:1px;color:#12302D;margin-top:8px">${esc(r.code)}</div></div>
      </td></tr></table>`).join("");
  return `<div style="background:#F0FDF7;padding:24px 12px;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif">
 <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#fff;border-radius:14px;overflow:hidden;border:1px solid #D3EDE3">
  <tr><td style="background:#0F766E;color:#fff;padding:22px 26px"><div style="font-size:21px;font-weight:700">You're registered for CEUs</div><div style="font-size:14px;opacity:.9;margin-top:4px">CAL ACE Nursing Academy</div></td></tr>
  <tr><td style="padding:24px 26px">
    <p style="font-size:15px;margin:0 0 12px;color:#12302D">Hi ${esc(first)},</p>
    <p style="font-size:15px;margin:0 0 18px;color:#12302D">Your seat${multi ? "s are" : " is"} reserved. ${multi ? "Each class date has its <strong>own QR code</strong>. Show the matching one to your instructor that day." : "Show this QR code to your instructor at class to record your attendance."}</p>
    ${regs[0].location ? `<p style="font-size:14px;margin:0 0 16px;color:#12302D"><strong>Location:</strong> ${esc(regs[0].location)}</p>` : ""}
    ${blocks}
    ${multi ? `<p style="font-size:15px;margin:4px 0 0;color:#12302D"><strong>Total:</strong> ${units} units &middot; ${money(total)} cash, paid at each class.</p>` : ""}
    <div style="background:#FEF3C7;border-left:4px solid #F59E0B;border-radius:8px;padding:14px 16px;margin-top:20px;font-size:14px;color:#12302D">
      <strong>Before ${multi ? "each" : "your"} class</strong>
      <ul style="margin:8px 0 0;padding-left:18px">
        <li><strong>Text ${esc(s.text_number)}</strong> to confirm on the day of or the day before class.</li>
        <li>Bring <strong>exact cash</strong> for that day's units (${money(s.price_per_unit)} per unit).</li>
        <li>Bring your own copy of your most recent <strong>Form 283A</strong>. The school doesn't provide copies.</li>
        <li>Save a screenshot of your QR code${multi ? "s" : ""} in case you don't have signal.</li>
      </ul></div>
    <p style="font-size:13px;color:#5E716E;margin:18px 0 0">Classes may be cancelled or postponed due to low attendance, and topics and dates can change. Please make sure you haven't already completed these topics.</p>
  </td></tr></table></div>`;
}
async function sendConfirmation(to: string, first: string, regs: Reg[], s: Settings) {
  const g = await gmail(); if (!g) return false;
  const bnd = "calace" + crypto.randomUUID().replace(/-/g, ""), alt = "alt" + crypto.randomUUID().replace(/-/g, "");
  const plain = `Hi ${first},\n\nYou're registered for CEUs at CAL ACE Nursing Academy.\n\n` + regs.map(r => `${r.label}\n  ${r.topics.join(" + ")}\n  ${r.units} units - bring ${money(r.amount)} cash\n  Registration ID: ${r.code}`).join("\n\n")
    + (regs[0].location ? `\n\nLocation: ${regs[0].location}` : "") + `\n\nShow the QR code for each class to the instructor that day. Text ${s.text_number} to confirm on the day of or the day before class.\n`;
  const parts = [`--${bnd}`, `Content-Type: multipart/alternative; boundary="${alt}"`, "", `--${alt}`, "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", b64(plain),
    `--${alt}`, "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "", b64(emailHtml(first, regs, s)), `--${alt}--`];
  for (let i = 0; i < regs.length; i++) parts.push(`--${bnd}`, `Content-Type: image/png; name="qr-${regs[i].code}.png"`, "Content-Transfer-Encoding: base64", `Content-ID: <qr${i}>`, `Content-Disposition: inline; filename="qr-${regs[i].code}.png"`, "", toB64(await qrPng(regs[i].code)).replace(/(.{76})/g, "$1\r\n"));
  parts.push(`--${bnd}--`);
  const subject = regs.length > 1 ? `CEU registration confirmed: ${regs.length} class dates` : `CEU registration confirmed: ${regs[0].label.split(" ·")[0]}`;
  const raw = [`From: =?UTF-8?B?${b64("CAL ACE Nursing Academy")}?= <${g.account}>`, `To: ${to}`, `Subject: =?UTF-8?B?${b64(subject)}?=`, "MIME-Version: 1.0", `Content-Type: multipart/related; boundary="${bnd}"`, "", ...parts].join("\r\n");
  const r = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", { method: "POST", headers: { Authorization: `Bearer ${g.value}`, "Content-Type": "application/json" }, body: JSON.stringify({ raw: b64u(raw) }) });
  if (!r.ok) { console.error("gmail", r.status, await r.text().catch(() => "")); return false; }
  return true;
}

// ---------------------------------------------------------------- registering (public form and instructor walk-ins)
const ABC = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
function newCode() { const b = crypto.getRandomValues(new Uint8Array(6)); return "CEU-" + Array.from(b).map(x => ABC[x % ABC.length]).join(""); }
const topicsOf = (r: { data: Record<string, string> }) => { const t = String(r.data?.[TOPIC_KEY] ?? ""); const m = t.match(/ — (.*) \(\d+ units/); return (m ? m[1] : t).split(" + ").map(x => x.trim().toLowerCase()).filter(Boolean); };

async function createRegs(p: { first: string; last: string; email: string; phone: string; city: string; ids: number[]; force?: boolean; walkin?: string }) {
  const s = await settings();
  if (!p.ids.length) throw new HttpError(400, "Choose at least one class.");
  if (p.ids.length > 20) throw new HttpError(400, "That's too many classes for one registration.");
  const all = await classes(p.walkin ? "2000-01-01" : today());
  const picked = p.ids.map(id => all.find(c => c.id === id));
  if (picked.some(c => !c || c.archived)) throw new HttpError(409, "One of the classes you picked is no longer available. Refresh the page and choose again.", { refresh: true });
  const byDay = new Map<string, Klass[]>(); (picked as Klass[]).forEach(c => (byDay.get(c.day) ?? byDay.set(c.day, []).get(c.day)!).push(c));
  for (const [day, list] of byDay) if (list.reduce((a, c) => a + (c.units || s.units_per_topic), 0) > s.max_units_per_day) throw new HttpError(400, `You can take up to ${s.max_units_per_day} units on ${dayLabel(day)}.`);
  const taken = await takenCounts(p.ids);
  const full = (picked as Klass[]).filter(c => c.seats && (taken.get(c.id) ?? 0) >= c.seats);
  if (full.length && !p.walkin) throw new HttpError(409, `${full.map(c => `${c.title} on ${dayLabel(c.day)}`).join(", ")} ${full.length === 1 ? "is" : "are"} full now. Refresh the page and choose another class.`, { refresh: true });

  // Already registered for that date with this email? Already took one of these topics?
  if (p.email) {
    const { data: mine } = await db.from("ceu_registrations").select("code, class_day, data").ilike("email", p.email);
    const live = (mine ?? []).filter(r => !(r.data as Record<string, string>)?.Cancelled);
    const dup = live.filter(r => r.class_day && byDay.has(r.class_day));
    if (dup.length && !p.walkin) throw new HttpError(409, `This email is already registered for ${dup.map(r => dayLabel(r.class_day!)).join(" and ")}. Check your confirmation email, or text ${s.text_number} to change topics.`);
    if (!p.force) {
      const done = new Map<string, string>();
      live.filter(r => (r.data as Record<string, string>)?.["Attended At"]).forEach(r => topicsOf(r as { data: Record<string, string> }).forEach(t => done.set(t, (r.data as Record<string, string>)["Attended At"])));
      const repeat = (picked as Klass[]).filter(c => done.has(c.title.trim().toLowerCase()));
      if (repeat.length) throw new HttpError(409, "You've already completed " + repeat.map(c => `"${c.title}" (${done.get(c.title.trim().toLowerCase())})`).join(" and ") + ". The state may not count a topic twice.", { repeat: repeat.map(c => c.id) });
    }
  }

  const regs: (Reg & { ids: number[] })[] = [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, list]) => {
    const units = list.reduce((a, c) => a + (c.units || s.units_per_topic), 0);
    return { code: "", day, ids: list.map(c => c.id), label: `${dayLabel(day)} · ${timeLabel(list[0].start_time || s.start_time)}`, topics: list.map(c => c.title), units, amount: Math.round(units * s.price_per_unit * 100) / 100, location: list[0].location || s.location };
  });
  const now = new Date(), full_name = `${p.first} ${p.last}`.trim();
  for (const r of regs) {
    for (let tries = 0; ; tries++) {
      r.code = newCode();
      const data: Record<string, string> = { Name: stamp(now), "First Name": p.first, "Last Name": p.last, "Your Email": p.email, "Your Phone number": p.phone, Address: p.city,
        [TOPIC_KEY]: `${r.label} — ${r.topics.join(" + ")} (${r.units} units, ${money(r.amount)})`, "Registration ID": r.code, "Email Sent": "" };
      if (p.walkin) Object.assign(data, { "Walk-in": `Added at check-in by ${p.walkin}` });
      const { error } = await db.from("ceu_registrations").insert({ full_name, email: p.email || null, phone: p.phone, data, class_day: r.day, class_ids: r.ids, source: p.walkin ? "walk-in" : "web" });
      if (!error) break;
      if (tries > 4 || !/duplicate|unique/i.test(error.message)) { console.error(error); throw new HttpError(500, "We couldn't save your registration. Please try again."); }
    }
  }
  return { regs, s };
}

async function register(req: Request) {
  const d = await req.json().catch(() => ({}));
  if (clean(d.company)) return json(req, { ok: true, regs: [] });   // honeypot
  const ip = await ipKey(req), since = new Date(Date.now() - 3600_000).toISOString();
  const { count } = await db.from("registration_attempts").select("id", { count: "exact", head: true }).eq("ip_hash", ip).gte("at", since);
  await db.from("registration_attempts").insert({ ip_hash: ip });
  if ((count ?? 0) >= MAX_PER_HOUR) throw new HttpError(429, "Too many registrations from this connection. Wait an hour, or text the office.");
  const s0 = await settings(); if (s0.open === false) throw new HttpError(403, "CEU registration is closed right now. Please check back soon.");
  const p = { first: clean(d.first_name, 60), last: clean(d.last_name, 60), email: clean(d.email, 160).toLowerCase(), phone: clean(d.phone, 30), city: clean(d.city, 80),
    ids: [...new Set((Array.isArray(d.class_ids) ? d.class_ids : []).map(Number).filter(Number.isInteger))] as number[], force: !!d.force };
  const miss = [!p.first && "first name", !p.last && "last name", !validEmail(p.email) && "a valid email", p.phone.replace(/\D/g, "").length !== 10 && "a 10-digit phone number", !p.city && "city"].filter(Boolean);
  if (miss.length) throw new HttpError(400, "Please enter " + miss.join(", ") + ".");
  if (d.agree !== true) throw new HttpError(400, "Please check the boxes to agree to the class rules.");
  const { regs, s } = await createRegs(p);
  await db.from("registration_attempts").update({ ok: true }).eq("ip_hash", ip).gte("at", since);
  let sent = false; try { sent = await sendConfirmation(p.email, p.first, regs, s); } catch (e) { console.error("email", e); }
  if (sent) for (const r of regs) await markSent(r.code);
  const out = []; for (const r of regs) out.push({ code: r.code, day: r.day, label: r.label, topics: r.topics, units: r.units, amount: r.amount, qr: "data:image/png;base64," + toB64(await qrPng(r.code)) });
  return json(req, { ok: true, email_sent: sent, regs: out, location: regs[0]?.location ?? "", text_number: s.text_number });
}
async function markSent(code: string) {
  const { data } = await db.from("ceu_registrations").select("id, data").eq("code", code).maybeSingle();
  if (data) await db.from("ceu_registrations").update({ data: { ...(data.data as object), "Email Sent": mdy() } }).eq("id", data.id);
}

// ---------------------------------------------------------------- instructor check-in
async function login(req: Request) {
  const d = await req.json().catch(() => ({}));
  const key = await ipKey(req), instructor = clean(d.instructor, 60);
  if (!instructor) throw new HttpError(400, "Enter your name so the roster shows who checked each student in.");
  const { data: g } = await db.from("ceu_pin_guard").select("*").eq("key", key).maybeSingle();
  if (g?.locked_until && Date.parse(g.locked_until) > Date.now()) throw new HttpError(423, `Too many wrong PINs. Try again in ${Math.ceil((Date.parse(g.locked_until) - Date.now()) / 60000)} minutes.`);
  const { data: isSet } = await db.rpc("ceu_pin_is_set");
  if (!isSet) throw new HttpError(409, "The check-in PIN hasn't been set yet. An admin sets it in the tracker: Class Configuration → CEU.");
  const { data: ok, error } = await db.rpc("ceu_pin_ok", { p_pin: String(d.pin ?? "").slice(0, 60) });
  if (error) throw new HttpError(500, "Check-in is unavailable right now.");
  if (!ok) {
    const fails = (g?.locked_until && Date.parse(g.locked_until) <= Date.now() ? 0 : g?.failures ?? 0) + 1;
    const lock = fails >= PIN_TRIES;
    await db.from("ceu_pin_guard").upsert({ key, failures: lock ? 0 : fails, locked_until: lock ? new Date(Date.now() + PIN_LOCK_MIN * 60000).toISOString() : null, last_at: new Date().toISOString() });
    throw new HttpError(401, lock ? `Wrong PIN. Check-in is locked on this connection for ${PIN_LOCK_MIN} minutes.` : `Wrong PIN. ${PIN_TRIES - fails} ${PIN_TRIES - fails === 1 ? "try" : "tries"} left.`);
  }
  await db.from("ceu_pin_guard").upsert({ key, failures: 0, locked_until: null, last_at: new Date().toISOString() });
  const token = crypto.randomUUID() + crypto.randomUUID();
  await db.from("ceu_checkin_sessions").insert({ token_hash: await sha(token), instructor, expires_at: new Date(Date.now() + SESSION_HOURS * 3600_000).toISOString() });
  return json(req, { token, instructor, today: today() });
}
async function instructorOf(d: Record<string, unknown>) {
  const t = String(d.token ?? ""); if (!t) throw new HttpError(401, "Please enter the PIN again.", { relogin: true });
  const { data } = await db.from("ceu_checkin_sessions").select("instructor, expires_at").eq("token_hash", await sha(t)).maybeSingle();
  if (!data || Date.parse(data.expires_at) < Date.now()) throw new HttpError(401, "Your check-in session ended. Please enter the PIN again.", { relogin: true });
  return data.instructor as string;
}
type Row = { id: number; code: string | null; full_name: string | null; email: string | null; phone: string | null; class_day: string | null; data: Record<string, string>; source: string };
// Paid with a payment link (strmera → Billing → CEU): nothing to collect at class. If this can't be read, stop rather than ask for cash twice.
async function onlinePaid(ids: number[]) {
  const m = new Map<number, string>(); if (!ids.length) return m;
  const { data, error } = await db.from("ceu_payment_links").select("registration_id, amount").eq("status", "paid").in("registration_id", ids);
  if (error) { console.error("ceu links", error.message); throw new HttpError(503, "Check-in couldn't see who paid online. Please try again."); }
  (data ?? []).forEach(x => m.set(x.registration_id, money(Number(x.amount))));
  return m;
}
const pub = (r: Row, online = "") => {
  const t = String(r.data[TOPIC_KEY] ?? ""), m = t.match(/ — (.*) \((\d+) units, (\$[\d.,]+)\)/);
  return { code: r.code, name: r.full_name || `${r.data["First Name"] ?? ""} ${r.data["Last Name"] ?? ""}`.trim() || "(no name)", phone: r.phone, day: r.class_day,
    topics: m ? m[1] : t, units: m ? Number(m[2]) : null, amount: m ? m[3] : null, attended: r.data["Attended At"] ? `${r.data["Attended At"]}${r.data["Attended Time"] ? " " + r.data["Attended Time"] : ""}` : "",
    by: r.data["Checked In By"] || "", cash: r.data["Cash Received"] || "", online, walkin: r.source === "walk-in", cancelled: !!r.data.Cancelled };
};
const ROW = "id, code, full_name, email, phone, class_day, data, source";
async function roster(req: Request) {
  const d = await req.json().catch(() => ({})); await instructorOf(d);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(d.date ?? "")) ? String(d.date) : today();
  const [{ data }, list] = await Promise.all([db.from("ceu_registrations").select(ROW).eq("class_day", date).not("code", "is", null), classes(date, date)]);
  const s = await settings();
  const online = await onlinePaid(((data ?? []) as Row[]).map(r => r.id));
  const students = ((data ?? []) as Row[]).map(r => pub(r, online.get(r.id))).filter(x => !x.cancelled).sort((a, b) => a.name.localeCompare(b.name));
  return json(req, { date, label: dayLabel(date), classes: list.filter(c => !c.archived).map(c => ({ id: c.id, topic: c.title, units: c.units || s.units_per_topic })), students });
}
async function findCode(raw: unknown) {
  const m = String(raw ?? "").toUpperCase().match(/CEU-[A-Z0-9]{6}/);
  if (!m) throw new HttpError(400, "That QR code isn't a CAL ACE CEU registration.");
  const { data } = await db.from("ceu_registrations").select(ROW).eq("code", m[0]).maybeSingle();
  if (!data) throw new HttpError(404, `No registration found for ${m[0]}.`);
  return data as Row;
}
async function checkin(req: Request) {
  const d = await req.json().catch(() => ({})); const who = await instructorOf(d);
  const r = await findCode(d.code), online = (await onlinePaid([r.id])).get(r.id);
  if (r.data.Cancelled) throw new HttpError(409, `${pub(r).name}'s registration was cancelled.`);
  if (r.data["Attended At"]) return json(req, { already: true, student: pub(r, online) });
  if (d.date && r.class_day && r.class_day !== d.date && !d.force) throw new HttpError(409, `${pub(r).name} is registered for ${dayLabel(r.class_day)}, not this date.`, { confirm: true, student: pub(r, online) });
  const patch: Record<string, string> = { ...r.data, "Attended At": mdy(), "Attended Time": clock(), "Checked In By": who };
  if (d.cash && !online) patch["Cash Received"] = pub(r).amount || "Yes";
  await db.from("ceu_registrations").update({ data: patch }).eq("id", r.id);
  return json(req, { ok: true, student: pub({ ...r, data: patch }, online) });
}
async function cash(req: Request) {
  const d = await req.json().catch(() => ({})); await instructorOf(d);
  const r = await findCode(d.code), patch = { ...r.data }, online = (await onlinePaid([r.id])).get(r.id);
  if (d.paid && online) throw new HttpError(409, `${pub(r).name} already paid ${online} online. Don't collect cash.`);
  if (d.paid) patch["Cash Received"] = pub(r).amount || "Yes"; else delete patch["Cash Received"];
  await db.from("ceu_registrations").update({ data: patch }).eq("id", r.id);
  return json(req, { ok: true, student: pub({ ...r, data: patch }, online) });
}
async function undo(req: Request) {
  const d = await req.json().catch(() => ({})); await instructorOf(d);
  const r = await findCode(d.code), patch = { ...r.data }, online = (await onlinePaid([r.id])).get(r.id);
  ["Attended At", "Attended Time", "Checked In By", "Cash Received"].forEach(k => delete patch[k]);
  await db.from("ceu_registrations").update({ data: patch }).eq("id", r.id);
  return json(req, { ok: true, student: pub({ ...r, data: patch }, online) });
}
async function walkin(req: Request) {
  const d = await req.json().catch(() => ({})); const who = await instructorOf(d);
  const p = { first: clean(d.first_name, 60), last: clean(d.last_name, 60), email: clean(d.email, 160).toLowerCase(), phone: clean(d.phone, 30), city: clean(d.city, 80) || "",
    ids: [...new Set((Array.isArray(d.class_ids) ? d.class_ids : []).map(Number).filter(Number.isInteger))] as number[], force: true, walkin: who };
  if (!p.first || !p.last) throw new HttpError(400, "Enter the student's first and last name.");
  if (p.phone.replace(/\D/g, "").length !== 10) throw new HttpError(400, "Enter a 10-digit phone number.");
  if (p.email && !validEmail(p.email)) throw new HttpError(400, "That email doesn't look right. Leave it empty if they don't have one.");
  const { regs, s } = await createRegs(p);
  const r = await findCode(regs[0].code), patch: Record<string, string> = { ...r.data, "Attended At": mdy(), "Attended Time": clock(), "Checked In By": who };
  if (d.cash) patch["Cash Received"] = pub(r).amount || "Yes";
  await db.from("ceu_registrations").update({ data: patch }).eq("id", r.id);
  if (p.email) { try { if (await sendConfirmation(p.email, p.first, regs, s)) await markSent(regs[0].code); } catch (e) { console.error(e); } }
  return json(req, { ok: true, student: pub({ ...r, data: patch }) });
}

// ---------------------------------------------------------------- staff (tracker)
async function staff(req: Request, admin = false) {
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data } = jwt ? await db.auth.getUser(jwt) : { data: null };
  const email = data?.user?.email?.toLowerCase(); if (!email) throw new HttpError(401, "Please sign in again.");
  const { data: st } = await db.from("staff").select("email, role, active").eq("email", email).maybeSingle();
  if (!st?.active) throw new HttpError(403, "This account isn't on the staff list.");
  if (st.role === "instructor") throw new HttpError(403, "Instructor accounts can't use this.");
  if (admin && st.role !== "admin") throw new HttpError(403, "Only admins can do this.");
  return email;
}
async function resend(req: Request) {
  await staff(req);
  const d = await req.json().catch(() => ({}));
  const { data } = await db.from("ceu_registrations").select(ROW).eq("id", Number(d.id)).maybeSingle();
  const r = data as Row | null;
  if (!r?.code) throw new HttpError(404, "This sign-up has no Registration ID, so there's no QR code to send.");
  if (!r.email || !validEmail(r.email)) throw new HttpError(400, "This sign-up has no email address.");
  const x = pub(r), s = await settings();
  const label = String(r.data[TOPIC_KEY] ?? "").split(" — ")[0];
  const reg: Reg = { code: r.code, day: r.class_day ?? "", label, topics: String(x.topics).split(" + "), units: x.units ?? 0, amount: Number(String(x.amount ?? "0").replace(/[^0-9.]/g, "")), location: s.location };
  if (!await sendConfirmation(r.email, r.data["First Name"] || "there", [reg], s)) throw new HttpError(503, "Emails can't be sent yet. Connect the sending account on the Google Cloud page.");
  await markSent(r.code);
  return json(req, { ok: true });
}
async function pullOld(req: Request) {
  // An admin's button in the tracker, or the every-15-minutes schedule (x-job-token) while the old form is still in use.
  const job = req.headers.get("x-job-token");
  if (job) { const { data: ok } = await db.rpc("ceu_job_ok", { p_token: job }); if (!ok) throw new HttpError(401, "Not allowed."); }
  else await staff(req, true);
  const { data: c } = await db.from("drive_connection").select("refresh_token").eq("id", 1).maybeSingle();
  if (!c?.refresh_token) throw new HttpError(409, "Connect Google Cloud first.");
  const t = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, refresh_token: c.refresh_token, grant_type: "refresh_token" }) });
  const tj = await t.json(); if (!t.ok) throw new HttpError(502, "Google didn't let the tracker in. Reconnect on the Google Cloud page.");
  const r = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${PROJECT1}/values/${encodeURIComponent("'CEU Registrations'")}?valueRenderOption=FORMATTED_VALUE`, { headers: { Authorization: `Bearer ${tj.access_token}` } });
  if (!r.ok) throw new HttpError(502, `The tracker couldn't read Project1's CEU Registrations tab (${r.status}).`);
  const rows = ((await r.json()).values ?? []) as string[][];
  if (rows.length < 2) return json(req, { added: 0, updated: 0 });
  const head = rows[0].map(h => String(h ?? "").trim());
  // Every row already copied (read in pages: one read stops at 1,000 rows, which made re-runs add duplicates).
  const have: { id: number; source_row: number; code: string | null; data: Record<string, string> }[] = [];
  for (let from = 0; ; from += 1000) {
    const { data: page, error } = await db.from("ceu_registrations").select("id, source_row, code, data").eq("source", "project1").order("id").range(from, from + 999);
    if (error) throw new HttpError(500, "The tracker couldn't read its CEU sign-ups. Nothing was copied.");
    have.push(...(page ?? [])); if (!page || page.length < 1000) break;
  }
  const byRow = new Map((have ?? []).map(x => [x.source_row, x])), byCode = new Map((have ?? []).filter(x => x.code).map(x => [x.code, x]));
  let added = 0, updated = 0;
  for (let i = 1; i < rows.length; i++) {
    const o: Record<string, string> = {}; head.forEach((h, k) => { const v = rows[i][k]; if (h && v != null && String(v) !== "") o[h] = String(v); });
    if (!o["First Name"] && !o["Last Name"] && !o["Your Email"]) continue;
    const code = o["Registration ID"], prev = (code && byCode.get(code)) || byRow.get(i + 1);
    if (prev) {   // already here: only copy a check-in the old page recorded
      const pd = prev.data as Record<string, string>;
      if (o["Attended At"] && !pd["Attended At"]) { await db.from("ceu_registrations").update({ data: { ...pd, "Attended At": o["Attended At"], "Checked In By": o["Checked In By"] ?? "" } }).eq("id", prev.id); updated++; }
      continue;
    }
    const { error } = await db.from("ceu_registrations").insert({ source_row: i + 1, full_name: [o["First Name"], o["Last Name"]].filter(Boolean).join(" ").trim() || null, email: (o["Your Email"] ?? "").toLowerCase() || null,
      phone: o["Your Phone number"] ?? null, data: o, class_day: null, source: "project1" });
    if (!error) added++;
  }
  await db.rpc("ceu_fill_days");
  return json(req, { added, updated });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  const route = new URL(req.url).pathname.split("/").filter(Boolean).pop();
  try {
    if (route === "options" && req.method === "GET") return await options(req);
    if (req.method !== "POST") return json(req, { error: "Not found" }, 404);
    switch (route) {
      case "register": return await register(req);
      case "login": return await login(req);
      case "roster": return await roster(req);
      case "checkin": return await checkin(req);
      case "cash": return await cash(req);
      case "undo": return await undo(req);
      case "walkin": return await walkin(req);
      case "resend": return await resend(req);
      case "pull-old": return await pullOld(req);
    }
    return json(req, { error: "Not found" }, 404);
  } catch (e) {
    const st = e instanceof HttpError ? e.status : 500;
    if (!(e instanceof HttpError)) console.error(e);
    return json(req, { error: e instanceof HttpError ? e.message : "Something went wrong. Please try again.", ...(e instanceof HttpError ? e.extra : {}) }, st);
  }
});
