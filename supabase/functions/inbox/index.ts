// CAL ACE: Inbox (LMS Part 9). School email inside the tracker and the Student Portal, read and sent through Gmail.
//
// Mailboxes ("box"):
//   school  the shared school mailbox (drive_connection row 2). Staff need the "inbox" permission: 1 read, 2 read and send.
//   mine    the signed-in staff member's own work email (staff_mailboxes), once they connect it with read access.
// Marking read, archiving, starring, trash and drafts need Gmail "modify" access (Google Cloud page: connect again).
//
// Staff routes (tracker sign-in), all POST with JSON unless noted:
//   GET  boxes                                  the mailboxes this person can use, with unread counts
//   list        { box, folder, q?, page? }       folder: inbox | starred | sent | drafts | all | trash
//   thread      { box, id }                      one conversation in full; marks it read
//   attachment  { box, message_id, attachment_id }
//   modify      { box, ids: [thread ids], action }   read | unread | star | unstar | archive | inbox | trash | untrash
//   send        { box, to, cc?, bcc?, subject, html, thread_id?, reply_to?, draft_id?, files?: [{ name, type, data }], keep?: { message_id, ids } }
//   draft       same fields as send (+ draft_id to update): saves a Gmail draft
//   draft-get   { box, draft_id }    draft-delete { box, draft_id }
// Student routes (Student Portal sign-in). Students see only the emails the school mailbox exchanged with them;
// other recipients are never shown. What they write goes into the school mailbox's inbox (Gmail insert), so staff
// answer it like any email and the answer reaches the student's real address too.
//   GET  s-count            unread count for the portal tab
//   GET  s-list             their conversations
//   s-thread   { id, peek? }   one conversation (peek: staff view, doesn't mark it seen)
//   s-attachment { message_id, attachment_id }
//   s-send     { thread_id?, subject?, text }

import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const CLIENT_ID = Deno.env.get("GOOGLE_CLIENT_ID") ?? "";
const CLIENT_SECRET = Deno.env.get("GOOGLE_CLIENT_SECRET") ?? "";
const ALLOWED_ORIGINS = ["https://jpaulcorpuz-gif.github.io", "https://strmera.calacenursingacademy.com", "https://www.calace.one", "https://portal.calacenursingacademy.com", "http://localhost:5173"];
const PAGE = 25, MAX_ATTACH = 20 * 1024 * 1024, MAX_RCPT = 50;
const BLOCKED_EXT = /\.(exe|bat|cmd|com|scr|msi|js|jse|vbs|vbe|ps1|jar|apk|dll|reg|lnk|hta|cpl)$/i;

const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }

function cors(req: Request): Record<string, string> {
  const o = req.headers.get("origin") ?? "";
  return { "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(o) ? o : ALLOWED_ORIGINS[0], "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Vary": "Origin" };
}
const json = (req: Request, body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });

// ---------------------------------------------------------------- who is calling
async function emailOf(req: Request) {
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!jwt) throw new HttpError(401, "Please sign in.");
  const { data } = await db.auth.getUser(jwt);
  const email = data?.user?.email?.toLowerCase();
  if (!email) throw new HttpError(401, "Your sign-in has expired. Please sign in again.");
  return email;
}
type Staff = { email: string; name: string; admin: boolean; perm: number };
async function staff(req: Request): Promise<Staff> {
  const email = await emailOf(req);
  const { data: st } = await db.from("staff").select("full_name, role, active, permissions").eq("email", email).maybeSingle();
  if (!st?.active) throw new HttpError(403, "This account isn't on the staff list.");
  // No saved level: use the role's starting access, as Staff & permissions shows it (app.js ROLE_PRESETS).
  const preset: Record<string, number> = { office: 2, viewer: 1, instructor: 0 };
  return { email, name: (st.full_name as string) || email, admin: st.role === "admin", perm: Number((st.permissions ?? {}).inbox ?? preset[st.role as string] ?? 0) };
}
async function student(req: Request) {
  const email = await emailOf(req);
  const { data: rows } = await db.from("students").select("id, first_name, last_name, email, withdrawn, dropped").ilike("email", email).order("created_at", { ascending: false });
  const s = (rows ?? []).find(r => !r.withdrawn && !r.dropped) ?? (rows ?? [])[0];
  if (!s) throw new HttpError(404, "We couldn't find your student record.");
  return { id: s.id as string, email, name: `${s.first_name ?? ""} ${s.last_name ?? ""}`.trim() || email };
}

// ---------------------------------------------------------------- Gmail access
type Box = { key: string; tok: string; account: string; read: boolean; modify: boolean; send: boolean; fromName: string };
const tokens = new Map<string, { v: string; exp: number; stamp: string }>();
async function token(cacheKey: string, stamp: string, refreshToken: string, mine: boolean) {
  const t = tokens.get(cacheKey); if (t && t.stamp === stamp && t.exp > Date.now() + 60_000) return t.v;
  if (!CLIENT_ID || !CLIENT_SECRET) throw new HttpError(503, "Google isn't set up yet.");
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, refresh_token: refreshToken, grant_type: "refresh_token" }) });
  const j = await r.json();
  if (!r.ok) throw new HttpError(409, j.error === "invalid_grant" ? (mine ? "Google access to your work email was removed. Connect it again on the Google Cloud page." : "Google access to the school mailbox was removed. An admin needs to connect it again on the Google Cloud page.") : `Google sign-in failed: ${j.error_description ?? j.error}`);
  tokens.set(cacheKey, { v: j.access_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000, stamp });
  return j.access_token as string;
}
const scopeFlags = (s: string) => ({ read: /gmail\.(readonly|modify)|mail\.google\.com/.test(s), modify: /gmail\.modify|mail\.google\.com/.test(s), send: /gmail\.(send|modify|compose)|mail\.google\.com/.test(s) });
async function schoolBox(): Promise<Box> {
  const { data: c } = await db.from("drive_connection").select("refresh_token, account_email, scopes, connected_at").eq("id", 2).maybeSingle();
  if (!c?.refresh_token) throw new HttpError(409, "The school mailbox isn't connected. An admin can connect it on the Google Cloud page.");
  return { key: "school", tok: await token("school", String(c.connected_at), c.refresh_token, false), account: String(c.account_email ?? "").toLowerCase(), ...scopeFlags(String(c.scopes ?? "")), fromName: "CAL ACE Nursing Academy" };
}
async function myBox(s: Staff): Promise<Box> {
  const { data: m } = await db.from("staff_mailboxes").select("refresh_token, account_email, scopes, connected_at").eq("staff_email", s.email).maybeSingle();
  if (!m?.refresh_token) throw new HttpError(409, "Your work email isn't connected. Connect it on the Google Cloud page.");
  return { key: "mine", tok: await token("mine:" + s.email, String(m.connected_at), m.refresh_token, true), account: String(m.account_email ?? "").toLowerCase(), ...scopeFlags(String(m.scopes ?? "")), fromName: s.name };
}
// level 1 = read, 2 = change or send
async function openBox(s: Staff, key: unknown, level: 1 | 2): Promise<Box> {
  if (key === "mine") { const b = await myBox(s); if (!b.read) throw new HttpError(409, "Your work email was connected for sending only. Connect it again on the Google Cloud page and allow reading email."); return b; }
  if (key !== "school") throw new HttpError(400, "Unknown mailbox.");
  if (!s.admin && s.perm < level) throw new HttpError(403, level > 1 ? "You can read the school mailbox but not send from it. Ask an admin for School inbox edit access." : "You don't have access to the school mailbox. Ask an admin for School inbox access.");
  const b = await schoolBox();
  if (!b.read) throw new HttpError(409, "The tracker can't read the school mailbox yet. An admin needs to connect it again on the Google Cloud page and allow reading email.");
  return b;
}
const needModify = (b: Box) => { if (!b.modify) throw new HttpError(409, `This needs one more Google permission. ${b.key === "mine" ? "Connect your work email" : "An admin needs to connect the school mailbox"} again on the Google Cloud page and allow managing email.`); };

async function gm(b: Box, path: string, init: RequestInit = {}) {
  const r = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/" + path, { ...init, headers: { Authorization: `Bearer ${b.tok}`, ...(init.body ? { "Content-Type": "application/json" } : {}), ...(init.headers ?? {}) } });
  if (r.status === 204) return {};
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = String(j?.error?.message ?? "");
    if (r.status === 403 && /insufficient|scope/i.test(msg)) throw new HttpError(409, "Gmail needs more permission for this. Connect the mailbox again on the Google Cloud page.");
    if (r.status === 404) throw new HttpError(404, "That email is no longer in the mailbox.");
    if (r.status === 429) throw new HttpError(429, "Gmail is busy. Try again in a minute.");
    console.error("gmail", path.split("?")[0], r.status, msg.slice(0, 200));
    throw new HttpError(502, "Gmail didn't answer (" + r.status + ").");
  }
  return j;
}

// ---------------------------------------------------------------- message helpers
type Hdrs = { headers?: { name: string; value: string }[] };
type Part = { mimeType?: string; filename?: string; headers?: { name: string; value: string }[]; body?: { data?: string; attachmentId?: string; size?: number }; parts?: Part[] };
type Msg = { id: string; threadId: string; labelIds?: string[]; snippet?: string; internalDate?: string; payload?: Part & Hdrs };
const hdr = (m: Msg, n: string) => (m.payload?.headers ?? []).find(h => h.name.toLowerCase() === n.toLowerCase())?.value ?? "";
const addr = (s: string) => (s.match(/<([^>]+)>/)?.[1] ?? s).trim().toLowerCase();
const nameOf = (s: string) => { const n = s.match(/^\s*"?([^"<]+?)"?\s*</)?.[1]; return (n ?? s.split("@")[0]).trim(); };
// "A <a@x>, "B, C" <b@x>" → addresses, respecting quoted commas
const addrList = (s: string) => (String(s ?? "").match(/("[^"]*"|[^,])+/g) ?? []).map(x => x.trim()).filter(Boolean);
const people = (s: string) => addrList(s).map(x => ({ name: nameOf(x), email: addr(x) })).filter(p => p.email.includes("@"));
function b64dec(s: string) { const b = atob(s.replace(/-/g, "+").replace(/_/g, "/")); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return new TextDecoder().decode(u); }
type Att = { id: string; name: string; size: number; type: string };
function walk(p: Part, out: { html: string; text: string; atts: Att[] }) {
  if (p.filename && p.body?.attachmentId) out.atts.push({ id: p.body.attachmentId, name: p.filename, size: p.body.size ?? 0, type: p.mimeType ?? "" });
  else if (p.mimeType === "text/html" && p.body?.data && !out.html) out.html = b64dec(p.body.data);
  else if (p.mimeType === "text/plain" && p.body?.data && !out.text) out.text = b64dec(p.body.data);
  (p.parts ?? []).forEach(x => walk(x, out));
}
const when = (m: Msg) => new Date(Number(m.internalDate ?? 0)).toISOString();
const META = ["From", "To", "Cc", "Bcc", "Subject", "Date"].map(h => "metadataHeaders=" + h).join("&");
const isId = (s: unknown) => /^[0-9a-f]{6,40}$/i.test(String(s ?? ""));

// ---------------------------------------------------------------- building email
const b64 = (bytes: Uint8Array) => { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
const b64utf8 = (s: string) => b64(new TextEncoder().encode(s));
const b64url = (s: string) => b64utf8(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const wrap76 = (s: string) => s.replace(/(.{76})/g, "$1\r\n");
const encHeader = (s: string) => /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64utf8(s)}?=`;
const clean = (s: unknown, n = 998) => String(s ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, n);
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" } as Record<string, string>)[c]);
function htmlToText(html: string) {
  return html.replace(/<(style|script)[\s\S]*?<\/\1>/gi, "").replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|li|h\d|blockquote|tr)>/gi, "\n").replace(/<li[^>]*>/gi, "• ").replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\n{3,}/g, "\n\n").trim();
}
type FileAtt = { name: string; type: string; data: Uint8Array };
const fmtAddrs = (list: { name: string; email: string }[]) => list.map(p => p.name && p.name !== p.email.split("@")[0] ? `${encHeader(p.name.replace(/"/g, ""))} <${p.email}>` : p.email).join(", ");
function mime(o: { from: string; fromName: string; to: string; cc?: string; bcc?: string; subject: string; html: string; text?: string; atts?: FileAtt[]; extra?: string[]; domain: string }) {
  const alt = "alt" + crypto.randomUUID().replace(/-/g, ""), mix = "mix" + crypto.randomUUID().replace(/-/g, "");
  const doc = `<!doctype html><html><body style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5;color:#1e252d">${o.html}</body></html>`;
  const head = [`From: ${encHeader(o.fromName)} <${o.from}>`, o.to ? `To: ${o.to}` : "", o.cc ? `Cc: ${o.cc}` : "", o.bcc ? `Bcc: ${o.bcc}` : "", `Subject: ${encHeader(o.subject)}`,
    `Date: ${new Date().toUTCString().replace("GMT", "+0000")}`, `Message-ID: <inbox.${crypto.randomUUID()}@${o.domain}>`, ...(o.extra ?? []), "MIME-Version: 1.0"].filter(Boolean);
  const altPart = [`--${alt}`, "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", wrap76(b64utf8(o.text ?? htmlToText(o.html))),
    `--${alt}`, "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "", wrap76(b64utf8(doc)), `--${alt}--`].join("\r\n");
  const atts = o.atts ?? [];
  if (!atts.length) return [...head, `Content-Type: multipart/alternative; boundary="${alt}"`, "", altPart].join("\r\n");
  const parts = atts.map(a => [`--${mix}`, `Content-Type: ${a.type || "application/octet-stream"}; name="${encHeader(a.name.replace(/"/g, ""))}"`, "Content-Transfer-Encoding: base64",
    `Content-Disposition: attachment; filename="${encHeader(a.name.replace(/"/g, ""))}"`, "", wrap76(b64(a.data))].join("\r\n"));
  return [...head, `Content-Type: multipart/mixed; boundary="${mix}"`, "", `--${mix}`, `Content-Type: multipart/alternative; boundary="${alt}"`, "", altPart, ...parts, `--${mix}--`].join("\r\n");
}
const validEmail = (e: string) => /^[^@\s<>",;]+@[^@\s<>",;]+\.[^@\s<>",;]+$/.test(e);
function recipients(s: unknown) {
  const raw = addrList(String(s ?? "").replace(/;/g, ","));
  const bad = raw.find(x => !validEmail(addr(x)));
  if (bad) throw new HttpError(400, `This doesn't look like an email address: ${bad.slice(0, 80)}`);
  const seen = new Set<string>();
  return raw.map(x => ({ name: x.includes("<") ? nameOf(x) : "", email: addr(x) })).filter(p => !seen.has(p.email) && !!seen.add(p.email));
}
const draftId = (v: unknown) => { const s = String(v ?? ""); if (!/^r?-?[0-9a-z]{6,40}$/i.test(s)) throw new HttpError(400, "Unknown draft."); return s; };
// Files: new uploads (base64 from the browser) plus attachments kept from an email being forwarded or a draft.
async function files(b: Box, d: Record<string, unknown>): Promise<FileAtt[]> {
  const out: FileAtt[] = []; let total = 0;
  const add = (f: FileAtt) => {
    if (BLOCKED_EXT.test(f.name)) throw new HttpError(415, `${f.name} can't be sent: that kind of file is blocked by Gmail.`);
    total += f.data.length; if (total > MAX_ATTACH) throw new HttpError(413, "Attachments are over 20 MB in total.");
    out.push(f);
  };
  for (const f of (Array.isArray(d.files) ? d.files : []).slice(0, 10)) {
    const bin = atob(String((f as Record<string, unknown>)?.data ?? "")); const data = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) data[i] = bin.charCodeAt(i);
    add({ name: clean((f as Record<string, unknown>).name, 150) || "attachment", type: clean((f as Record<string, unknown>).type, 100) || "application/octet-stream", data });
  }
  const keep = d.keep as { message_id?: string; ids?: string[] } | undefined;
  if (keep && isId(keep.message_id) && Array.isArray(keep.ids) && keep.ids.length) {
    const m = await gm(b, `messages/${keep.message_id}?format=full`) as Msg; const w = { html: "", text: "", atts: [] as Att[] }; walk(m.payload ?? {}, w);
    for (const a of w.atts.filter(a => keep.ids!.includes(a.id)).slice(0, 10)) {
      const j = await gm(b, `messages/${m.id}/attachments/${encodeURIComponent(a.id)}`);
      const bin = atob(String(j.data ?? "").replace(/-/g, "+").replace(/_/g, "/")); const data = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) data[i] = bin.charCodeAt(i);
      add({ name: a.name, type: a.type, data });
    }
  }
  return out;
}
// Everything send and draft share: recipients, threading headers, the raw message.
async function compose(s: Staff, b: Box, d: Record<string, unknown>, forDraft: boolean) {
  const to = recipients(d.to), cc = recipients(d.cc), bcc = recipients(d.bcc);
  if (!forDraft && !to.length) throw new HttpError(400, "Add at least one recipient.");
  if (to.length + cc.length + bcc.length > MAX_RCPT) throw new HttpError(400, `Up to ${MAX_RCPT} recipients per email.`);
  const subject = clean(d.subject, 250) || (forDraft ? "" : "(no subject)");
  const html = String(d.html ?? "").slice(0, 400_000);
  let threadId = isId(d.thread_id) ? String(d.thread_id) : undefined; const extra: string[] = [];
  if (isId(d.reply_to)) {
    const o = await gm(b, `messages/${d.reply_to}?format=metadata&metadataHeaders=Message-ID&metadataHeaders=References`) as Msg;
    const mid = hdr(o, "Message-ID"); threadId = o.threadId;
    if (mid) extra.push(`In-Reply-To: ${clean(mid)}`, `References: ${clean((hdr(o, "References") + " " + mid).trim(), 4000)}`);
  }
  const atts = await files(b, d);
  const raw = mime({ from: b.account, fromName: b.fromName, to: fmtAddrs(to), cc: fmtAddrs(cc), bcc: fmtAddrs(bcc), subject, html, atts, extra, domain: b.account.split("@")[1] || "calace" });
  return { raw: b64url(raw), threadId, to, cc, bcc, subject, mid: raw.match(/^Message-ID: (.+)$/m)?.[1] ?? "" };
}

// ---------------------------------------------------------------- staff routes
async function boxes(req: Request) {
  const s = await staff(req); const out: Record<string, unknown>[] = [];
  const unread = async (b: Box) => { try { return Number((await gm(b, "labels/INBOX")).threadsUnread ?? 0); } catch { return null; } };
  if (s.admin || s.perm >= 1) {
    try { const b = await schoolBox(); out.push({ key: "school", label: "School mailbox", account: b.account, can_read: b.read, can_modify: b.modify, can_send: (s.admin || s.perm >= 2) && b.send, unread: b.read ? await unread(b) : null }); }
    catch (e) { out.push({ key: "school", label: "School mailbox", account: null, error: (e as Error).message }); }
  }
  const { data: m } = await db.from("staff_mailboxes").select("account_email").eq("staff_email", s.email).maybeSingle();
  if (m) {
    try { const b = await myBox(s); out.push({ key: "mine", label: "My email", account: b.account, can_read: b.read, can_modify: b.modify, can_send: b.send, unread: b.read ? await unread(b) : null }); }
    catch (e) { out.push({ key: "mine", label: "My email", account: m.account_email, error: (e as Error).message }); }
  }
  return json(req, { boxes: out, me: { email: s.email, name: s.name }, can_connect_mine: !m });
}

const FOLDERS: Record<string, { labels?: string; q?: string; trash?: boolean }> = {
  inbox: { labels: "INBOX" }, starred: { labels: "STARRED" }, sent: { labels: "SENT" }, all: { q: "-in:drafts" }, trash: { labels: "TRASH", trash: true },
};
async function list(req: Request) {
  const s = await staff(req); const d = await req.json().catch(() => ({}));
  const b = await openBox(s, d.box, 1);
  const q = clean(d.q, 300), page = clean(d.page, 200);
  if (d.folder === "drafts") {
    const r = await gm(b, `drafts?maxResults=${PAGE}${q ? "&q=" + encodeURIComponent(q) : ""}${page ? "&pageToken=" + encodeURIComponent(page) : ""}`);
    const items = await Promise.all((r.drafts ?? []).map(async (x: { id: string }) => {
      const g = await gm(b, `drafts/${x.id}?format=metadata`).catch(() => null); if (!g) return null; const m = g.message as Msg;
      return { draft_id: x.id, id: m.threadId, message_id: m.id, subject: hdr(m, "Subject") || "(no subject)", who: people(hdr(m, "To")).map(p => p.name || p.email).join(", ") || "(no recipients)", snippet: m.snippet ?? "", date: when(m), count: 1, unread: false, starred: false, draft: true };
    }));
    return json(req, { threads: items.filter(Boolean), next: r.nextPageToken ?? null });
  }
  const f = FOLDERS[String(d.folder)] ?? FOLDERS.inbox;
  const params = new URLSearchParams({ maxResults: String(PAGE) });
  if (f.labels) params.append("labelIds", f.labels);
  const qq = [f.q, q].filter(Boolean).join(" "); if (qq) params.set("q", qq);
  if (f.trash) params.set("includeSpamTrash", "true");
  if (page) params.set("pageToken", page);
  const r = await gm(b, "threads?" + params);
  const items = await Promise.all((r.threads ?? []).map(async (t: { id: string }) => {
    const g = await gm(b, `threads/${t.id}?format=metadata&${META}`).catch(() => null); if (!g) return null;
    const ms = ((g.messages ?? []) as Msg[]).filter(m => !(m.labelIds ?? []).includes("DRAFT"));
    if (!ms.length) return null;
    const last = ms[ms.length - 1], first = ms[0];
    const senders: string[] = [];
    for (const m of ms) { const p = people(hdr(m, "From"))[0]; const n = p ? (p.email === b.account ? "me" : p.name || p.email) : ""; if (n && !senders.includes(n)) senders.push(n); }
    const sentView = d.folder === "sent";
    return { id: t.id, subject: hdr(first, "Subject") || "(no subject)", who: sentView ? "To: " + people(hdr(last, "To")).map(p => p.name || p.email).join(", ") : senders.slice(-3).join(", "),
      snippet: last.snippet ?? "", date: when(last), count: ms.length, unread: ms.some(m => (m.labelIds ?? []).includes("UNREAD")), starred: ms.some(m => (m.labelIds ?? []).includes("STARRED")),
      inbox: ms.some(m => (m.labelIds ?? []).includes("INBOX")), files: ms.some(m => m.payload?.mimeType === "multipart/mixed") };
  }));
  return json(req, { threads: items.filter(Boolean), next: r.nextPageToken ?? null, estimate: r.resultSizeEstimate ?? null });
}

async function thread(req: Request) {
  const s = await staff(req); const d = await req.json().catch(() => ({}));
  if (!isId(d.id)) throw new HttpError(400, "Unknown conversation.");
  const b = await openBox(s, d.box, 1);
  const g = await gm(b, `threads/${d.id}?format=full`);
  const ms = ((g.messages ?? []) as Msg[]).filter(m => !(m.labelIds ?? []).includes("DRAFT"));
  const emails = new Set<string>();
  const out = ms.map(m => {
    const w = { html: "", text: "", atts: [] as Att[] }; walk(m.payload ?? {}, w);
    const from = people(hdr(m, "From"))[0] ?? { name: "", email: "" };
    [from, ...people(hdr(m, "To")), ...people(hdr(m, "Cc"))].forEach(p => p.email && emails.add(p.email));
    return { id: m.id, from, to: people(hdr(m, "To")), cc: people(hdr(m, "Cc")), bcc: from.email === b.account ? people(hdr(m, "Bcc")) : [], subject: hdr(m, "Subject"), date: when(m),
      html: w.html, text: w.html ? "" : w.text, atts: w.atts, unread: (m.labelIds ?? []).includes("UNREAD"), starred: (m.labelIds ?? []).includes("STARRED"),
      portal: /student/i.test(hdr(m, "X-CALACE-Portal")), mine: from.email === b.account };
  });
  // Students among the people in this conversation, so staff can jump to their record.
  emails.delete(b.account);
  const { data: st } = emails.size ? await db.from("students").select("id, first_name, last_name, email").in("email", [...emails]) : { data: [] };
  const studentsBy: Record<string, { id: string; name: string }> = {};
  for (const x of st ?? []) studentsBy[String(x.email).toLowerCase()] = { id: x.id, name: `${x.first_name} ${x.last_name}` };
  if (b.modify && out.some(m => m.unread)) await gm(b, `threads/${d.id}/modify`, { method: "POST", body: JSON.stringify({ removeLabelIds: ["UNREAD"] }) }).catch(() => {});
  const labels = new Set(ms.flatMap(m => m.labelIds ?? []));
  return json(req, { id: d.id, subject: out[0]?.subject || "(no subject)", messages: out, students: studentsBy, inbox: labels.has("INBOX"), trash: labels.has("TRASH"), starred: labels.has("STARRED"), account: b.account });
}

async function attachment(req: Request) {
  const s = await staff(req); const d = await req.json().catch(() => ({}));
  if (!isId(d.message_id) || !d.attachment_id) throw new HttpError(400, "Unknown attachment.");
  const b = await openBox(s, d.box, 1);
  const a = await gm(b, `messages/${d.message_id}/attachments/${encodeURIComponent(String(d.attachment_id))}`);
  return json(req, { data: String(a.data ?? "").replace(/-/g, "+").replace(/_/g, "/") });
}

const ACTIONS: Record<string, { add?: string[]; remove?: string[]; path?: string }> = {
  read: { remove: ["UNREAD"] }, unread: { add: ["UNREAD"] }, star: { add: ["STARRED"] }, unstar: { remove: ["STARRED"] },
  archive: { remove: ["INBOX"] }, inbox: { add: ["INBOX"] }, trash: { path: "trash" }, untrash: { path: "untrash" },
};
async function modify(req: Request) {
  const s = await staff(req); const d = await req.json().catch(() => ({}));
  const a = ACTIONS[String(d.action)]; if (!a) throw new HttpError(400, "Unknown action.");
  const ids = (Array.isArray(d.ids) ? d.ids : []).filter(isId).slice(0, 50); if (!ids.length) throw new HttpError(400, "Choose an email first.");
  const b = await openBox(s, d.box, d.action === "read" || d.action === "unread" ? 1 : 2); needModify(b);
  for (const id of ids) {
    if (a.path) await gm(b, `threads/${id}/${a.path}`, { method: "POST" });
    else await gm(b, `threads/${id}/modify`, { method: "POST", body: JSON.stringify({ addLabelIds: a.add ?? [], removeLabelIds: a.remove ?? [] }) });
  }
  if (b.key === "school" && (d.action === "trash" || d.action === "untrash")) await db.from("activity_log").insert({ user_email: s.email, action: d.action === "trash" ? "School email moved to trash" : "School email restored", details: `${ids.length} conversation${ids.length === 1 ? "" : "s"}` });
  return json(req, { ok: true, count: ids.length });
}

async function send(req: Request) {
  const s = await staff(req); const d = await req.json().catch(() => ({}));
  const b = await openBox(s, d.box, 2);
  if (!b.send) throw new HttpError(409, "This mailbox wasn't connected with permission to send.");
  const c = await compose(s, b, d, false);
  const r = await gm(b, "messages/send", { method: "POST", body: JSON.stringify({ raw: c.raw, ...(c.threadId ? { threadId: c.threadId } : {}) }) });
  if (d.draft_id) await gm(b, `drafts/${draftId(d.draft_id)}`, { method: "DELETE" }).catch(() => {});
  // Students who got it: recorded like other tracker emails, so their Communications history shows who sent it.
  const all = [...c.to, ...c.cc, ...c.bcc].map(p => p.email);
  const { data: st } = await db.from("students").select("id, first_name, last_name, email").in("email", all);
  for (const x of st ?? []) {
    await db.from("email_sends").insert({ student_id: x.id, kind: "inbox", subject: c.subject, sent_by: s.email, to_email: x.email, status: "sent", from_email: b.account, sender_name: s.name, message_id: c.mid, gmail_id: r.id });
    await db.from("activity_log").insert({ user_email: s.email, action: "Email sent", student_id: x.id, student_name: `${x.first_name} ${x.last_name}`, details: c.subject });
  }
  if (b.key === "school" && !(st ?? []).length) await db.from("activity_log").insert({ user_email: s.email, action: "Email sent from the school mailbox", details: `${c.subject} (${all.length} recipient${all.length === 1 ? "" : "s"})` });
  return json(req, { id: r.id, thread_id: r.threadId });
}

async function draft(req: Request) {
  const s = await staff(req); const d = await req.json().catch(() => ({}));
  const b = await openBox(s, d.box, 2); needModify(b);
  const c = await compose(s, b, d, true);
  const body = JSON.stringify({ message: { raw: c.raw, ...(c.threadId ? { threadId: c.threadId } : {}) } });
  const id = d.draft_id ? draftId(d.draft_id) : "";
  const r = id ? await gm(b, `drafts/${id}`, { method: "PUT", body }).catch(async (e: HttpError) => { if (e.status === 404) return await gm(b, "drafts", { method: "POST", body }); throw e; })
    : await gm(b, "drafts", { method: "POST", body });
  return json(req, { draft_id: r.id, message_id: r.message?.id ?? null });
}
async function draftGet(req: Request) {
  const s = await staff(req); const d = await req.json().catch(() => ({}));
  const b = await openBox(s, d.box, 2);
  const g = await gm(b, `drafts/${draftId(d.draft_id)}?format=full`); const m = g.message as Msg;
  const w = { html: "", text: "", atts: [] as Att[] }; walk(m.payload ?? {}, w);
  const body = w.html ? (w.html.match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? w.html) : esc(w.text).replace(/\n/g, "<br>");
  return json(req, { draft_id: g.id, message_id: m.id, thread_id: m.threadId, to: hdr(m, "To"), cc: hdr(m, "Cc"), bcc: hdr(m, "Bcc"), subject: hdr(m, "Subject"), html: body, atts: w.atts });
}
async function draftDelete(req: Request) {
  const s = await staff(req); const d = await req.json().catch(() => ({}));
  const b = await openBox(s, d.box, 2); needModify(b);
  await gm(b, `drafts/${draftId(d.draft_id)}`, { method: "DELETE" });
  return json(req, { ok: true });
}

// ---------------------------------------------------------------- student routes
// A message is the student's when their address is the sender or a recipient (To, Cc or Bcc).
const involves = (m: Msg, e: string) => [hdr(m, "From"), hdr(m, "To"), hdr(m, "Cc"), hdr(m, "Bcc")].some(h => people(h).some(p => p.email === e));
const studentQ = (e: string) => `{from:${e} to:${e} cc:${e} bcc:${e}} -in:drafts -in:chats`;
async function portalBox() {
  const b = await schoolBox();
  if (!b.read) throw new HttpError(409, "School email isn't available in the portal yet. Text us at (408) 256-1347.");
  return b;
}
async function seenAt(id: string) { const { data } = await db.from("inbox_portal").select("seen_at").eq("student_id", id).maybeSingle(); return data?.seen_at as string | undefined; }

async function sCount(req: Request) {
  const st = await student(req); const b = await portalBox().catch(() => null); if (!b) return json(req, { unread: 0 });
  const seen = await seenAt(st.id);
  const after = seen ? ` after:${Math.floor(new Date(seen).getTime() / 1000)}` : " newer_than:30d";
  const r = await gm(b, `threads?maxResults=20&q=${encodeURIComponent(`{to:${st.email} cc:${st.email} bcc:${st.email}} -from:${st.email} -in:drafts${after}`)}`).catch(() => ({}));
  return json(req, { unread: (r.threads ?? []).length });
}
async function sList(req: Request) {
  const st = await student(req); const b = await portalBox();
  const [r, seen] = await Promise.all([gm(b, `threads?maxResults=30&q=${encodeURIComponent(studentQ(st.email))}`), seenAt(st.id)]);
  const items = await Promise.all((r.threads ?? []).map(async (t: { id: string }) => {
    const g = await gm(b, `threads/${t.id}?format=metadata&${META}`).catch(() => null); if (!g) return null;
    const ms = ((g.messages ?? []) as Msg[]).filter(m => !(m.labelIds ?? []).includes("DRAFT") && involves(m, st.email)); if (!ms.length) return null;
    const last = ms[ms.length - 1], from = people(hdr(last, "From"))[0];
    const lastIn = [...ms].reverse().find(m => people(hdr(m, "From"))[0]?.email !== st.email);
    return { id: t.id, subject: hdr(ms[0], "Subject") || "(no subject)", who: from?.email === st.email ? "You" : (from?.name || "CAL ACE"), snippet: last.snippet ?? "", date: when(last), count: ms.length,
      unread: !!lastIn && (!seen || when(lastIn) > seen), theirs: !!lastIn, mine: ms.some(m => people(hdr(m, "From"))[0]?.email === st.email) };   // theirs / mine: the Inbox and Sent lists
  }));
  return json(req, { threads: items.filter(Boolean), school: b.account });
}
async function sThread(req: Request) {
  const st = await student(req); const d = await req.json().catch(() => ({}));
  if (!isId(d.id)) throw new HttpError(400, "Unknown conversation.");
  const b = await portalBox();
  const g = await gm(b, `threads/${d.id}?format=full`);
  const ms = ((g.messages ?? []) as Msg[]).filter(m => !(m.labelIds ?? []).includes("DRAFT") && involves(m, st.email));
  if (!ms.length) throw new HttpError(404, "That conversation isn't available.");
  const out = ms.map(m => {
    const w = { html: "", text: "", atts: [] as Att[] }; walk(m.payload ?? {}, w); const from = people(hdr(m, "From"))[0];
    const mine = from?.email === st.email;
    // Other recipients are never shown to the student.
    return { id: m.id, mine, from: mine ? "You" : (from?.name || "CAL ACE"), subject: hdr(m, "Subject"), date: when(m), html: w.html, text: w.html ? "" : w.text, atts: w.atts };
  });
  if (!d.peek) await db.from("inbox_portal").upsert({ student_id: st.id, seen_at: new Date().toISOString() });
  return json(req, { id: d.id, subject: out[0].subject || "(no subject)", messages: out });
}
async function sAttachment(req: Request) {
  const st = await student(req); const d = await req.json().catch(() => ({}));
  if (!isId(d.message_id) || !d.attachment_id) throw new HttpError(400, "Unknown attachment.");
  const b = await portalBox();
  const m = await gm(b, `messages/${d.message_id}?format=metadata&${META}`) as Msg;
  if (!involves(m, st.email) || (m.labelIds ?? []).includes("DRAFT")) throw new HttpError(404, "That file isn't available.");
  const a = await gm(b, `messages/${d.message_id}/attachments/${encodeURIComponent(String(d.attachment_id))}`);
  return json(req, { data: String(a.data ?? "").replace(/-/g, "+").replace(/_/g, "/") });
}
async function sSend(req: Request) {
  const st = await student(req); const d = await req.json().catch(() => ({}));
  const text = String(d.text ?? "").replace(/\r\n/g, "\n").trim().slice(0, 5000);
  if (!text) throw new HttpError(400, "Write a message first.");
  const hourAgo = new Date(Date.now() - 3600_000).toISOString();
  const { count } = await db.from("inbox_portal_sent").select("id", { count: "exact", head: true }).eq("student_id", st.id).gte("created_at", hourAgo);
  if ((count ?? 0) >= 10) throw new HttpError(429, "You've sent 10 messages in the last hour. Please wait a bit, or text us at (408) 256-1347.");
  const b = await portalBox(); needModify(b);
  let subject = clean(d.subject, 200), threadId: string | undefined; const extra = ["X-CALACE-Portal: student"];
  if (isId(d.thread_id)) {
    const g = await gm(b, `threads/${d.thread_id}?format=metadata&${META}&metadataHeaders=Message-ID&metadataHeaders=References`);
    const ms = ((g.messages ?? []) as Msg[]).filter(m => !(m.labelIds ?? []).includes("DRAFT") && involves(m, st.email));
    if (!ms.length) throw new HttpError(404, "That conversation isn't available.");
    const last = ms[ms.length - 1], mid = hdr(last, "Message-ID"); threadId = String(d.thread_id);
    const s0 = hdr(ms[0], "Subject") || "Message from the Student Portal"; subject = /^re:/i.test(s0) ? s0 : "Re: " + s0;
    if (mid) extra.push(`In-Reply-To: ${clean(mid)}`, `References: ${clean((hdr(last, "References") + " " + mid).trim(), 4000)}`);
  }
  if (!subject) subject = "Message from the Student Portal";
  const html = `<p>${esc(text).replace(/\n/g, "<br>")}</p><p style="color:#5e718d;font-size:12px">Sent from the CAL ACE Student Portal. Your reply goes to ${esc(st.email)}.</p>`;
  const raw = mime({ from: st.email, fromName: st.name, to: b.account, subject, html, text: text + `\n\nSent from the CAL ACE Student Portal.`, extra, domain: "portal.calace" });
  const r = await gm(b, "messages?internalDateSource=receivedTime", { method: "POST", body: JSON.stringify({ raw: b64url(raw), labelIds: ["INBOX", "UNREAD"], ...(threadId ? { threadId } : {}) }) });
  await db.from("inbox_portal_sent").insert({ student_id: st.id, gmail_id: r.id, thread_id: r.threadId, subject });
  await db.from("inbox_portal").upsert({ student_id: st.id, seen_at: new Date().toISOString() });
  await db.from("activity_log").insert({ user_email: st.email, action: "Student wrote to the school (portal Inbox)", student_id: st.id, student_name: st.name, details: subject });
  return json(req, { id: r.id, thread_id: r.threadId });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  const route = new URL(req.url).pathname.split("/").filter(Boolean).pop();
  try {
    if (req.method === "GET") {
      if (route === "boxes") return await boxes(req);
      if (route === "s-count") return await sCount(req);
      if (route === "s-list") return await sList(req);
    } else if (req.method === "POST") {
      switch (route) {
        case "list": return await list(req);
        case "thread": return await thread(req);
        case "attachment": return await attachment(req);
        case "modify": return await modify(req);
        case "send": return await send(req);
        case "draft": return await draft(req);
        case "draft-get": return await draftGet(req);
        case "draft-delete": return await draftDelete(req);
        case "s-thread": return await sThread(req);
        case "s-attachment": return await sAttachment(req);
        case "s-send": return await sSend(req);
      }
    }
    return json(req, { error: "Not found" }, 404);
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    if (!(e instanceof HttpError)) console.error(e);
    return json(req, { error: e instanceof Error ? e.message : "Something went wrong." }, status);
  }
});
