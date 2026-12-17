// CAL ACE: Zoom attendance for CNA Hybrid theory (Server-to-Server OAuth app on the CAL ACE Zoom account).
// Secrets: ZOOM_ACCOUNT_ID, ZOOM_CLIENT_ID, ZOOM_CLIENT_SECRET (Supabase → Edge Functions → Secrets).
//
//   POST test                          staff: is Zoom connected, which hosts, are meeting reports available
//   POST create { cohort_id, track, host_email }   staff: make the AM and PM recurring meetings for a start date
//   POST register { cohort_id, track }  staff: give students who don't have one a personal join link
//   POST sync { cohort_id?, track?, all? }   nightly job (x-job-token) or staff: pull Zoom reports and work out hours
//   POST recompute { cohort_id, track, day }   staff: redo one day's credit after matching someone by hand
//
// Credit: one full session per class day = 4 hours. Time connected inside the session window counts (reconnects
// merged); at least the "full_minutes" setting (225 = 3 h 45 min) is a full session. AM and PM never combine.
// Partial sessions and unmatched attendees go to Review Exceptions. Staff decisions and verified days are never changed.

import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ZOOM_ACCOUNT_ID = Deno.env.get("ZOOM_ACCOUNT_ID") ?? "";
const ZOOM_CLIENT_ID = Deno.env.get("ZOOM_CLIENT_ID") ?? "";
const ZOOM_CLIENT_SECRET = Deno.env.get("ZOOM_CLIENT_SECRET") ?? "";
const ALLOWED_ORIGINS = ["https://jpaulcorpuz-gif.github.io", "https://strmera.calacenursingacademy.com", "https://www.calace.one", "http://localhost:5173"];
const TZ = "America/Los_Angeles";
const SESSIONS = { am: { start: "09:00", label: "Morning theory, 9:00 AM - 1:00 PM" }, pm: { start: "17:00", label: "Evening theory, 5:00 PM - 9:00 PM" } } as const;
type Sess = keyof typeof SESSIONS;

const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }
function cors(req: Request): Record<string, string> {
  const o = req.headers.get("origin") ?? "";
  return { "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(o) ? o : ALLOWED_ORIGINS[0], "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-job-token",
    "Access-Control-Allow-Methods": "POST, OPTIONS", "Vary": "Origin" };
}
const json = (req: Request, body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const ptDay = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
function ptISO(day: string, hm: string) {
  const [y, m, d] = day.split("-").map(Number), [H, M] = hm.split(":").map(Number), want = Date.UTC(y, m - 1, d, H, M);
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  let t = want; for (let i = 0; i < 2; i++) { const p = Object.fromEntries(fmt.formatToParts(new Date(t)).map(x => [x.type, x.value])); t += want - Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute); }
  return new Date(t).toISOString();
}

// ---------------------------------------------------------------- who is asking
// d: the class asked for. Instructors can only use the start dates assigned to them; without one, they're refused.
async function staffMe(req: Request, level: number, d: Record<string, any> | null = null) {
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!jwt) throw new HttpError(401, "Please sign in.");
  const { data } = await db.auth.getUser(jwt);
  const email = data?.user?.email?.toLowerCase(); if (!email) throw new HttpError(401, "Your sign-in has expired. Please sign in again.");
  const { data: st } = await db.from("staff").select("email, role, active, permissions").eq("email", email).maybeSingle();
  if (!st?.active) throw new HttpError(403, "This account isn't on the staff list.");
  if (st.role !== "admin" && Number((st.permissions ?? {}).training ?? 0) < level) throw new HttpError(403, "You need Attendance & exams access for this.");
  if (st.role === "instructor") {
    if (!d) throw new HttpError(403, "Only the office can set up Zoom.");
    const { data: mine } = Number(d.cohort_id) ? await db.rpc("class_access_ok", { p_email: email, p_cohort: Number(d.cohort_id), p_track: String(d.track ?? "") || null }) : { data: false };
    if (mine !== true) throw new HttpError(403, "This class isn't assigned to you.");
  }
  return email;
}
async function zoomCfg() {
  const { data } = await db.from("settings").select("value").eq("key", "zoom").maybeSingle(), v = (data?.value ?? {}) as Record<string, any>;
  return { enabled: !!v.enabled, host_email: String(v.host_email || ""), full_minutes: Number(v.full_minutes ?? 225), late_minutes: Number(v.late_minutes ?? 10) };
}

// ---------------------------------------------------------------- the Zoom API
let ztok: { value: string; exp: number } | null = null;
async function zoomToken() {
  if (!ZOOM_ACCOUNT_ID || !ZOOM_CLIENT_ID || !ZOOM_CLIENT_SECRET) throw new HttpError(503, "Zoom isn't connected yet. Add ZOOM_ACCOUNT_ID, ZOOM_CLIENT_ID and ZOOM_CLIENT_SECRET in Supabase secrets.");
  if (ztok && ztok.exp > Date.now() + 60_000) return ztok.value;
  const r = await fetch(`https://zoom.us/oauth/token?grant_type=account_credentials&account_id=${encodeURIComponent(ZOOM_ACCOUNT_ID)}`, { method: "POST", headers: { Authorization: "Basic " + btoa(`${ZOOM_CLIENT_ID}:${ZOOM_CLIENT_SECRET}`) } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new HttpError(502, `Zoom didn't accept the app's keys (${j.reason || j.error || r.status}). Check the three Zoom secrets and that the app is activated.`);
  ztok = { value: j.access_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000 }; return ztok.value;
}
async function zoom(path: string, init: RequestInit = {}) {
  const r = await fetch("https://api.zoom.us/v2" + path, { ...init, headers: { Authorization: "Bearer " + await zoomToken(), "Content-Type": "application/json", ...(init.headers ?? {}) } });
  if (r.status === 204) return {};
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new HttpError(r.status === 404 ? 404 : 502, `Zoom: ${j.message || r.status}`); (e as any).code = j.code; throw e; }
  return j;
}
// Zoom's meeting UUIDs that start with "/" or contain "//" must be encoded twice.
const uuidPath = (u: string) => u.startsWith("/") || u.includes("//") ? encodeURIComponent(encodeURIComponent(u)) : encodeURIComponent(u);

// ---------------------------------------------------------------- who is in the class
const trackOf = (s: Record<string, any>) => s.program === "in_person" ? "in_person" : s.schedule === "weekend" ? "weekend" : "weekday";
async function roster(cohortId: number, track: string) {
  const [{ data: studs }, { data: extra }] = await Promise.all([
    db.from("students").select("id, first_name, last_name, email, program, schedule, withdrawn, dropped").eq("cohort_id", cohortId),
    db.from("lms_members").select("student_id, track").eq("cohort_id", cohortId).eq("kind", "student").is("removed_at", null)]);
  const mine = (studs ?? []).filter(s => !s.withdrawn && !s.dropped && trackOf(s) === track);
  const { data: pays } = mine.length ? await db.from("payments").select("student_id").in("student_id", mine.map(s => s.id)).eq("status", "confirmed").gt("amount", 0) : { data: [] };
  const paid = new Set((pays ?? []).map(p => p.student_id));
  const hand = (extra ?? []).filter(m => !m.track || m.track === track).map(m => m.student_id);
  const handRows = hand.length ? ((await db.from("students").select("id, first_name, last_name, email, withdrawn, dropped").in("id", hand)).data ?? []).filter(s => !s.withdrawn && !s.dropped) : [];
  const out = new Map<string, Record<string, any>>(); [...mine.filter(s => paid.has(s.id)), ...handRows].forEach(s => out.set(s.id, s));
  return [...out.values()];
}
async function classDays(cohortId: number, track: string) {
  const { data } = await db.from("class_days").select("day, kind").eq("cohort_id", cohortId).eq("track", track).in("kind", ["theory", "makeup"]).order("day");
  return (data ?? []) as { day: string; kind: string }[];
}

// ---------------------------------------------------------------- making the meetings
// The recurring series must end after the evening session of the last class day (5 PM Pacific is already the next
// day in UTC), so end it at the end of the following day UTC; any extra day it adds is removed with the non-class days.
const seriesEnd = (last: string) => { const [y, m, d] = last.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + 1, 23, 59)).toISOString().replace(".000Z", "Z"); };
// Make a meeting's occurrences match the class days exactly: extend the series if a class day is missing,
// then remove every occurrence that isn't a class day. Used for new meetings' repair and by "register".
async function fixOccurrences(m: Record<string, any>) {
  const days = await classDays(m.cohort_id, m.track); if (!days.length) return { added: 0, removed: 0 };
  const keep = new Set(days.map(x => x.day)), last = days[days.length - 1].day;
  let full = await zoom(`/meetings/${m.zoom_id}?show_previous_occurrences=true`);
  const have = () => new Set(((full.occurrences ?? []) as { start_time: string }[]).map(o => ptDay(o.start_time)));
  const missing = [...keep].filter(d => !have().has(d) && d >= today());
  if (missing.length && full.recurrence) {
    await zoom(`/meetings/${m.zoom_id}`, { method: "PATCH", body: JSON.stringify({ recurrence: { ...full.recurrence, end_times: undefined, end_date_time: seriesEnd(last) } }) });
    full = await zoom(`/meetings/${m.zoom_id}?show_previous_occurrences=true`);
  }
  let removed = 0; const occ: { id: string; start: string }[] = [];
  for (const o of (full.occurrences ?? []) as { occurrence_id: string; start_time: string; status?: string }[]) {
    if (o.status === "deleted") continue;
    if (keep.has(ptDay(o.start_time))) occ.push({ id: o.occurrence_id, start: o.start_time });
    else if (ptDay(o.start_time) >= today()) { await zoom(`/meetings/${m.zoom_id}?occurrence_id=${encodeURIComponent(o.occurrence_id)}&schedule_for_reminder=false`, { method: "DELETE" }).catch(e => console.error("occurrence", e.message)); removed++; }
  }
  const added = occ.length - (m.occurrences ?? []).length;
  await db.from("zoom_meetings").update({ occurrences: occ }).eq("id", m.id);
  return { added: Math.max(0, added), removed };
}
async function create(req: Request) {
  const me = await staffMe(req, 2), d = await req.json().catch(() => ({}));
  const cohortId = Number(d.cohort_id), track = String(d.track || ""), host = String(d.host_email || (await zoomCfg()).host_email || "").trim();
  if (!cohortId || !["weekday", "weekend"].includes(track)) throw new HttpError(400, "Choose a CNA Hybrid start date and schedule.");
  if (!host) throw new HttpError(400, "Choose the Zoom user who hosts the classes.");
  const { data: c } = await db.from("cohorts").select("id, start_date, program").eq("id", cohortId).maybeSingle();
  if (!c || c.program !== "hybrid") throw new HttpError(400, "Zoom meetings are for CNA Hybrid start dates.");
  const days = await classDays(cohortId, track); if (!days.length) throw new HttpError(409, "This start date has no theory days in Class Configuration.");
  const keep = new Set(days.map(x => x.day)), first = days[0].day, last = days[days.length - 1].day;
  const { data: have } = await db.from("zoom_meetings").select("session").eq("cohort_id", cohortId).eq("track", track).eq("status", "active");
  const made: string[] = [];
  for (const sess of ["am", "pm"] as Sess[]) {
    if ((have ?? []).some(m => m.session === sess)) continue;
    const topic = `CAL ACE CNA Hybrid · start ${c.start_date} · ${track === "weekend" ? "Weekend" : "Weekday"} · ${sess === "am" ? "Morning" : "Evening"} theory`;
    const m = await zoom(`/users/${encodeURIComponent(host)}/meetings`, { method: "POST", body: JSON.stringify({
      topic, type: 8, start_time: `${first}T${SESSIONS[sess].start}:00`, timezone: TZ, duration: 240, agenda: SESSIONS[sess].label + " Pacific. Join with your personal link from the Student Portal.",
      recurrence: { type: 2, repeat_interval: 1, weekly_days: "2,3,4,5,6,7", end_date_time: seriesEnd(last) },
      settings: { approval_type: 0, registration_type: 1, join_before_host: true, jbh_time: 15, waiting_room: false, mute_upon_entry: true, auto_recording: "none",
        registrants_email_notification: false, registrants_confirmation_email: false, meeting_authentication: false } }) });
    // Keep only the real class days (theory and make-up); drop the other weekdays Zoom's weekly pattern adds.
    const full = await zoom(`/meetings/${m.id}?show_previous_occurrences=true`);
    const occ: { id: string; start: string }[] = [];
    for (const o of (full.occurrences ?? []) as { occurrence_id: string; start_time: string }[]) {
      if (keep.has(ptDay(o.start_time))) occ.push({ id: o.occurrence_id, start: o.start_time });
      else await zoom(`/meetings/${m.id}?occurrence_id=${encodeURIComponent(o.occurrence_id)}&schedule_for_reminder=false`, { method: "DELETE" }).catch(e => console.error("occurrence", e.message));
    }
    const { error } = await db.from("zoom_meetings").insert({ cohort_id: cohortId, track, session: sess, zoom_id: String(m.id), topic, host_email: host, join_url: m.join_url, occurrences: occ, created_by: me });
    if (error) throw new HttpError(500, "The meeting was made in Zoom but couldn't be saved: " + error.message);
    made.push(sess === "am" ? "morning" : "evening");
  }
  await db.from("activity_log").insert({ user_email: me, action: "Zoom meetings created", details: `${c.start_date} · ${track} · ${made.join(" and ") || "already there"}` });
  const reg = await registerAll(cohortId, track);
  return json(req, { made, ...reg });
}

// ---------------------------------------------------------------- personal join links
async function registerOne(meeting: Record<string, any>, s: Record<string, any>) {
  if (!s.email) throw new Error("no email");
  const r = await zoom(`/meetings/${meeting.zoom_id}/registrants`, { method: "POST", body: JSON.stringify({ email: s.email, first_name: s.first_name, last_name: s.last_name }) });
  const { data, error } = await db.from("zoom_registrants").upsert({ meeting_id: meeting.id, student_id: s.id, registrant_id: String(r.registrant_id ?? r.id), join_url: r.join_url }, { onConflict: "meeting_id,student_id" }).select().single();
  if (error) throw new Error(error.message);
  return data;
}
async function registerAll(cohortId: number, track: string) {
  const { data: meetings } = await db.from("zoom_meetings").select("*").eq("cohort_id", cohortId).eq("track", track).eq("status", "active");
  const people = await roster(cohortId, track);
  let added = 0; const failed: string[] = [];
  for (const m of meetings ?? []) {
    const { data: regs } = await db.from("zoom_registrants").select("student_id").eq("meeting_id", m.id);
    const have = new Set((regs ?? []).map(r => r.student_id));
    for (const s of people.filter(x => !have.has(x.id))) {
      try { await registerOne(m, s); added++; } catch (e) { failed.push(`${s.first_name} ${s.last_name}: ${(e as Error).message}`); }
    }
  }
  return { registered: added, failed: [...new Set(failed)] };
}
async function register(req: Request) {
  const d = await req.json().catch(() => ({})); await staffMe(req, 2, d);
  // Also check each meeting still has exactly the class days (Class Configuration may have changed, or a day was missed).
  const { data: meetings } = await db.from("zoom_meetings").select("*").eq("cohort_id", Number(d.cohort_id)).eq("track", String(d.track)).eq("status", "active");
  let daysAdded = 0, daysRemoved = 0;
  for (const m of meetings ?? []) { try { const r = await fixOccurrences(m); daysAdded += r.added; daysRemoved += r.removed; } catch (e) { console.error("fix occurrences", (e as Error).message); } }
  return json(req, { ...(await registerAll(Number(d.cohort_id), String(d.track))), days_added: daysAdded, days_removed: daysRemoved });
}

// ---------------------------------------------------------------- reports and credit
type Seg = { student_id: string | null; session: Sess; join_time: string; leave_time: string };
// Minutes connected inside the session window, with overlapping or repeated joins counted once.
function minutesIn(segs: Seg[], day: string, sess: Sess) {
  const start = Date.parse(ptISO(day, SESSIONS[sess].start)), end = start + 240 * 60_000;
  const parts = segs.map(s => [Math.max(start, Date.parse(s.join_time)), Math.min(end, Date.parse(s.leave_time))]).filter(([a, b]) => b > a).sort((a, b) => a[0] - b[0]);
  let total = 0, cur: number[] | null = null;
  for (const p of parts) { if (cur && p[0] <= cur[1]) cur[1] = Math.max(cur[1], p[1]); else { if (cur) total += cur[1] - cur[0]; cur = [...p]; } }
  if (cur) total += cur[1] - cur[0];
  return { minutes: Math.round(total / 6000) / 10, first: parts.length ? parts[0][0] : null, last: parts.length ? Math.max(...parts.map(p => p[1])) : null, joins: parts.length, start, end };
}
async function credit(cohortId: number, track: string, day: string) {
  const cfg = await zoomCfg();
  const { data: meetings } = await db.from("zoom_meetings").select("id, session").eq("cohort_id", cohortId).eq("track", track).eq("status", "active");
  if (!meetings?.length) return { updated: 0 };
  const { data: all } = await db.from("zoom_participation").select("student_id, session, join_time, leave_time, ignored").in("meeting_id", meetings.map(m => m.id)).eq("day", day);
  if (!all?.length) return { updated: 0 };   // no Zoom report for this day yet: nothing is marked
  const segs = all.filter(s => !s.ignored);
  const days = await classDays(cohortId, track), kind = days.find(x => x.day === day)?.kind; if (!kind) return { updated: 0 };
  const people = await roster(cohortId, track);
  const { data: existing } = await db.from("attendance").select("id, student_id, source, verified_at").eq("day", day).eq("kind", kind).in("student_id", people.map(p => p.id));
  const keepAsIs = new Set((existing ?? []).filter(r => r.source === "staff" || r.verified_at).map(r => r.student_id));
  const eveningOver = day < today() || Date.now() > Date.parse(ptISO(day, "21:15"));
  const rows: Record<string, unknown>[] = [];
  for (const s of people) {
    if (keepAsIs.has(s.id)) continue;
    const mine = (segs ?? []).filter(x => x.student_id === s.id) as Seg[];
    const am = minutesIn(mine.filter(x => x.session === "am"), day, "am"), pm = minutesIn(mine.filter(x => x.session === "pm"), day, "pm");
    const best = am.minutes >= pm.minutes ? { sess: "am" as Sess, ...am } : { sess: "pm" as Sess, ...pm };
    const base = { student_id: s.id, cohort_id: cohortId, track, day, kind, source: "zoom", marked_by: "Zoom", detail: { am_minutes: am.minutes, pm_minutes: pm.minutes, am_joins: am.joins, pm_joins: pm.joins } };
    if (best.minutes >= cfg.full_minutes) {
      const flags = [...(best.first && best.first > best.start + cfg.late_minutes * 60_000 ? ["late"] : []), ...(best.last && best.last < best.end - cfg.late_minutes * 60_000 ? ["left_early"] : []), ...(best.joins > 1 ? ["reconnected"] : [])];
      rows.push({ ...base, status: "present", session: best.sess, minutes: best.minutes, credited_hours: 4, flags, note: null });
    } else if (am.minutes > 0 || pm.minutes > 0) {
      if (!eveningOver) continue;   // they may still finish the evening session
      rows.push({ ...base, status: "absent", session: null, minutes: Math.max(am.minutes, pm.minutes), credited_hours: 0, flags: ["partial"], note: `Not a full session: AM ${am.minutes} min, PM ${pm.minutes} min` });
    } else if (eveningOver) {
      rows.push({ ...base, status: "absent", session: null, minutes: 0, credited_hours: 0, flags: ["no_zoom"], note: "Not in the Zoom reports for this day" });
    }
  }
  if (rows.length) { const { error } = await db.from("attendance").upsert(rows, { onConflict: "student_id,day,kind" }); if (error) throw new HttpError(500, error.message); }
  return { updated: rows.length };
}
// Pull the participants report for every past class day of a meeting (or just the last few days for the nightly job).
async function syncMeeting(m: Record<string, any>, since: string | null) {
  const days = new Set((await classDays(m.cohort_id, m.track)).map(x => x.day)), t = today();
  const inst = await zoom(`/past_meetings/${m.zoom_id}/instances`).catch(e => { if ((e as HttpError).status === 404) return { meetings: [] }; throw e; });
  const { data: regs } = await db.from("zoom_registrants").select("registrant_id, student_id").eq("meeting_id", m.id);
  const byReg = new Map((regs ?? []).map(r => [r.registrant_id, r.student_id]));
  const people = await roster(m.cohort_id, m.track), byEmail = new Map(people.filter(p => p.email).map(p => [String(p.email).toLowerCase(), p.id]));
  const touched = new Set<string>();
  for (const i of (inst.meetings ?? []) as { uuid: string; start_time: string }[]) {
    const day = ptDay(i.start_time);
    if (!days.has(day) || day > t || (since && day < since)) continue;
    const { data: manual } = await db.from("zoom_participation").select("participant_key, student_id, matched_by, ignored").eq("meeting_id", m.id).eq("instance_uuid", i.uuid);
    const keep = new Map((manual ?? []).filter(x => x.matched_by === "manual" || x.ignored).map(x => [x.participant_key, x]));
    let token = "", rows: Record<string, unknown>[] = [];
    do {
      const rep = await zoom(`/report/meetings/${uuidPath(i.uuid)}/participants?page_size=300&include_fields=registrant_id${token ? "&next_page_token=" + encodeURIComponent(token) : ""}`);
      for (const p of (rep.participants ?? []) as Record<string, any>[]) {
        if (!p.join_time || !p.leave_time) continue;
        const key = `${p.id || p.user_id || p.name}|${p.join_time}`, k = keep.get(key);
        const reg = p.registrant_id ? byReg.get(String(p.registrant_id)) : undefined, em = p.user_email ? byEmail.get(String(p.user_email).toLowerCase()) : undefined;
        rows.push({ meeting_id: m.id, day, session: m.session, instance_uuid: i.uuid, participant_key: key, name: p.name ?? null, email: p.user_email || null, registrant_id: p.registrant_id || null,
          join_time: p.join_time, leave_time: p.leave_time, duration_sec: p.duration ?? null,
          student_id: k?.matched_by === "manual" ? k.student_id : reg ?? em ?? null, matched_by: k?.matched_by === "manual" ? "manual" : reg ? "registrant" : em ? "email" : null,
          ignored: !!k?.ignored, synced_at: new Date().toISOString() });
      }
      token = rep.next_page_token || "";
    } while (token);
    for (let x = 0; x < rows.length; x += 500) { const { error } = await db.from("zoom_participation").upsert(rows.slice(x, x + 500), { onConflict: "meeting_id,instance_uuid,participant_key" }); if (error) throw new HttpError(500, error.message); }
    touched.add(day);
  }
  await db.from("zoom_meetings").update({ last_synced_at: new Date().toISOString() }).eq("id", m.id);
  return touched;
}
async function sync(req: Request) {
  const tok = req.headers.get("x-job-token"), d = await req.json().catch(() => ({}));
  let by = "Zoom sync";
  if (tok) { const { data: ok } = await db.rpc("zoom_job_ok", { p_token: tok }); if (!ok) throw new HttpError(401, "Not allowed."); }
  else by = await staffMe(req, 2, d);
  const cfg = await zoomCfg();
  if (tok && (!cfg.enabled || !ZOOM_CLIENT_ID)) return json(req, { skipped: "Zoom attendance is turned off." });
  let q = db.from("zoom_meetings").select("*").eq("status", "active");
  if (d.cohort_id) q = q.eq("cohort_id", Number(d.cohort_id)).eq("track", String(d.track));
  const { data: meetings } = await q;
  // The nightly job looks at the last 3 days; staff syncing a start date look at all of its past class days.
  const t = today(), since = tok ? new Date(Date.parse(t + "T12:00:00Z") - 3 * 864e5).toISOString().slice(0, 10) : null;
  const groups = new Map<string, Set<string>>(); let errors: string[] = [];
  for (const m of meetings ?? []) {
    try { const days = await syncMeeting(m, since); const k = `${m.cohort_id}|${m.track}`; if (!groups.has(k)) groups.set(k, new Set()); days.forEach(x => groups.get(k)!.add(x)); }
    catch (e) { errors.push(`${m.topic}: ${(e as Error).message}`); }
  }
  let updated = 0;
  for (const [k, days] of groups) { const [c, tr] = k.split("|"); for (const day of days) updated += (await credit(Number(c), tr, day)).updated; }
  if (!tok || updated) await db.from("activity_log").insert({ user_email: by, action: "Zoom attendance synced", details: `${(meetings ?? []).length} meetings · ${updated} attendance days updated${errors.length ? ` · ${errors.length} problems` : ""}` });
  return json(req, { meetings: (meetings ?? []).length, updated, errors });
}
async function recompute(req: Request) {
  const d = await req.json().catch(() => ({})); await staffMe(req, 2, d);
  return json(req, await credit(Number(d.cohort_id), String(d.track), String(d.day)));
}
async function test(req: Request) {
  await staffMe(req, 1);
  const cfg = await zoomCfg();
  if (!ZOOM_ACCOUNT_ID || !ZOOM_CLIENT_ID || !ZOOM_CLIENT_SECRET) return json(req, { connected: false, problem: "The three Zoom secrets aren't in Supabase yet." });
  try {
    const u = await zoom("/users?status=active&page_size=100");
    const users = ((u.users ?? []) as Record<string, any>[]).map(x => ({ email: x.email, name: `${x.first_name ?? ""} ${x.last_name ?? ""}`.trim(), licensed: x.type === 2 || x.type === 3 }));
    let reports = true, reportProblem = "";
    try { await zoom(`/report/daily`); } catch (e) { reports = false; reportProblem = (e as Error).message; }
    return json(req, { connected: true, users, reports, reportProblem, host_email: cfg.host_email, enabled: cfg.enabled });
  } catch (e) { return json(req, { connected: false, problem: (e as Error).message }); }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  const route = new URL(req.url).pathname.split("/").filter(Boolean).pop();
  try {
    if (route === "test" && req.method === "POST") return await test(req);
    if (route === "create" && req.method === "POST") return await create(req);
    if (route === "register" && req.method === "POST") return await register(req);
    if (route === "sync" && req.method === "POST") return await sync(req);
    if (route === "recompute" && req.method === "POST") return await recompute(req);
    return json(req, { error: "Not found" }, 404);
  } catch (e) {
    const st = e instanceof HttpError ? e.status : 500;
    if (!(e instanceof HttpError)) console.error(e);
    return json(req, { error: e instanceof HttpError ? e.message : "Something went wrong. Please try again." }, st);
  }
});
