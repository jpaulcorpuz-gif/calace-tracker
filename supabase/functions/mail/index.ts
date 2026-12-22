// CAL ACE tracker: sending email from Gmail. Uses the email sending account connected on the Google Drive page
// (row 2 of drive_connection), or the folder account (row 1) if it allowed sending and no sending account is connected.
//
// Routes (all under /functions/v1/mail/):
//   GET  status   staff     Can the tracker send, and from which address; how many sent today
//   POST send     staff*    { messages: [{ to, bcc?, subject, html, student_id?, kind? }], attachments: [{ name, url }] }  (each message may also carry files: [{ name, data: base64 PDF }])
//                           *needs Email templates (view or edit) or Leads edit access
//   POST auto     scheduler Sends the automatic emails that are switched on (called every 15 minutes by pg_cron with x-cron-key)
//
// Automatic emails, each at most once per student (unique index on email_sends):
//   followup_1..3   unpaid leads who signed up after the email was switched on; due 1, 3, 7 days after the previous step
//   welcome         students whose first confirmed payment was recorded after it was switched on
//   start_reminder  active paid students, auto_days days before their start date
//   missing_reqs    active paid students still missing clinical requirements, auto_days days before their start date
//   cert_283b       students whose school-signed 283B an admin released in the tracker
//   custom (auto_rule) added by staff: before/after start, after end, after sign-up, after first payment; audience filters

import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const CLIENT_ID = Deno.env.get("GOOGLE_CLIENT_ID") ?? "";
const CLIENT_SECRET = Deno.env.get("GOOGLE_CLIENT_SECRET") ?? "";
const ALLOWED_ORIGINS = ["https://jpaulcorpuz-gif.github.io", "https://strmera.calacenursingacademy.com", "https://www.calace.one", "http://localhost:5173"];
const TZ = "America/Los_Angeles";
const MAX_PER_REQUEST = 100, MAX_AUTO_PER_RUN = 80, MAX_ATTACH_BYTES = 20 * 1024 * 1024;
const MAX_AUTO_UPLOAD = 60 * 1024 * 1024;   // per automatic run; the rest go 15 minutes later

const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }

function cors(req: Request): Record<string, string> {
  const o = req.headers.get("origin") ?? "";
  return { "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(o) ? o : ALLOWED_ORIGINS[0], "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Vary": "Origin" };
}
const json = (req: Request, body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });

type Caller = { email: string; name: string };
async function requireSender(req: Request): Promise<Caller> {
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!jwt) throw new HttpError(401, "Sign in to the tracker first.");
  const { data, error } = await db.auth.getUser(jwt);
  const email = data?.user?.email?.toLowerCase();
  if (error || !email) throw new HttpError(401, "Your sign-in has expired. Reload the tracker and sign in again.");
  const { data: st } = await db.from("staff").select("role, active, permissions, full_name").eq("email", email).maybeSingle();
  if (!st || !st.active) throw new HttpError(403, "This account isn't on the staff list.");
  const p = (st.permissions ?? {}) as Record<string, number>;
  if (st.role !== "admin" && !(Number(p.templates ?? 0) >= 1 || Number(p.leads ?? 0) >= 2)) throw new HttpError(403, "You don't have permission to send email. Ask an admin for Email templates access.");
  return { email, name: st.full_name ?? email };
}

// ---------------------------------------------------------------- Gmail
// "shared": the school's sending account (row 2), or the Drive account (row 1) if it allowed sending.
// A staff email: that staff member's own work mailbox (staff_mailboxes), connected by them with send permission.
const tokens = new Map<string, { value: string; expires: number; key: string }>();
async function refresh(cacheKey: string, key: string, refreshToken: string, mine: boolean) {
  const t = tokens.get(cacheKey);
  if (t && t.key === key && t.expires > Date.now() + 60_000) return t.value;
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, refresh_token: refreshToken, grant_type: "refresh_token" }) });
  const j = await r.json();
  if (!r.ok) throw new HttpError(j.error === "invalid_grant" ? 409 : 502, j.error === "invalid_grant" ? (mine ? "Your work email's Google access was revoked. Connect it again from the From list." : "Google access was revoked. An admin needs to reconnect on the Google Cloud page.") : `Google sign-in failed: ${j.error_description ?? j.error}`);
  tokens.set(cacheKey, { value: j.access_token, expires: Date.now() + (j.expires_in ?? 3600) * 1000, key });
  return j.access_token as string;
}
async function sharedBox() {
  const { data: rows } = await db.from("drive_connection").select("id, refresh_token, account_email, scopes, connected_at");
  return (rows ?? []).find(r => r.id === 2) ?? (rows ?? []).find(r => r.id === 1 && String(r.scopes ?? "").includes("gmail.send")) ?? null;
}
async function gmailToken(staffEmail?: string): Promise<{ value: string; account: string | null }> {
  if (staffEmail) {
    const { data: m } = await db.from("staff_mailboxes").select("account_email, refresh_token, connected_at").eq("staff_email", staffEmail).maybeSingle();
    if (!m) throw new HttpError(409, "Your work email isn't connected. Choose it in the From list and connect it first.");
    return { value: await refresh("mine:" + staffEmail, String(m.connected_at), m.refresh_token, true), account: m.account_email };
  }
  const data = await sharedBox();
  if (!data?.refresh_token) throw new HttpError(409, "No email sending account is connected. An admin can connect one on the Google Cloud page.");
  return { value: await refresh("shared", data.id + "|" + data.connected_at, data.refresh_token, false), account: data.account_email };
}
const b64 = (bytes: Uint8Array) => { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
const b64utf8 = (s: string) => b64(new TextEncoder().encode(s));
const b64url = (s: string) => b64utf8(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const wrap76 = (s: string) => { const out: string[] = []; for (let i = 0; i < s.length; i += 76) out.push(s.slice(i, i + 76)); return out.join("\r\n"); };
const encHeader = (s: string) => /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64utf8(s)}?=`;
function htmlToText(html: string): string {
  return html.replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|li|h\d)>/gi, "\n").replace(/<li[^>]*>/gi, "• ").replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\n{3,}/g, "\n\n").trim();
}
type Att = { name: string; type: string; data: Uint8Array };
async function loadAttachments(list: { name?: string; url?: string }[]): Promise<Att[]> {
  const out: Att[] = []; let total = 0;
  for (const a of list ?? []) {
    const url = String(a.url ?? "");
    if (!url.startsWith(SUPABASE_URL + "/storage/v1/object/public/email-assets/")) continue;   // only files uploaded to the tracker
    const r = await fetch(url); if (!r.ok) throw new HttpError(502, `Couldn't load the attachment ${a.name ?? ""}.`);
    const data = new Uint8Array(await r.arrayBuffer()); total += data.length;
    if (total > MAX_ATTACH_BYTES) throw new HttpError(413, "Attachments are over 20 MB in total.");
    out.push({ name: String(a.name ?? "attachment"), type: r.headers.get("content-type") ?? "application/octet-stream", data });
  }
  return out;
}
// A file made in the browser for one message (the filled-in Welcome Letter). PDFs only, 5 MB each.
function inlineFiles(list: unknown): Att[] {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 3).map((a: { name?: string; data?: string }) => {
    const bin = atob(String(a?.data ?? "")); const data = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) data[i] = bin.charCodeAt(i);
    if (data.length > 5 * 1024 * 1024) throw new HttpError(413, "The attached letter is over 5 MB.");
    if (String.fromCharCode(...data.subarray(0, 5)) !== "%PDF-") throw new HttpError(400, "Only PDF files can be attached this way.");
    return { name: String(a?.name ?? "letter.pdf").replace(/[\r\n"]/g, "").slice(0, 120), type: "application/pdf", data };
  });
}
// Encoding attachments is the heavy part, and the server stops a run that uses about 2 seconds of processing time.
// So the attachments are encoded once and the result is reused for every student who gets the same email.
type Packed = { mix: string; tail: string };
function pack(atts: Att[]): Packed | null {
  if (!atts.length) return null;
  const mix = "mix" + crypto.randomUUID().replace(/-/g, "");
  const parts = atts.map(a => [`--${mix}`, `Content-Type: ${a.type}; name="${encHeader(a.name)}"`, "Content-Transfer-Encoding: base64",
    `Content-Disposition: attachment; filename="${encHeader(a.name)}"`, "", wrap76(b64(a.data))].join("\r\n"));
  return { mix, tail: b64url([...parts, `--${mix}--`].join("\r\n")) };
}
// The whole message, already in the base64url form Gmail wants.
function mime(from: string, to: string, bcc: string, subject: string, html: string, files: Packed | null, o: { cc?: string; fromName?: string; messageId?: string } = {}): string {
  const alt = "alt" + crypto.randomUUID().replace(/-/g, "");
  const doc = `<!doctype html><html><body style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5;color:#1e252d">${html}</body></html>`;
  const head = [`From: ${encHeader(o.fromName || "CAL ACE Nursing Academy")} <${from}>`, to ? `To: ${to}` : "", o.cc ? `Cc: ${o.cc}` : "", bcc ? `Bcc: ${bcc}` : "", `Subject: ${encHeader(subject)}`,
    o.messageId ? `Message-ID: ${o.messageId}` : "", "MIME-Version: 1.0"].filter(Boolean);
  const altPart = [`--${alt}`, "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", wrap76(b64utf8(htmlToText(html))),
    `--${alt}`, "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "", wrap76(b64utf8(doc)), `--${alt}--`].join("\r\n");
  if (!files) return b64url([...head, `Content-Type: multipart/alternative; boundary="${alt}"`, "", altPart].join("\r\n"));
  // base64 works in groups of 3 bytes: spaces after the closing boundary (allowed there) end this part on a whole group, so the two can be joined.
  const first = [...head, `Content-Type: multipart/mixed; boundary="${files.mix}"`, "", `--${files.mix}`, `Content-Type: multipart/alternative; boundary="${alt}"`, "", altPart].join("\r\n");
  const len = new TextEncoder().encode(first).length + 2;
  return b64url(first + " ".repeat((3 - len % 3) % 3) + "\r\n") + files.tail;
}
async function gmailSend(tok: string, raw: string): Promise<string> {
  const r = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", { method: "POST", headers: { Authorization: `Bearer ${tok}`, "Content-Type": "application/json" },
    body: `{"raw":"${raw}"}` });   // raw is base64url, nothing to escape
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 403 && /insufficient/i.test(JSON.stringify(j))) throw new HttpError(409, "The sending account didn't allow sending. An admin needs to connect it again on the Google Drive page.");
    if (r.status === 429) throw new HttpError(429, "Gmail's daily sending limit was reached. Try again tomorrow.");
    throw new HttpError(502, `Gmail didn't send it: ${j?.error?.message ?? r.status}`);
  }
  return j.id;
}
const validEmail = (e: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e);
const splitList = (s: string) => String(s ?? "").split(/[,;\s]+/).map(x => x.trim().toLowerCase()).filter(validEmail);

async function logSend(row: Record<string, unknown>, studentName: string | null, by: string) {
  await db.from("email_sends").insert(row);
  if (row.student_id && row.status === "sent") await db.from("activity_log").insert({ user_email: by, action: "Email sent", student_id: row.student_id, student_name: studentName, details: String(row.subject ?? "") });
}

// ---------------------------------------------------------------- routes
async function status(req: Request) {
  const me = await requireSender(req).catch(() => null);   // anyone signed in may ask; details only matter to senders
  const data = await sharedBox();
  const since = new Date(Date.now() - 24 * 3600_000).toISOString();
  const { count } = await db.from("email_sends").select("id", { count: "exact", head: true }).eq("status", "sent").gte("sent_at", since);
  const { data: mine } = me ? await db.from("staff_mailboxes").select("account_email").eq("staff_email", me.email).maybeSingle() : { data: null };
  return json(req, { connected: !!data, can_send: !!data, account: data?.account_email ?? null, sent_24h: count ?? 0,
    me: me ? { email: me.email, name: me.name, mailbox: mine?.account_email ?? null } : null });
}
// Who gets copied automatically: from my work email → the school mailbox; from the school mailbox → my work email.
function autoCc(fromMine: boolean, me: Caller, shared: string | null) { return fromMine ? (shared ?? "") : me.email; }
const newMessageId = () => `<${crypto.randomUUID()}@calace-tracker>`;

async function send(req: Request) {
  const c = await requireSender(req);
  const body = await req.json().catch(() => ({}));
  const messages = Array.isArray(body.messages) ? body.messages : [];
  if (!messages.length) throw new HttpError(400, "Nothing to send.");
  if (messages.length > MAX_PER_REQUEST) throw new HttpError(400, `Send at most ${MAX_PER_REQUEST} emails at a time.`);
  // From: "mine" = the signed-in staff member's own work email (if they connected it), otherwise the school mailbox.
  const fromMine = body.from === "mine";
  const shared = await sharedBox();
  const tok = await gmailToken(fromMine ? c.email : undefined); if (!tok.account) throw new HttpError(409, "The connected Google account has no email address.");
  const fromName = fromMine ? `${c.name} · CAL ACE Nursing Academy` : "CAL ACE Nursing Academy";
  const ccAuto = autoCc(fromMine, c, shared?.account_email ?? null);
  const ccExtra = splitList(body.cc), bccExtra = splitList(body.bcc);
  if (ccExtra.length + bccExtra.length > 20) throw new HttpError(400, "Add at most 20 CC and BCC addresses.");
  const atts = await loadAttachments(body.attachments ?? []), packed = pack(atts);
  const results: { to: string; ok: boolean; error?: string }[] = [];
  for (const m of messages) {
    const to = splitList(m.to).join(", "), subject = String(m.subject ?? "").trim(), html = String(m.html ?? "");
    const bcc = [...new Set([...splitList(m.bcc), ...bccExtra])].join(", ");
    const ccList = [...new Set([...(ccAuto ? [ccAuto.toLowerCase()] : []), ...ccExtra])].filter(x => x !== tok.account?.toLowerCase() && !splitList(to).includes(x));
    const cc = m.kind === "test" ? "" : ccList.join(", ");
    if (!to && !bcc) { results.push({ to: String(m.to ?? ""), ok: false, error: "No valid email address" }); continue; }
    if (!subject) throw new HttpError(400, "Add a subject.");
    let student: { id: string; first_name: string; last_name: string } | null = null;
    if (m.student_id) { const { data } = await db.from("students").select("id, first_name, last_name").eq("id", m.student_id).maybeSingle(); student = data; }
    const messageId = newMessageId();
    try {
      const gid = await gmailSend(tok.value, mime(tok.account, to, bcc, subject, html, m.files?.length ? pack([...atts, ...inlineFiles(m.files)]) : packed, { cc, fromName, messageId }));
      await logSend({ student_id: student?.id ?? null, kind: String(m.kind ?? "manual"), subject, sent_by: c.email, sender_name: c.name, from_email: tok.account, to_email: to || bcc, cc: cc || null, bcc: bcc || null,
        message_id: messageId, gmail_id: gid, template_id: m.template_id ?? null, status: "sent", auto: false }, student ? `${student.last_name}, ${student.first_name}` : null, c.email);
      results.push({ to: to || bcc, ok: true });
    } catch (e) {
      if (e instanceof HttpError && (e.status === 409 || e.status === 429)) throw e;   // stop: nothing else will go either
      const msg = e instanceof Error ? e.message : "Failed";
      await db.from("email_sends").insert({ student_id: student?.id ?? null, kind: String(m.kind ?? "manual"), subject, sent_by: c.email, sender_name: c.name, from_email: tok.account, to_email: to || bcc, cc: cc || null, status: "failed", error: msg, auto: false });
      results.push({ to: to || bcc, ok: false, error: msg });
    }
  }
  return json(req, { sent: results.filter(r => r.ok).length, failed: results.filter(r => !r.ok), from: tok.account, cc: ccAuto });
}

// ---------------------------------------------------------------- automatic emails
type Student = Record<string, unknown> & { id: string; first_name: string; last_name: string; email: string | null; program: string; pay_plan: string; cohort_id: number | null; site_id: number | null; schedule: string | null; created_at: string; end_date?: string | null };
const PROGRAM = (p: string) => p === "in_person" ? "CNA In-Person" : "CNA Hybrid";
const REQS: [string, string][] = [["form_283b", "283B form"], ["live_scan", "Live Scan"], ["tb_test", "TB test"], ["physical_exam", "Physical exam"], ["onboarding", "Onboarding letter"], ["valid_id", "Valid ID"]];
const FOLLOW = [["followup_1", "followup_1_at", 1], ["followup_2", "followup_2_at", 3], ["followup_3", "followup_3_at", 7]] as const;
const isoInTZ = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const addDays = (iso: string, n: number) => { const d = new Date(iso + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const longDate = (iso: string) => new Date(iso + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const money = (n: number) => "$" + Math.round(n).toLocaleString("en-US");
// "Group Canyon Springs Post Acute - San Jose" -> "Canyon Springs Post Acute, San Jose" (same rule as the tracker's siteLabel).
const siteLabel = (site?: { name?: string; short_name?: string; city?: string | null }) => {
  if (!site || /^waitlist/i.test(site.name || site.short_name || "")) return "To be assigned";
  const base = String(site.name || site.short_name || "").replace(/^Group\s+/i, "").replace(/\s+-\s+[^-]+$/, "").trim();
  return base + (site.city && !base.includes(site.city) ? ", " + site.city : "");
};

// Every row of a table. Supabase returns at most 1,000 rows per request and says nothing about the rest, so read in pages.
// A failed read stops the run (the next one is 15 minutes later): with payments missing, paid students would look unpaid.
// deno-lint-ignore no-explicit-any
async function everyRow(table: string, select: string, filter: (q: any) => any = q => q): Promise<any[]> {
  // deno-lint-ignore no-explicit-any
  const out: any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await filter(db.from(table).select(select)).order("id").range(from, from + 999);
    if (error) throw new Error(`Couldn't read ${table}: ${error.message}`);
    out.push(...(data ?? [])); if (!data || data.length < 1000) return out;
  }
}

async function auto(req: Request) {
  const key = req.headers.get("x-cron-key") ?? "";
  const { data: ok } = await db.rpc("check_cron_key", { k: key });
  if (!ok) throw new HttpError(401, "Not allowed.");
  const { data: all } = await db.from("email_templates").select("*").eq("auto_on", true);
  const tpls = (all ?? []).filter(t => t.auto_key || t.auto_rule);   // built-in automatic emails, and ones staff added
  if (!tpls.length) return json(req, { sent: 0, note: "No automatic emails are switched on." });
  let tok; try { tok = await gmailToken(); } catch (e) { return json(req, { sent: 0, note: e instanceof Error ? e.message : "Gmail not ready" }); }

  // An email is marked sent just before it goes out, so a run that was cut off can leave one marked sent that never left
  // (no message_id). Free it so this run sends it, once: a second cut-off needs a person to look.
  const CUT = "The run stopped before this email went out.";
  const { data: stuck } = await db.from("email_sends").select("id, student_id, kind").eq("auto", true).eq("status", "sent").is("message_id", null).lt("sent_at", new Date(Date.now() - 10 * 60_000).toISOString()).limit(50);
  for (const x of stuck ?? []) {
    const { data: before } = await db.from("email_sends").select("id").eq("student_id", x.student_id).eq("kind", x.kind).eq("error", CUT).limit(1);
    if (!before?.length) await db.from("email_sends").update({ status: "failed", error: CUT }).eq("id", x.id);
    else console.error("automatic email cut off twice", x.id);
  }

  const [students, pays, { data: cohorts }, { data: sites }, { data: settings }, done] = await Promise.all([
    everyRow("students", "*", q => q.eq("withdrawn", false).eq("dropped", false)),
    everyRow("payments", "id, student_id, amount, created_at", q => q.eq("status", "confirmed")),   // only confirmed payments count as paid
    db.from("cohorts").select("id, start_date, weekday_end, weekend_end"),
    db.from("sites").select("id, short_name, name, city"),
    db.from("settings").select("value").eq("key", "pay_plans").maybeSingle(),
    everyRow("email_sends", "id, student_id, kind", q => q.eq("auto", true).eq("status", "sent")),
  ]);
  const [{ data: rooms }, { data: onb }] = await Promise.all([
    db.from("classrooms").select("cohort_id, site_id, schedule, link, code"),
    db.from("settings").select("value").eq("key", "onboarding_link").maybeSingle(),
  ]);
  // Documents a student uploaded that staff haven't reviewed yet: don't ask the student for them again.
  const waiting = await everyRow("student_files", "id, student_id, kind", q => q.eq("review_status", "pending"));
  const inReview = new Set(waiting.map(f => f.student_id + "|" + (f.kind === "283b_signed" ? "form_283b" : f.kind)));
  const missingOf = (s: Student) => REQS.filter(([k]) => !s[k] && !inReview.has(s.id + "|" + k));
  const onboarding = String((onb?.value as { url?: string } | null)?.url ?? "");
  const plans = (settings?.value ?? {}) as Record<string, Record<string, number>>;
  const paid = new Map<string, number>(), firstPay = new Map<string, string>();
  for (const p of pays) {
    if (Number(p.amount) > 0) { const t = firstPay.get(p.student_id); if (!t || p.created_at < t) firstPay.set(p.student_id, p.created_at); }
    paid.set(p.student_id, (paid.get(p.student_id) ?? 0) + Number(p.amount));
  }
  const sent = new Set(done.map(d => d.student_id + "|" + d.kind));
  const startOf = (s: Student) => (cohorts ?? []).find(c => c.id === s.cohort_id)?.start_date ?? null;
  const endOf = (s: Student): string | null => { if (s.end_date) return String(s.end_date); const c = (cohorts ?? []).find(x => x.id === s.cohort_id);
    return c ? ((s.schedule === "weekend" && c.weekend_end) || c.weekday_end || c.weekend_end || null) : null; };
  const today = isoInTZ(new Date());
  // The same fields the tracker offers under "Insert field" (app.js emailValues / fillEmail), so automatic emails never show a raw {field}.
  const values = (s: Student): Record<string, string> => {
    const start = startOf(s), plan = plans[s.pay_plan] ?? {}, due = Object.values(plan).reduce((t, v) => t + Number(v || 0), 0);
    const missing = missingOf(s).map(([, l]) => l);
    const site = (sites ?? []).find(x => x.id === s.site_id) as { short_name?: string; name?: string; city?: string } | undefined;
    const room = (rooms ?? []).find(r => r.cohort_id === s.cohort_id && r.site_id === s.site_id && r.schedule === s.schedule) as { link?: string; code?: string } | undefined;
    const end = endOf(s);
    return { first_name: s.first_name ?? "", last_name: s.last_name ?? "", program: PROGRAM(s.program), start_date: start ? longDate(start) : "soon",
      schedule: s.schedule === "weekend" ? "weekend" : s.schedule === "weekday" ? "weekday" : "", site: site?.short_name ?? "your clinical site",
      registration: Number(plan.registration) > 0 ? money(Number(plan.registration)) : "", balance: money(Math.max(0, due - (paid.get(s.id) ?? 0))),
      missing_requirements: missing.length ? missing.join(", ") : "nothing", email: s.email ?? "", phone: String(s.phone ?? ""), staff_name: "The CAL ACE team",
      full_name: [s.first_name, s.last_name].filter(Boolean).join(" "),
      clinical_preference: s.schedule === "weekend" ? "Weekend" : s.schedule === "weekday" ? "Weekday" : "To be confirmed",
      clinical_location: siteLabel(site),
      // In-Person: the 2nd day of class; everyone else: 6 days after the start date (docsDue in app.js).
      docs_due: start ? new Date(new Date(start + "T12:00:00Z").getTime() + (s.program === "in_person" ? 1 : 6) * 864e5).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric", year: "numeric" }) : s.program === "in_person" ? "the 2nd day of class" : "6 days after your start date",
      end_date: end ? longDate(end) : "to be confirmed",
      classroom_link: room?.link || "will be shared by your instructor", class_code: room?.code || "will be shared by your instructor",
      onboarding_link: onboarding };
  };
  const MINOR_WAIVER_URL = "https://pdf.ac/wDbZB9Ak7";
  const minor = (s: Student) => { const dob = s.date_of_birth ? String(s.date_of_birth) : "", on = startOf(s) || today; if (!dob) return false;
    const [by, bm, bd] = dob.split("-").map(Number), [y, m, d] = on.split("-").map(Number); let a = y - by; if (m < bm || (m === bm && d < bd)) a--; return a < 18; };
  const section = (k: string, s: Student, html: boolean): string | null => {
    if (k === "minor_waiver_section") return !minor(s) ? "" : html ? `<div style="background:#FFF6DB;border-left:4px solid #E9A23B;border-radius:8px;padding:12px 16px;margin:20px 0"><p style="margin:0 0 8px;font-weight:700;color:#8A5A00">4. Minor Waiver (students under 18)</p><p style="margin:0"><b>Sign the Minor Waiver form:</b> <a href="${MINOR_WAIVER_URL}"><b>${MINOR_WAIVER_URL}</b></a></p></div>` : "Sign the Minor Waiver form: " + MINOR_WAIVER_URL;
    if (k === "classroom_section") { const r = (rooms ?? []).find(x => x.cohort_id === s.cohort_id && x.site_id === s.site_id && x.schedule === s.schedule) as { link?: string; code?: string } | undefined;
      const link = /^https?:\/\//i.test(r?.link || "") ? String(r!.link).trim() : "", code = String(r?.code || "").trim();
      if (!html) return link || code ? `Google Classroom: ${link || "link to follow"}  Class code: ${code || "to follow"}` : "Your Google Classroom link and class code will be shared by your instructor.";
      const rows = link || code ? `<p style="margin:0">Classroom link: ${link ? `<a href="${esc(link)}"><b>${esc(link)}</b></a>` : "<b>to follow</b>"}<br>Class code: <b style="font-size:16px;letter-spacing:1px">${esc(code || "to follow")}</b></p>` : `<p style="margin:0">Your class's Google Classroom link and class code will be shared by your instructor before your first day.</p>`;
      return `<div style="background:#E8F0FE;border-left:4px solid #1A73E8;border-radius:8px;padding:12px 16px;margin:16px 0"><p style="margin:0 0 8px;font-weight:700;color:#174EA6">YOUR GOOGLE CLASSROOM</p>${rows}</div>`; }
    return null;
  };
  // Unknown fields become empty instead of reaching the student as "{something}".
  const fill = (t: string, v: Record<string, string>, html: boolean, s?: Student) => String(t ?? "").replace(/\{(\w+)\}/g, (m, k) => {
    const sec = s ? section(k, s, html) : null; if (sec != null) return sec;
    if (k in v) return html ? esc(v[k]) : v[k];
    console.warn("unknown email field", k); return "";
  }).replace(/ {2,}/g, " ");

  let total = 0, uploaded = 0; const report: Record<string, number> = {};
  for (const t of tpls) {
    const since = t.auto_on_since ? String(t.auto_on_since) : new Date().toISOString();
    const kind: string = t.auto_key ?? ("tpl:" + t.id);
    let list: Student[] = students as Student[];
    list = list.filter(s => s.email && validEmail(String(s.email)) && !sent.has(s.id + "|" + kind));
    const isPaid = (s: Student) => (paid.get(s.id) ?? 0) > 0;
    const f = FOLLOW.find(x => x[0] === t.auto_key);
    if (f) {
      const idx = FOLLOW.indexOf(f);
      list = list.filter(s => !isPaid(s) && !s[f[1]] && s.created_at >= since && FOLLOW.slice(0, idx).every(p => !!s[p[1]])).filter(s => {
        const base = idx === 0 ? s.created_at : String(s[FOLLOW[idx - 1][1]]);
        return addDays(isoInTZ(new Date(base)), f[2]) <= today;
      });
    } else if (t.auto_key === "welcome") {
      list = list.filter(s => isPaid(s) && (firstPay.get(s.id) ?? "") >= since);
    } else if (t.auto_key === "start_reminder" || t.auto_key === "missing_reqs") {
      const days = Number(t.auto_days ?? 0);
      list = list.filter(s => isPaid(s) && startOf(s) && addDays(today, days) === startOf(s));
      if (t.auto_key === "missing_reqs") list = list.filter(s => missingOf(s).length > 0);
    } else if (t.auto_key === "cert_283b") {
      // An admin released the school-signed 283B in the tracker (after this email was switched on).
      list = list.filter(s => !!s.cert_283b_released_at && String(s.cert_283b_released_at) >= since);
    } else if (!t.auto_key && t.auto_rule) {
      // Added by staff. Date-based events fire on one exact day; sign-up and payment events only for students from the switch-on time.
      const r = t.auto_rule as { event?: string; days?: number; audience?: string; program?: string; missing_only?: boolean };
      const days = Math.max(0, Math.min(365, Math.round(Number(r.days ?? 0))));
      if (r.program) list = list.filter(s => s.program === r.program);
      if (r.audience === "paid") list = list.filter(isPaid); else if (r.audience === "unpaid") list = list.filter(s => !isPaid(s));
      if (r.missing_only) list = list.filter(s => missingOf(s).length > 0);
      if (r.event === "before_start") list = list.filter(s => !!startOf(s) && addDays(today, days) === startOf(s));
      else if (r.event === "after_start") list = list.filter(s => !!startOf(s) && addDays(startOf(s)!, days) === today);
      else if (r.event === "after_end") list = list.filter(s => { const e = endOf(s); return !!e && addDays(e, days) === today; });
      else if (r.event === "after_signup") list = list.filter(s => s.created_at >= since && addDays(isoInTZ(new Date(s.created_at)), days) <= today);
      else if (r.event === "first_payment") list = list.filter(s => { const fp = firstPay.get(s.id); return !!fp && fp >= since && addDays(isoInTZ(new Date(fp)), days) <= today; });
      else list = [];
    } else list = [];

    let n = 0;
    const files = list.length ? pack(await loadAttachments(t.attachments ?? [])) : null, size = files?.tail.length ?? 0;
    for (const s of list) {
      if (total >= MAX_AUTO_PER_RUN || (uploaded && uploaded + size > MAX_AUTO_UPLOAD)) break;
      uploaded += size;
      const v = values(s), subject = fill(t.subject, v, false, s), html = fill(t.body_html, v, true, s);
      // Claim the send first so a slow run can't send the same email twice.
      const { error: claimErr } = await db.from("email_sends").insert({ student_id: s.id, kind, subject, sent_by: "Automatic", to_email: s.email, template_id: t.id, status: "sent", auto: true });
      if (claimErr) continue;
      try {
        const mid = newMessageId();
        await gmailSend(tok.value, mime(tok.account!, String(s.email), "", subject, html, files, { messageId: mid }));
        await db.from("email_sends").update({ message_id: mid, from_email: tok.account, sender_name: "Automatic email" }).eq("student_id", s.id).eq("kind", kind).eq("auto", true).eq("status", "sent");
        await db.from("activity_log").insert({ user_email: "Automatic email", action: "Email sent", student_id: s.id, student_name: `${s.last_name}, ${s.first_name}`, details: subject });
        if (f) await db.from("students").update({ [f[1]]: new Date().toISOString() }).eq("id", s.id);
        n++; total++;
      } catch (e) {
        await db.from("email_sends").update({ status: "failed", error: e instanceof Error ? e.message : "Failed" }).eq("student_id", s.id).eq("kind", kind).eq("auto", true).eq("status", "sent");
        if (e instanceof HttpError && (e.status === 409 || e.status === 429)) return json(req, { sent: total, stopped: e.message, report });
      }
    }
    report[t.auto_key ?? t.name] = n;
  }
  return json(req, { sent: total, report });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  const route = new URL(req.url).pathname.split("/").filter(Boolean).pop();
  try {
    if (route === "status" && req.method === "GET") return await status(req);
    if (route === "send" && req.method === "POST") return await send(req);
    if (route === "auto" && req.method === "POST") return await auto(req);
    return json(req, { error: "Not found" }, 404);
  } catch (e) {
    const s = e instanceof HttpError ? e.status : 500;
    if (!(e instanceof HttpError)) console.error(e);
    return json(req, { error: e instanceof Error ? e.message : "Something went wrong." }, s);
  }
});
