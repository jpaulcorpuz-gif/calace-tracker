// CAL ACE: shift messages to staff and instructors (email from the CAL ACE mailbox, text from the Quo number).
//   POST run   the database's job only (x-job-token): sends what is waiting in shift_notices.
// The database decides who gets what and when (supabase/migrations/20261216000002_shifts.sql); this only words and sends it.
// Texts go only to people who typed in their own mobile number and ticked "text me".
import { createClient } from "npm:@supabase/supabase-js@2";

const CLIENT_ID = Deno.env.get("GOOGLE_CLIENT_ID") ?? "", CLIENT_SECRET = Deno.env.get("GOOGLE_CLIENT_SECRET") ?? "", QUO_KEY = Deno.env.get("QUO_API_KEY") ?? "";
const APP = "https://strmera.calacenursingacademy.com/", TZ = "America/Los_Angeles", PHONE = "(408) 256-1347";
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const reply = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });

// ---------------------------------------------------------------- wording
type Shift = { title: string; starts: string; ends: string; place?: string | null; address?: string | null; breaks?: { name?: string; paid?: boolean; minutes?: number }[] };
type Notice = { id: number; email: string; name?: string | null; phone?: string | null; kind: string; data: { shifts: Shift[]; note?: string | null; who?: string; expires_at?: string; ranges?: { start: string; end: string }[] } };
const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: TZ, ...o });
const dayOf = (x: string) => fmt({ weekday: "short", month: "short", day: "numeric" }).format(new Date(x)), timeOf = (x: string) => fmt({ hour: "numeric", minute: "2-digit" }).format(new Date(x));
const when = (s: Shift) => `${dayOf(s.starts)}, ${timeOf(s.starts)} – ${timeOf(s.ends)}`;
const brk = (s: Shift) => (s.breaks ?? []).filter(b => Number(b.minutes) > 0).map(b => `${b.name || "Break"}, ${b.minutes} min ${b.paid ? "paid" : "unpaid"}`).join("; ");
// Time off: whole days, no shift. The office hears about requests, the person hears the answer.
function offWords(n: Notice) {
  const d1 = (x: string) => dayOf(x + "T20:00:00Z"), dates = (n.data.ranges ?? []).map(r => r.start === r.end ? d1(r.start) : `${d1(r.start)} – ${d1(r.end)}`).join(", "), who = n.data.who ?? "Someone", office = n.kind.startsWith("office_");
  const [subject, lead] = ({ office_timeoff: [`Time off request: ${who}, ${dates}`, `${who} asked for time off.`], office_timeoff_back: [`Time off cancelled: ${who}, ${dates}`, `${who} cancelled their approved time off and can work again.`],
    timeoff_yes: [`Time off approved: ${dates}`, "Your time off was approved."], timeoff_no: [`Time off not approved: ${dates}`, "Your time off wasn't approved, or the approval was taken back."] } as Record<string, [string, string]>)[n.kind];
  const note = n.data.note ? (office ? `Their note: ${n.data.note}` : `Note from the office: ${n.data.note}`) : "", first = String(n.name ?? "").includes("@") ? "" : String(n.name ?? "").split(/\s+/)[0], link = APP + (office ? "#schedule" : "#timeclock");
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;color:#1e252d;line-height:1.5"><p>Hi${first && !office ? " " + esc(first) : ""},</p><p>${esc(lead)}</p><p style="border-left:4px solid #0F766E;padding:4px 0 4px 12px"><b>${esc(dates)}</b></p>${note ? `<p>${esc(note)}</p>` : ""}
    <p><a href="${link}" style="display:inline-block;background:#0F766E;color:#fff;text-decoration:none;padding:10px 16px;border-radius:8px;font-weight:bold">${office ? "Open the Schedule" : "Open strmera"}</a></p><p style="color:#5E716E;font-size:13px">Questions? Call or text ${PHONE}.</p><p>CAL ACE Nursing Academy</p></div>`;
  return { subject, html, text: `CAL ACE: ${lead} ${dates}.${note ? " " + note : ""}` };
}
export function words(n: Notice) {
  if (n.kind.includes("timeoff")) return offWords(n);
  const l = n.data.shifts, one = l.length === 1, s = l[0], d = one ? dayOf(s.starts) : "", who = n.data.who ?? "Someone", till = n.data.expires_at ? `${dayOf(n.data.expires_at)}, ${timeOf(n.data.expires_at)}` : "";
  const W: Record<string, [string, string, string]> = {   // subject, first line, button ("" = none)
    assigned: [one ? `Your CAL ACE shift on ${d}` : `Your ${l.length} CAL ACE shifts`, one ? "You're scheduled for this shift. Please confirm that you can make it." : "You're scheduled for these shifts. Please confirm that you can make them.", "Confirm my " + (one ? "shift" : "shifts")],
    reminder: [one ? `Reminder: your CAL ACE shift on ${d}` : `Reminder: your ${l.length} CAL ACE shifts`, one ? "This is a reminder of your shift." : "This is a reminder of your shifts.", "Open my shifts"],
    offer: [`Open CAL ACE shift on ${d}`, `This shift is available. The first person to pick it up gets it${till ? `. The offer ends ${till}` : ""}.`, "See the offer"],
    removed: [`You're no longer on the CAL ACE shift on ${d}`, "The office took you off this shift. You don't need to come in for it.", ""],
    cancelled: [`Cancelled: your CAL ACE shift on ${d}`, "This shift was cancelled. You don't need to come in for it.", ""],
    office_drop: [`Shift dropped: ${who}, ${d}`, `${who} dropped this shift. It needs cover.`, "Open the Schedule"],
    office_problem: [`Shift problem: ${who}, ${d}`, `${who} reported a problem with this shift.`, "Open the Schedule"],
    office_claim: [`Shift picked up: ${who}, ${d}`, `${who} picked up this shift.`, "Open the Schedule"],
    office_decline: [`Shift offer declined: ${d}`, "Everyone you offered this shift to said no. It still needs cover.", "Open the Schedule"],
  };
  const [subject, lead, button] = W[n.kind] ?? W.reminder, office = n.kind.startsWith("office_"), note = n.data.note ? (office ? `Their note: ${n.data.note}` : `Note from the office: ${n.data.note}`) : "";
  const link = APP + (office ? "#schedule" : "#timeclock"), first = String(n.name ?? "").includes("@") ? "" : String(n.name ?? "").split(/\s+/)[0];
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;color:#1e252d;line-height:1.5"><p>Hi${first && !office ? " " + esc(first) : ""},</p><p>${esc(lead)}</p>
    ${l.map(x => `<p style="border-left:4px solid #0F766E;padding:4px 0 4px 12px;margin:0 0 12px"><b>${esc(when(x))}</b><br>${esc(x.title)}${x.place ? `<br>${esc(x.place)}${x.address ? ", " + esc(x.address) : ""}` : ""}${brk(x) ? `<br>Planned breaks: ${esc(brk(x))}` : ""}</p>`).join("")}
    ${note ? `<p>${esc(note)}</p>` : ""}${button ? `<p><a href="${link}" style="display:inline-block;background:#0F766E;color:#fff;text-decoration:none;padding:10px 16px;border-radius:8px;font-weight:bold">${esc(button)}</a></p>` : ""}
    <p style="color:#5E716E;font-size:13px">All times are California time. Questions? Call or text ${PHONE}.</p><p>CAL ACE Nursing Academy</p></div>`;
  const where = (x: Shift) => x.place ? " at " + x.place : "";
  const lines = one ? `${s.title}, ${when(s)}${where(s)}.` : l.slice(0, 5).map(x => `- ${when(x)}${where(x)}`).join("\n") + (l.length > 5 ? `\n- and ${l.length - 5} more` : "");
  const start: Record<string, string> = { assigned: one ? "You're scheduled: " : "Your shifts:\n", reminder: one ? "Reminder: " : "Reminder of your shifts:\n", offer: "Open shift: ", removed: "You're no longer on this shift: ", cancelled: "Shift cancelled: " };
  const text = `CAL ACE: ${start[n.kind] ?? ""}${lines}${n.kind === "assigned" ? `\nPlease confirm: ${link}` : n.kind === "offer" ? `\nFirst come, first served${till ? `, until ${till}` : ""}: ${link}` : ""}`;
  return { subject, html, text };
}

// ---------------------------------------------------------------- sending (same accounts as the other automatic messages)
let tok: { value: string; account: string; exp: number } | null = null;
async function gmailToken() {
  if (tok && tok.exp > Date.now() + 60_000) return tok;
  const { data: rows } = await db.from("drive_connection").select("id, refresh_token, account_email, scopes");
  const c = (rows ?? []).find(r => r.id === 2) ?? (rows ?? []).find(r => r.id === 1 && String(r.scopes ?? "").includes("gmail.send"));
  if (!c?.refresh_token) throw new Error("No Gmail sending account is connected");
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, refresh_token: c.refresh_token, grant_type: "refresh_token" }) });
  const j = await r.json(); if (!r.ok) throw new Error("Gmail sign-in failed");
  return tok = { value: j.access_token, account: c.account_email, exp: Date.now() + (j.expires_in ?? 3600) * 1000 };
}
const b64 = (s: string) => { const b = new TextEncoder().encode(s); let x = ""; for (const c of b) x += String.fromCharCode(c); return btoa(x); };
async function email(to: string, subject: string, html: string) {
  const g = await gmailToken();
  const raw = [`From: =?UTF-8?B?${b64("CAL ACE Nursing Academy")}?= <${g.account}>`, `To: ${to}`, `Subject: =?UTF-8?B?${b64(subject)}?=`, "MIME-Version: 1.0",
    "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "", b64(html)].join("\r\n");
  const r = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", { method: "POST", headers: { Authorization: `Bearer ${g.value}`, "Content-Type": "application/json" },
    body: JSON.stringify({ raw: b64(raw).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") }) });
  if (!r.ok) throw new Error("Gmail " + r.status);
}
async function sms(to: string, text: string) {
  if (!QUO_KEY) throw new Error("Quo isn't connected");
  const { data: q } = await db.from("settings").select("value").eq("key", "quo").maybeSingle(), from = (q?.value ?? {}).phone_number_id; if (!from) throw new Error("No Quo number chosen");
  const r = await fetch("https://api.quo.com/messages", { method: "POST", headers: { Authorization: QUO_KEY, "Quo-Api-Version": "2026-03-30", "Content-Type": "application/json" }, body: JSON.stringify({ content: text, from, to: ["+1" + to] }) });
  if (!r.ok) throw new Error("Quo " + r.status);
}

async function run(req: Request) {
  const p_token = req.headers.get("x-job-token") ?? "", { data, error } = await db.rpc("shift_notices_take", { p_token });
  if (error) return reply({ error: "Not allowed." }, 401);
  let sent = 0; const list = (data ?? []) as Notice[];
  for (const n of list) {
    const w = words(n), got: string[] = [], bad: string[] = [];
    await email(n.email, w.subject, w.html).then(() => got.push("email"), e => bad.push("email: " + (e as Error).message));
    if (n.phone) await sms(n.phone, w.text).then(() => got.push("text"), e => bad.push("text: " + (e as Error).message));
    const { error: de } = await db.rpc("shift_notice_done", { p_token, p_id: n.id, p_ok: got.length > 0, p_info: [got.join(" + "), bad.join("; ")].filter(Boolean).join(". Failed: ") });
    if (de) console.error("notice", n.id, de.message);
    if (got.length) sent++; if (bad.length) console.error("notice", n.id, bad.join("; "));
  }
  return reply({ taken: list.length, sent });
}
if (import.meta.main) Deno.serve(async req => {
  try { if (req.method === "POST" && new URL(req.url).pathname.endsWith("/run")) return await run(req); return reply({ error: "Not found" }, 404); }
  catch (e) { console.error(e); return reply({ error: "Something went wrong." }, 500); }
});
