// CAL ACE tracker: Communications. Texts, calls, voicemails (Quo) and emails (Gmail) for each student, plus a live feed.
//
// Staff (tracker sign-in)
//   GET  status                       Is Quo set up, which number, can Gmail be read
//   GET  quo-numbers                  admin: the workspace's Quo numbers to choose from
//   POST quo-setup   {phone_number_id} admin: use this number, and (re)create the Quo webhook for live updates
//   POST thread      {student_id}     everything with this student: texts, calls (+summary, voicemail), emails
//   POST call        {call_id}        recording links and transcript for one call
//   POST email       {id}             one email in full (body + attachment list)
//   POST attachment  {message_id, attachment_id}   one attachment (base64)
//   POST sms         {student_id, text}             send a text from the CAL ACE Quo number
// Quo
//   POST webhook                      message.received/delivered, call.completed/missed, call.voicemail/summary.completed
// pg_cron (x-cron-key) or staff
//   POST gmail-sync                   new inbox emails from students into the feed
//
// The Quo API key lives only in the Edge Function secret QUO_API_KEY (Supabase → Edge Functions → Secrets).

import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const QUO_KEY = Deno.env.get("QUO_API_KEY") ?? "";
const CLIENT_ID = Deno.env.get("GOOGLE_CLIENT_ID") ?? "";
const CLIENT_SECRET = Deno.env.get("GOOGLE_CLIENT_SECRET") ?? "";
const QUO = "https://api.quo.com", QUO_VER = "2026-03-30";
const ALLOWED_ORIGINS = ["https://jpaulcorpuz-gif.github.io", "https://strmera.calacenursingacademy.com", "https://www.calace.one", "http://localhost:5173"];
const HOOK_URL = SUPABASE_URL + "/functions/v1/comms/webhook";

const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }
function cors(req: Request): Record<string, string> {
  const o = req.headers.get("origin") ?? "";
  return { "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(o) ? o : ALLOWED_ORIGINS[0], "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-key",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Vary": "Origin" };
}
const json = (req: Request, body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });
const e164 = (p: unknown) => { const d = String(p ?? "").replace(/\D/g, ""); return d.length === 10 ? "+1" + d : d.length === 11 && d[0] === "1" ? "+" + d : d.length > 6 ? "+" + d : ""; };

async function staff(req: Request, admin = false) {
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data } = jwt ? await db.auth.getUser(jwt) : { data: null };
  const email = data?.user?.email?.toLowerCase(); if (!email) throw new HttpError(401, "Please sign in again.");
  const { data: st } = await db.from("staff").select("email, full_name, role, active").eq("email", email).maybeSingle();
  if (!st?.active) throw new HttpError(403, "This account isn't on the staff list.");
  if (st.role === "instructor") throw new HttpError(403, "Instructor accounts can't use this.");
  if (admin && st.role !== "admin") throw new HttpError(403, "Only admins can do this.");
  return { email, name: (st.full_name as string) || email, admin: st.role === "admin" };
}

// ---------------------------------------------------------------- Quo
async function quo(path: string, init: RequestInit = {}) {
  if (!QUO_KEY) throw new HttpError(409, "Quo isn't connected yet. Add the Quo API key in Supabase (Edge Functions → Secrets → QUO_API_KEY).");
  const r = await fetch(QUO + path, { ...init, headers: { Authorization: QUO_KEY, "Quo-Api-Version": QUO_VER, "Content-Type": "application/json", ...(init.headers ?? {}) } });
  if (r.status === 204) return {};
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { console.error("quo", path, r.status, JSON.stringify(j).slice(0, 400)); throw new HttpError(r.status === 401 ? 409 : 502, r.status === 401 ? "Quo didn't accept the API key. Check QUO_API_KEY in Supabase." : `Quo: ${j.message || j.title || "request failed (" + r.status + ")"}`); }
  return j;
}
async function quoSettings() { const { data } = await db.from("settings").select("value").eq("key", "quo").maybeSingle(); return (data?.value ?? {}) as { phone_number_id?: string; phone_number?: string; name?: string; webhook_id?: string }; }
let users: { map: Map<string, string>; emails: Map<string, string>; at: number } | null = null;
async function quoUserList() {
  if (users && Date.now() - users.at < 3600_000) return users;
  const map = new Map<string, string>(), emails = new Map<string, string>(); let after = "";
  for (let i = 0; i < 10; i++) { const j = await quo(`/users?limit=50${after ? "&after=" + encodeURIComponent(after) : ""}`);
    (j.data ?? []).forEach((u: Record<string, string>) => { map.set(u.id, [u.firstName, u.lastName].filter(Boolean).join(" ") || u.email); if (u.email) emails.set(u.email.toLowerCase(), u.id); });
    if (!j.nextCursor) break; after = j.nextCursor; }
  users = { map, emails, at: Date.now() }; return users;
}
async function quoUsers() { return (await quoUserList()).map; }
// Staff ↔ Quo users: the link set on the staff card, otherwise the Quo user with the same email.
async function staffQuo() {
  const { data: staff } = await db.from("staff").select("email, full_name, quo_user_id");
  const list = await quoUserList().catch(() => null);
  const byQuo = new Map<string, string>(), byStaff = new Map<string, string>();
  for (const s of staff ?? []) {
    const q = s.quo_user_id || list?.emails.get(String(s.email).toLowerCase()) || "";
    if (q) { byQuo.set(q, s.full_name || s.email); byStaff.set(String(s.email).toLowerCase(), q); }
  }
  return { byQuo, byStaff, quoNames: list?.map ?? new Map<string, string>() };
}

// ---------------------------------------------------------------- Gmail (calace@cna.school, row 2; row 1 if it has read access)
let gtok: { v: string; exp: number; account: string; read: boolean } | null = null;
async function gmail() {
  if (gtok && gtok.exp > Date.now() + 60_000) return gtok;
  const { data: rows } = await db.from("drive_connection").select("id, refresh_token, account_email, scopes");
  const c = (rows ?? []).find(r => r.id === 2) ?? (rows ?? []).find(r => r.id === 1 && /gmail\.(send|readonly)/.test(String(r.scopes ?? "")));
  if (!c?.refresh_token) return null;
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, refresh_token: c.refresh_token, grant_type: "refresh_token" }) });
  const j = await r.json(); if (!r.ok) return null;
  gtok = { v: j.access_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000, account: c.account_email, read: /gmail\.readonly|gmail\.modify|mail\.google\.com/.test(String(j.scope ?? c.scopes ?? "")) };
  return gtok;
}
async function gapi(path: string) {
  const g = await gmail(); if (!g?.read) throw new HttpError(409, "The tracker can't read the CAL ACE mailbox yet. On the Google Cloud page, connect the sending account again and allow reading email.");
  const r = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/" + path, { headers: { Authorization: `Bearer ${g.v}` } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { console.error("gmail", path, r.status, JSON.stringify(j).slice(0, 300)); throw new HttpError(502, "Gmail didn't answer (" + r.status + ")."); }
  return j;
}
const hdr = (m: { payload?: { headers?: { name: string; value: string }[] } }, n: string) => (m.payload?.headers ?? []).find(h => h.name.toLowerCase() === n.toLowerCase())?.value ?? "";
const addr = (s: string) => (s.match(/<([^>]+)>/)?.[1] ?? s).trim().toLowerCase();
const nameOf = (s: string) => (s.match(/^\s*"?([^"<]+?)"?\s*</)?.[1] ?? s.split("@")[0]).trim();
function b64dec(s: string) { const b = atob(s.replace(/-/g, "+").replace(/_/g, "/")); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return new TextDecoder().decode(u); }
type Part = { mimeType?: string; filename?: string; body?: { data?: string; attachmentId?: string; size?: number }; parts?: Part[] };
function walk(p: Part, out: { html: string; text: string; atts: { id: string; name: string; size: number; type: string }[] }) {
  if (p.filename && p.body?.attachmentId) out.atts.push({ id: p.body.attachmentId, name: p.filename, size: p.body.size ?? 0, type: p.mimeType ?? "" });
  else if (p.mimeType === "text/html" && p.body?.data && !out.html) out.html = b64dec(p.body.data);
  else if (p.mimeType === "text/plain" && p.body?.data && !out.text) out.text = b64dec(p.body.data);
  (p.parts ?? []).forEach(x => walk(x, out));
}

// ---------------------------------------------------------------- staff routes
async function status(req: Request) {
  const me = await staff(req), q = await quoSettings(), g = await gmail().catch(() => null);
  let quoUser: string | null = null;
  if (QUO_KEY && q.phone_number_id) { try { const m = await staffQuo(); const id = m.byStaff.get(me.email); quoUser = id ? (m.quoNames.get(id) ?? id) : null; } catch (_) { /* Quo unreachable */ } }
  return json(req, { quo: { key: !!QUO_KEY, ready: !!(QUO_KEY && q.phone_number_id), phone_number: q.phone_number ?? null, name: q.name ?? null, live: !!q.webhook_id },
    gmail: { connected: !!g, account: g?.account ?? null, can_read: !!g?.read }, admin: me.admin, me: { email: me.email, name: me.name, quo_user: quoUser } });
}
async function quoUsersList(req: Request) {
  await staff(req, true);
  const l = await quoUserList();
  return json(req, { users: [...l.map.entries()].map(([id, name]) => ({ id, name, email: [...l.emails.entries()].find(([, v]) => v === id)?.[0] ?? null })) });
}
async function quoNumbers(req: Request) {
  await staff(req, true);
  const j = await quo("/phone-numbers?limit=50");
  return json(req, { numbers: (j.data ?? []).map((n: Record<string, string>) => ({ id: n.id, name: n.name, number: n.phoneNumber, formatted: n.formattedNumber })) });
}
async function quoSetup(req: Request) {
  const me = await staff(req, true), d = await req.json().catch(() => ({}));
  const nums = (await quo("/phone-numbers?limit=50")).data ?? [];
  const n = nums.find((x: Record<string, string>) => x.id === d.phone_number_id);
  if (!n) throw new HttpError(400, "Choose one of the workspace's Quo numbers.");
  // One webhook for this tracker: remove earlier ones pointing here, then create a fresh one (its signing key is only shown once).
  const hooks = (await quo("/webhooks")).data ?? [];
  for (const h of hooks) if (h.url === HOOK_URL) await quo(`/webhooks/${h.id}`, { method: "DELETE" });
  const created = (await quo("/webhooks", { method: "POST", body: JSON.stringify({ url: HOOK_URL, label: "CAL ACE tracker", resourceIds: [n.id],
    events: ["message.received", "message.delivered", "message.failed", "call.completed", "call.missed", "call.voicemail.completed", "call.summary.completed"] }) })).data;
  await db.rpc("comm_set_secret", { p_name: "quo_webhook_key", p_value: created.key });
  await db.from("settings").upsert({ key: "quo", value: { phone_number_id: n.id, phone_number: n.phoneNumber, name: n.name, webhook_id: created.id }, updated_at: new Date().toISOString() });
  await db.from("activity_log").insert({ user_email: me.email, action: "Quo connected", details: `Texts and calls use ${n.formattedNumber || n.phoneNumber}${n.name ? " (" + n.name + ")" : ""}` });
  return json(req, { ok: true, phone_number: n.phoneNumber, name: n.name });
}

type Item = { id: string; kind: "sms" | "call" | "voicemail" | "email"; direction: string; at: string; [k: string]: unknown };
async function thread(req: Request) {
  await staff(req);
  const d = await req.json().catch(() => ({}));
  const { data: s } = await db.from("students").select("id, first_name, last_name, phone, email").eq("id", d.student_id).maybeSingle();
  if (!s) throw new HttpError(404, "Student not found.");
  const phone = e164(s.phone), email = String(s.email ?? "").trim().toLowerCase(), q = await quoSettings();
  const items: Item[] = [], errors: string[] = [];
  const quoPart = async () => {
    if (!QUO_KEY || !q.phone_number_id) { errors.push(QUO_KEY ? "Choose the Quo number on the Communications page." : "Quo isn't connected yet."); return; }
    if (!phone) { errors.push("This student has no phone number."); return; }
    const pn = `phoneNumberId=${q.phone_number_id}`;
    const [inc, out, calls, sq, { data: sentHere }] = await Promise.all([
      quo(`/messages?${pn}&from=${encodeURIComponent(phone)}&limit=50`), quo(`/messages?${pn}&to=${encodeURIComponent(phone)}&limit=50`),
      quo(`/calls?${pn}&participant=${encodeURIComponent(phone)}&include=summary,voicemail&limit=40`),
      staffQuo().catch(() => ({ byQuo: new Map<string, string>(), byStaff: new Map<string, string>(), quoNames: new Map<string, string>() })),
      db.from("comm_events").select("external_id, data").eq("kind", "sms").eq("direction", "outgoing").eq("student_id", s.id)]);
    // Who sent it: the staff member recorded when it went out from the tracker, else the staff linked to the Quo user, else the Quo user's name.
    const sentBy = new Map((sentHere ?? []).map(e => [e.external_id, (e.data as Record<string, string>)?.by]));
    const nameOf2 = (id?: string | null) => id ? (sq.byQuo.get(id) ?? sq.quoNames.get(id) ?? null) : null;
    for (const m of [...(inc.data ?? []), ...(out.data ?? [])]) items.push({ id: m.id, kind: "sms", direction: m.direction, at: m.createdAt, text: m.text, status: m.status, media: m.media ?? [], by: m.direction === "outgoing" ? (sentBy.get(m.id) ?? nameOf2(m.userId)) : null });
    for (const c of calls.data ?? []) {
      const vm = c.voicemail, sum = c.summary;
      items.push({ id: c.id, kind: vm ? "voicemail" : "call", direction: c.direction, at: c.createdAt, status: c.status, duration: c.duration ?? 0,
        by: nameOf2(c.answeredBy) ?? nameOf2(c.initiatedBy),
        summary: sum && sum.status === "completed" ? { title: sum.title, points: sum.summary ?? [], next: sum.nextSteps ?? [] } : null,
        voicemail: vm ? { url: vm.recordingUrl, transcript: vm.transcript, duration: vm.duration } : null });
    }
  };
  const mailPart = async () => {
    if (!email) { errors.push("This student has no email address."); return; }
    const g = await gmail(); if (!g?.read) { errors.push("Emails need read access to the CAL ACE mailbox (Google Cloud page)."); return; }
    const list = await gapi(`messages?maxResults=30&q=${encodeURIComponent(`from:${email} OR to:${email} OR cc:${email}`)}`);
    const msgs = await Promise.all((list.messages ?? []).map((m: { id: string }) => gapi(`messages/${m.id}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Subject&metadataHeaders=Date&metadataHeaders=Message-ID`)));
    // Emails sent from the tracker carry our Message-ID: look up who sent them (whichever mailbox they used).
    const ids = msgs.map(m => hdr(m, "Message-ID")).filter(Boolean);
    const { data: sends } = ids.length ? await db.from("email_sends").select("message_id, sender_name, sent_by, from_email").in("message_id", ids) : { data: [] };
    const sendBy = new Map((sends ?? []).map(x => [x.message_id, x]));
    const { data: staffRows } = await db.from("staff").select("email, full_name");
    const staffName = new Map((staffRows ?? []).map(x => [String(x.email).toLowerCase(), x.full_name || x.email]));
    const seen = new Set<string>();
    for (const m of msgs) {
      const from = hdr(m, "From"), incoming = addr(from) === email, mid = hdr(m, "Message-ID");
      if (mid && seen.has(mid)) continue; if (mid) seen.add(mid);   // the same email in two mailboxes (sent + CC copy)
      const rec = mid ? sendBy.get(mid) : undefined;
      items.push({ id: m.id, kind: "email", direction: incoming ? "incoming" : "outgoing", at: new Date(Number(m.internalDate)).toISOString(), subject: hdr(m, "Subject") || "(no subject)",
        from: nameOf(from), from_email: addr(from), to: hdr(m, "To"), cc: hdr(m, "Cc"), snippet: m.snippet, thread: m.threadId, atts: (m.payload?.parts ?? []).filter((p: Part) => p.filename).length,
        by: incoming ? null : (rec?.sender_name ?? staffName.get(addr(from)) ?? null), mailbox: incoming ? null : (rec?.from_email ?? addr(from)) });
    }
  };
  await Promise.all([quoPart().catch(e => errors.push(e.message)), mailPart().catch(e => errors.push(e.message))]);
  items.sort((a, b) => b.at.localeCompare(a.at));
  await db.from("comm_events").update({ read_at: new Date().toISOString() }).eq("student_id", s.id).is("read_at", null);
  return json(req, { items, errors, phone, email, quo_number: q.phone_number ?? null });
}
async function callDetail(req: Request) {
  await staff(req); const d = await req.json().catch(() => ({}));
  if (!/^AC/.test(String(d.call_id ?? ""))) throw new HttpError(400, "Unknown call.");
  const [rec, tr, who] = await Promise.all([quo(`/calls/${d.call_id}/recordings?limit=10`), quo(`/calls/${d.call_id}/transcripts?limit=10`), quoUsers().catch(() => new Map<string, string>())]);
  return json(req, { recordings: (rec.data ?? []).filter((r: Record<string, string>) => r.url).map((r: Record<string, unknown>) => ({ url: r.url, type: r.type, duration: r.duration })),
    transcript: (tr.data ?? []).flatMap((t: { dialogue?: { content: string; start: number; actorId?: string; identifier?: string }[] }) => (t.dialogue ?? []).map(x => ({ who: x.actorId ? who.get(x.actorId) ?? "CAL ACE" : "Student", text: x.content, at: x.start }))) });
}
async function emailFull(req: Request) {
  await staff(req); const d = await req.json().catch(() => ({}));
  if (!/^[0-9a-f]+$/i.test(String(d.id ?? ""))) throw new HttpError(400, "Unknown email.");
  const m = await gapi(`messages/${d.id}?format=full`), out = { html: "", text: "", atts: [] as { id: string; name: string; size: number; type: string }[] };
  walk(m.payload ?? {}, out);
  return json(req, { id: m.id, subject: hdr(m, "Subject"), from: hdr(m, "From"), to: hdr(m, "To"), cc: hdr(m, "Cc"), date: new Date(Number(m.internalDate)).toISOString(), message_id: hdr(m, "Message-ID"), html: out.html, text: out.text, atts: out.atts });
}
async function attachment(req: Request) {
  await staff(req); const d = await req.json().catch(() => ({}));
  if (!/^[0-9a-f]+$/i.test(String(d.message_id ?? "")) || !d.attachment_id) throw new HttpError(400, "Unknown attachment.");
  const a = await gapi(`messages/${d.message_id}/attachments/${encodeURIComponent(d.attachment_id)}`);
  return json(req, { data: String(a.data ?? "").replace(/-/g, "+").replace(/_/g, "/") });
}
async function sms(req: Request) {
  const me = await staff(req), d = await req.json().catch(() => ({}));
  const text = String(d.text ?? "").trim(); if (!text) throw new HttpError(400, "Type a message."); if (text.length > 1600) throw new HttpError(400, "Texts can be up to 1,600 characters.");
  const { data: s } = await db.from("students").select("id, first_name, last_name, phone").eq("id", d.student_id).maybeSingle();
  const to = e164(s?.phone); if (!s || !to) throw new HttpError(400, "This student has no phone number.");
  const q = await quoSettings(); if (!q.phone_number_id) throw new HttpError(409, "Choose the Quo number on the Communications page first.");
  // Still from the CAL ACE number; attributed to the sender's own Quo user when they have one on that number.
  const quoUser = (await staffQuo().catch(() => null))?.byStaff.get(me.email) ?? null;
  let sent;
  try { sent = (await quo("/messages", { method: "POST", body: JSON.stringify({ content: text, from: q.phone_number_id, to: [to], ...(quoUser ? { senderUserId: quoUser } : {}) }) })).data; }
  catch (e) { if (!quoUser) throw e; sent = (await quo("/messages", { method: "POST", body: JSON.stringify({ content: text, from: q.phone_number_id, to: [to] }) })).data; }
  const who = `${s.first_name} ${s.last_name}`.trim();
  await db.from("comm_events").upsert({ source: "quo", kind: "sms", direction: "outgoing", external_id: sent.id, phone: to, student_id: s.id, who, preview: text.slice(0, 300), status: sent.status, occurred_at: sent.createdAt, read_at: new Date().toISOString(), read_by: me.email,
    data: { by: me.name, by_email: me.email, quo_user: quoUser, sent_as: sent.userId ?? null } }, { onConflict: "external_id" });
  await db.from("activity_log").insert({ user_email: me.email, action: "Text sent", student_id: s.id, student_name: `${s.last_name}, ${s.first_name}`, details: text.slice(0, 300) });
  return json(req, { ok: true, item: { id: sent.id, kind: "sms", direction: "outgoing", at: sent.createdAt, text, status: sent.status, media: [], by: me.name } });
}

// ---------------------------------------------------------------- Quo webhook
async function verify(req: Request, raw: string) {
  const id = req.headers.get("webhook-id") ?? "", ts = req.headers.get("webhook-timestamp") ?? "", sig = req.headers.get("webhook-signature") ?? "";
  const { data: key } = await db.rpc("comm_secret", { p_name: "quo_webhook_key" });
  if (!key || !id || !ts || !sig) return false;
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
  const bytes = Uint8Array.from(atob(String(key).replace(/^whsec_/, "")), c => c.charCodeAt(0));
  const k = await crypto.subtle.importKey("raw", bytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(`${id}.${ts}.${raw}`)));
  let b = ""; mac.forEach(x => b += String.fromCharCode(x)); const want = btoa(b);
  return sig.split(" ").some(p => { const v = p.split(",")[1] ?? ""; if (v.length !== want.length) return false; let diff = 0; for (let i = 0; i < v.length; i++) diff |= v.charCodeAt(i) ^ want.charCodeAt(i); return diff === 0; });
}
async function who(phone: string, email = "") { const { data } = await db.rpc("comm_match", { p_phone: phone, p_email: email }); return (data ?? [])[0] as { student_id: string; name: string } | undefined; }
async function webhook(req: Request) {
  const raw = await req.text();
  if (!await verify(req, raw)) return new Response("bad signature", { status: 401 });
  const ev = JSON.parse(raw), t = String(ev.type ?? ""), r = ev.data?.resource ?? {}, ctx = ev.data?.context ?? {};
  if (t.startsWith("message.")) {
    const incoming = r.direction === "incoming";
    const phone = incoming ? ctx.senderIdentifier : (ctx.recipientIdentifiers ?? [])[0];
    if (t === "message.received" || incoming) {
      const m = await who(phone ?? "");
      await db.from("comm_events").upsert({ source: "quo", kind: "sms", direction: r.direction, external_id: r.id, phone, student_id: m?.student_id ?? null, who: m?.name ?? phone, preview: String(r.text ?? (r.media?.length ? "Photo" : "")).slice(0, 300), status: r.status, occurred_at: r.createdAt }, { onConflict: "external_id", ignoreDuplicates: true });
    } else await db.from("comm_events").update({ status: r.status ?? t.split(".")[1] }).eq("external_id", r.id);
  } else if (t === "call.completed" || t === "call.missed") {
    let c = r; if (t === "call.missed" || !c.direction) { try { c = (await quo(`/calls/${r.id}`)).data; } catch (_) { /* keep minimal */ } }
    const ext = (ctx.participants?.external ?? [])[0] ?? (c.participants ?? []).map((p: { phoneNumber: string }) => p.phoneNumber).find((p: string) => /^\+/.test(p) && p !== ctx.phoneNumber);
    const phone = typeof ext === "string" ? ext : ext?.phoneNumber ?? ext?.identifier ?? "";
    const missed = t === "call.missed" || ["missed", "no-answer", "unanswered"].includes(String(c.status));
    const m = await who(phone);
    await db.from("comm_events").upsert({ source: "quo", kind: "call", direction: c.direction ?? "incoming", external_id: r.id, phone, student_id: m?.student_id ?? null, who: m?.name ?? phone,
      title: missed ? "Missed call" : (c.direction === "outgoing" ? "Outgoing call" : "Incoming call"), status: missed ? "missed" : c.status, occurred_at: c.createdAt ?? r.createdAt,
      read_at: missed || c.direction !== "outgoing" ? null : new Date().toISOString(), data: { duration: c.duration ?? null } }, { onConflict: "external_id" });
  } else if (t === "call.voicemail.completed") {
    const m = await who(r.from ?? "");
    await db.from("comm_events").upsert({ source: "quo", kind: "voicemail", direction: "incoming", external_id: r.callId ?? r.id, phone: r.from, student_id: m?.student_id ?? null, who: m?.name ?? r.from,
      title: "Voicemail", preview: String(r.transcript ?? "").slice(0, 300), status: "voicemail", occurred_at: r.createdAt, read_at: null, data: { duration: r.duration } }, { onConflict: "external_id" });
  } else if (t === "call.summary.completed") {
    const { data: row } = await db.from("comm_events").select("id, data").eq("external_id", r.callId).maybeSingle();
    if (row) await db.from("comm_events").update({ preview: (r.summary ?? []).join(" ").slice(0, 300), data: { ...(row.data as object), next: r.nextSteps ?? [] } }).eq("id", row.id);
  }
  return new Response("ok");
}

// ---------------------------------------------------------------- Gmail → feed
async function gmailSync(req: Request) {
  const key = req.headers.get("x-cron-key");
  if (key) { const { data: ok } = await db.rpc("check_cron_key", { k: key }); if (!ok) throw new HttpError(401, "Not allowed."); } else await staff(req);
  const g = await gmail(); if (!g?.read) return json(req, { skipped: "no read access" });
  const { data: st } = await db.from("settings").select("value").eq("key", "gmail_feed").maybeSingle();
  const since = Number((st?.value as { since?: number })?.since ?? Math.floor(Date.now() / 1000) - 86400);
  const list = await gapi(`messages?maxResults=50&q=${encodeURIComponent(`in:inbox -from:me after:${since}`)}`);
  let added = 0, newest = since;
  for (const { id } of list.messages ?? []) {
    const m = await gapi(`messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`);
    newest = Math.max(newest, Math.floor(Number(m.internalDate) / 1000));
    const from = hdr(m, "From"), mt = await who("", addr(from));
    if (!mt) continue;   // only emails from people in the tracker
    const { error } = await db.from("comm_events").upsert({ source: "gmail", kind: "email", direction: "incoming", external_id: "gm:" + m.id, email: addr(from), student_id: mt.student_id, who: mt.name,
      title: hdr(m, "Subject") || "(no subject)", preview: String(m.snippet ?? "").slice(0, 300), occurred_at: new Date(Number(m.internalDate)).toISOString(), data: { thread: m.threadId } }, { onConflict: "external_id", ignoreDuplicates: true });
    if (!error) added++;
  }
  await db.from("settings").upsert({ key: "gmail_feed", value: { since: newest }, updated_at: new Date().toISOString() });
  return json(req, { added });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  const route = new URL(req.url).pathname.split("/").filter(Boolean).pop();
  try {
    if (route === "webhook" && req.method === "POST") return await webhook(req);
    if (req.method === "GET" && route === "status") return await status(req);
    if (req.method === "GET" && route === "quo-numbers") return await quoNumbers(req);
    if (req.method === "GET" && route === "quo-users") return await quoUsersList(req);
    if (req.method === "POST") switch (route) {
      case "quo-setup": return await quoSetup(req);
      case "thread": return await thread(req);
      case "call": return await callDetail(req);
      case "email": return await emailFull(req);
      case "attachment": return await attachment(req);
      case "sms": return await sms(req);
      case "gmail-sync": return await gmailSync(req);
    }
    return json(req, { error: "Not found" }, 404);
  } catch (e) {
    const s = e instanceof HttpError ? e.status : 500;
    if (!(e instanceof HttpError)) console.error(e);
    return json(req, { error: e instanceof HttpError ? e.message : "Something went wrong. Please try again." }, s);
  }
});
