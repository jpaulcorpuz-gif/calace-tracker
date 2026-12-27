// CAL ACE tracker: view-only Google Classroom. An admin connects the office account once; staff then see its classes in the
// tracker without a Google sign-in. Nothing here can post, grade or change anything in Google Classroom.
//
// Routes (all under /functions/v1/gclassroom/):
//   GET  status        LMS staff  Is the account connected
//   POST connect-url   admin      { return_to } Start the Google sign-in
//   POST exchange      admin      { code, state } from Google's return to the tracker page; we keep offline access
//   POST disconnect    admin      Forget the connection (and revoke it at Google)
//   GET  courses       LMS staff  The account's active and archived classes
//   GET  course?id=    LMS staff  One class: announcements, classwork and materials
//   GET  grades?id=    LMS staff  One class: every student's grade or status on every piece of classwork. Read live, never saved here.
//
// CDPH reviewers can also open status, courses, course and grades, but only for the classes an admin marked for them, without announcements
// or links to live quizzes. The database decides which classes (reviewer_gclassroom).
//
// Deploy with JWT verification OFF (each route checks the staff sign-in itself).
// Secrets (already set for the drive function): GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET.

import { createClient } from "npm:@supabase/supabase-js@2";

const CLIENT_ID = Deno.env.get("GOOGLE_CLIENT_ID") ?? "";
const CLIENT_SECRET = Deno.env.get("GOOGLE_CLIENT_SECRET") ?? "";
const ACCOUNT = "calacelms@gmail.com";   // the only Google account that can be connected (same as GC_ACCOUNT in app.js)
const RETURN_URLS = ["https://www.calace.one/", "https://strmera.calacenursingacademy.com/", "http://localhost:5173/"];
const ALLOWED_ORIGINS = ["https://www.calace.one", "https://strmera.calacenursingacademy.com", "http://localhost:5173"];
const G = "https://www.googleapis.com/auth/";
const SCOPES = ["classroom.courses.readonly", "classroom.announcements.readonly", "classroom.courseworkmaterials.readonly",
  "classroom.coursework.students.readonly", "classroom.topics.readonly", "classroom.rosters.readonly"].map(s => G + s);
// Google has two names for "View course work and grades for students" and can answer with the other one (same consent text).
const ALSO: Record<string, string> = { [G + "classroom.coursework.students.readonly"]: G + "classroom.student-submissions.students.readonly" };
const API = "https://classroom.googleapis.com/v1/";
const PAGE = 100, MAX_PAGES = 5;   // up to 500 of each kind per class

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

class HttpError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) { super(message); this.status = status; this.code = code; }
}
function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") ?? "";
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Vary": "Origin",
  };
}
function json(req: Request, body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders(req), "Content-Type": "application/json", "Cache-Control": "no-store" } });
}

// The same people who can open the Learning Management System in the tracker (pageAllowed in app.js); never instructors.
const jwtOf = (req: Request) => (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
async function requireStaff(req: Request, adminOnly = false): Promise<string> {
  const jwt = jwtOf(req);
  if (!jwt) throw new HttpError(401, "Sign in to the tracker first.");
  const { data, error } = await admin.auth.getUser(jwt);
  const email = data?.user?.email?.toLowerCase();
  if (error || !email) throw new HttpError(401, "Your sign-in has expired. Reload the tracker and sign in again.");
  const { data: staff } = await admin.from("staff").select("role, active, permissions").eq("email", email).maybeSingle();
  if (!staff || !staff.active) throw new HttpError(403, "This account isn't on the staff list.");
  if (staff.role === "admin") return email;
  if (adminOnly) throw new HttpError(403, "Only an admin can do this.");
  if (staff.role === "instructor" || Number(staff.permissions?.training ?? 0) < 1) throw new HttpError(403, "You don't have access to Google Classroom here. Ask an admin.");
  const { data: v2 } = await admin.from("settings").select("value").eq("key", "lms_v2").maybeSingle();
  if ((v2?.value as { students?: unknown } | null)?.students !== true) throw new HttpError(403, "The Learning Management System is open to admins only right now.");
  return email;
}
// Who is looking: staff see every class (null); a CDPH reviewer only the class ids the database gives them. Everyone else is refused.
async function viewer(req: Request): Promise<Set<string> | null> {
  const jwt = jwtOf(req);
  if (jwt) {
    const asUser = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${jwt}` } } });
    const { data } = await asUser.rpc("reviewer_gclassroom");
    if (Array.isArray(data)) { await requireUser(jwt); return new Set(data.map(String)); }
  }
  await requireStaff(req);
  return null;
}
async function requireUser(jwt: string) {
  const { data, error } = await admin.auth.getUser(jwt);
  if (error || !data?.user?.email) throw new HttpError(401, "Your sign-in has expired. Reload the page and sign in again.");
}
// The class in ?id=, if this person may open it.
async function courseId(req: Request): Promise<{ id: string; reviewer: boolean }> {
  const only = await viewer(req), id = new URL(req.url).searchParams.get("id") ?? "";
  if (!/^\d{1,30}$/.test(id)) throw new HttpError(400, "Choose a class first.");
  if (only && !only.has(id)) throw new HttpError(403, "This class isn't open to you.");
  return { id, reviewer: !!only };
}
async function log(user_email: string, action: string, details: string) {
  const { error } = await admin.from("activity_log").insert({ user_email, action, details });
  if (error) console.error("activity_log", error.message);
}

let cached: { value: string; expires: number; at: string } | null = null;
async function googleToken(): Promise<string> {
  const { data, error } = await admin.from("google_classroom_connection").select("refresh_token, connected_at").eq("id", 1).maybeSingle();
  if (error) throw new HttpError(500, "Couldn't check the Google Classroom connection.");
  if (!data) throw new HttpError(409, "Google Classroom isn't connected yet. An admin can connect it on this page.");
  if (cached && cached.at === data.connected_at && cached.expires > Date.now() + 60_000) return cached.value;
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, signal: AbortSignal.timeout(15_000),
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, refresh_token: data.refresh_token, grant_type: "refresh_token" }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (j.error === "invalid_grant") throw new HttpError(409, "The Google Classroom connection has ended. An admin needs to connect it again.");
    console.error("token", j.error); throw new HttpError(502, "Google didn't accept the saved connection. Try again in a few minutes.");
  }
  cached = { value: j.access_token, expires: Date.now() + (j.expires_in ?? 3600) * 1000, at: data.connected_at };
  return cached.value;
}
type Any = Record<string, any>;
async function list(token: string, path: string, key: string, params: Record<string, string> = {}, pages = MAX_PAGES): Promise<{ items: Any[]; more: boolean }> {
  const items: Any[] = []; let next = "";
  for (let i = 0; i < pages; i++) {
    const q = new URLSearchParams({ ...params, pageSize: String(PAGE), ...(next ? { pageToken: next } : {}) });
    const r = await fetch(`${API}${path}?${q}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const msg = String(j?.error?.message ?? "");
      console.error("classroom", path.replace(/\d{5,}/g, "#"), r.status, String(j?.error?.status ?? ""));
      if (r.status === 403 && /has not been used|is disabled|SERVICE_DISABLED/i.test(msg + JSON.stringify(j?.error?.details ?? ""))) throw new HttpError(409, "The Google Classroom API isn't turned on in the school's Google Cloud project yet.");
      if (r.status === 404) throw new HttpError(404, "That class isn't in Google Classroom any more.");
      if (r.status === 401) { cached = null; throw new HttpError(409, "The Google Classroom connection has ended. An admin needs to connect it again."); }
      if (r.status === 403 && /SCOPE_INSUFFICIENT|insufficient authentication scopes/i.test(msg + JSON.stringify(j?.error?.details ?? ""))) throw new HttpError(403, "This needs one more Google permission. An admin has to connect Google Classroom one more time.", "reconnect");
      if (r.status === 403) throw new HttpError(403, "Google didn't allow this. An admin may need to connect again and tick every box.");
      if (r.status === 429) throw new HttpError(429, "Google is busy. Try again in a minute.");
      throw new HttpError(502, `Google Classroom didn't answer (${r.status}). Try again.`);
    }
    items.push(...(j[key] ?? [])); next = j.nextPageToken ?? "";
    if (!next) return { items, more: false };
  }
  return { items, more: true };
}
const https = (u: unknown) => typeof u === "string" && /^https:\/\/[^\s"<>]+$/i.test(u) ? u : null;
function files(ms: unknown) {
  return (Array.isArray(ms) ? ms as Any[] : []).map(m => {
    const [kind, x, url] = m.driveFile ? ["Drive file", m.driveFile.driveFile, m.driveFile.driveFile?.alternateLink] : m.youtubeVideo ? ["Video", m.youtubeVideo, m.youtubeVideo.alternateLink]
      : m.link ? ["Link", m.link, m.link.url] : m.form ? ["Form", m.form, m.form.formUrl] : ["Attachment", {}, null];
    return { kind, title: String(x?.title || url || kind).slice(0, 300), url: https(url) };
  });
}

// Reviewers don't get quiz questions or answers, so links to Google Forms and to answer files are left out for them (same rule as strmera's own quizzes).
const FORMS = /https?:\/\/(?:docs\.google\.com\/(?:[^\s"<>]*\/)?forms\/|forms\.gle\/)[^\s"<>]*/gi;
const isForm = (u: string | null) => !!u && u.search(FORMS) === 0;
const ANSWERS = /\banswers?\b/i;
function forReviewer(x: Any, title = "") {
  const key = ANSWERS.test(title), text = String(x.text).replace(FORMS, "(quiz link not shown)");
  return { ...x, url: null, text: key ? text.replace(/https?:\/\/\S+/gi, "(answers not shown)") : text,
    files: x.files.map((f: Any) => f.kind === "Form" || isForm(f.url) ? { kind: "Quiz, not shown", title: String(f.title).replace(FORMS, "Quiz"), url: null }
      : key || ANSWERS.test(f.title) ? { kind: "Answers, not shown", title: /^https?:/i.test(f.title) ? "Link" : f.title, url: null } : f) };
}

// ---------------------------------------------------------------- routes
async function status(req: Request) {
  const only = await viewer(req);
  const { data, error } = await admin.from("google_classroom_connection").select("account_email, connected_at").eq("id", 1).maybeSingle();
  if (error) throw new HttpError(500, "Couldn't check the Google Classroom connection.");
  if (only) return json(req, { connected: !!data });
  return json(req, { configured: !!(CLIENT_ID && CLIENT_SECRET), connected: !!data, account_email: data?.account_email ?? ACCOUNT, connected_at: data?.connected_at ?? null });
}
async function connectUrl(req: Request) {
  const email = await requireStaff(req, true);
  if (!CLIENT_ID || !CLIENT_SECRET) throw new HttpError(503, "The Google client ID and secret are missing in Supabase.");
  const body = await req.json().catch(() => ({}));
  const returnTo = RETURN_URLS.includes(body.return_to) ? body.return_to : RETURN_URLS[0];
  const state = "gc-" + crypto.randomUUID() + crypto.randomUUID();   // "gc-" tells the tracker page which function to finish with
  await admin.from("google_classroom_states").delete().lt("created_at", new Date(Date.now() - 3600_000).toISOString());
  const { error } = await admin.from("google_classroom_states").insert({ state, created_by: email, return_to: returnTo });
  if (error) throw new HttpError(500, "Couldn't start the Google sign-in.");
  return json(req, { url: "https://accounts.google.com/o/oauth2/v2/auth?" + new URLSearchParams({
    client_id: CLIENT_ID, redirect_uri: returnTo, response_type: "code", scope: [...SCOPES, "openid", "email"].join(" "),
    access_type: "offline", prompt: "select_account consent", state, login_hint: ACCOUNT }) });
}
async function exchange(req: Request) {
  const email = await requireStaff(req, true);
  const { code, state } = await req.json().catch(() => ({}));
  // Deleting the state as it is read means it works only once.
  const { data: st } = await admin.from("google_classroom_states").delete().eq("state", String(state ?? "")).select().maybeSingle();
  if (!st) throw new HttpError(400, "This Google sign-in link is no longer valid. Click Connect again.");
  if (st.created_by !== email) throw new HttpError(403, "Finish the Google sign-in with the same tracker account that started it.");
  if (Date.now() - new Date(st.created_at).getTime() > 15 * 60_000) throw new HttpError(400, "The Google sign-in took too long. Click Connect again.");
  if (!code) throw new HttpError(400, "Google didn't send a sign-in code.");
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, signal: AbortSignal.timeout(15_000),
    body: new URLSearchParams({ code: String(code), client_id: CLIENT_ID, client_secret: CLIENT_SECRET, redirect_uri: st.return_to, grant_type: "authorization_code" }),
  });
  const tok = await r.json().catch(() => ({}));
  if (!r.ok) { console.error("exchange", tok.error); throw new HttpError(502, "Google didn't accept the sign-in. Click Connect again."); }
  let account = "";
  try { const p = JSON.parse(atob(tok.id_token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))); if (p.email_verified) account = String(p.email ?? "").toLowerCase(); } catch { /* checked below */ }
  if (account !== ACCOUNT) throw new HttpError(400, `That was ${account || "another Google account"}. Click Connect again and choose ${ACCOUNT}.`);
  const granted = String(tok.scope ?? "").split(" ");
  const missing = SCOPES.filter(s => !granted.includes(s) && !granted.includes(ALSO[s])).map(s => s.slice(G.length));
  if (missing.length) {
    console.error("exchange: missing", missing.join(" "), "| granted", granted.map(s => s.replace(G, "")).join(" "));   // permission names only
    throw new HttpError(400, `Google didn't include every permission (missing: ${missing.join(", ")}). Click Connect again and tick every Google Classroom box.`);
  }
  if (!tok.refresh_token) throw new HttpError(502, "Google didn't grant lasting access. Click Connect again.");
  const { error } = await admin.from("google_classroom_connection").upsert({ id: 1, refresh_token: tok.refresh_token, account_email: account, connected_by: email, connected_at: new Date().toISOString() });
  if (error) throw new HttpError(500, "Couldn't save the connection.");
  cached = null;
  await log(email, "Google Classroom connected", `${account}, view only`);
  return json(req, { connected: true, account_email: account });
}
async function disconnect(req: Request) {
  const email = await requireStaff(req, true);
  const { data, error } = await admin.from("google_classroom_connection").delete().eq("id", 1).select().maybeSingle();
  if (error) throw new HttpError(500, "Couldn't disconnect. Try again.");
  cached = null;
  if (!data) return json(req, { removed: false });
  // Best effort: the saved access is already gone from here.
  let revoked = false;
  try { revoked = (await fetch("https://oauth2.googleapis.com/revoke", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: data.refresh_token }), signal: AbortSignal.timeout(10_000) })).ok; } catch { /* reported below */ }
  await log(email, "Google Classroom disconnected", data.account_email);
  return json(req, { removed: true, revoked });
}
async function courses(req: Request) {
  const only = await viewer(req);
  if (only && !only.size) return json(req, { more: false, courses: [] });
  const { items, more } = await list(await googleToken(), "courses", "courses", { teacherId: "me" });
  return json(req, { more: more && !only, courses: items.filter(c => (c.courseState === "ACTIVE" || c.courseState === "ARCHIVED") && (!only || only.has(String(c.id)))).map(c => ({
    id: String(c.id), name: String(c.name ?? "Untitled class"), section: c.section ?? "", room: c.room ?? "", archived: c.courseState === "ARCHIVED", url: only ? null : https(c.alternateLink), updated: c.updateTime ?? null })) });
}
// Google gives due times in UTC.
const dueOf = (x: Any) => x.dueDate?.year ? new Date(Date.UTC(x.dueDate.year, x.dueDate.month - 1, x.dueDate.day, x.dueTime?.hours ?? 0, x.dueTime?.minutes ?? 0)).toISOString() : null;
async function course(req: Request) {
  const { id, reviewer } = await courseId(req);
  const t = await googleToken(), p = `courses/${id}/`;
  const [ann, work, mats, topics] = await Promise.all([reviewer ? { items: [], more: false } : list(t, p + "announcements", "announcements"), list(t, p + "courseWork", "courseWork"),
    list(t, p + "courseWorkMaterials", "courseWorkMaterial"), list(t, p + "topics", "topic")]);
  const topic = new Map(topics.items.map(x => [x.topicId, x.name]));
  const base = (x: Any) => { const b = { id: String(x.id), text: String(x.text ?? x.description ?? ""), url: https(x.alternateLink), created: x.creationTime ?? null, files: files(x.materials) }; return reviewer ? forReviewer(b, String(x.title ?? "")) : b; };
  return json(req, { more: ann.more || work.more || mats.more || topics.more,
    announcements: ann.items.map(base),
    work: work.items.map(x => ({ ...base(x), title: x.title ?? "Untitled", topic: topic.get(x.topicId) ?? "", points: x.maxPoints ?? null, kind: x.workType === "ASSIGNMENT" ? "Assignment" : "Question",
      due: dueOf(x) })),
    materials: mats.items.map(x => ({ ...base(x), title: x.title ?? "Untitled", topic: topic.get(x.topicId) ?? "" })) });
}
async function grades(req: Request) {
  const { id } = await courseId(req);
  const t = await googleToken(), p = `courses/${id}/`;
  const [people, work, subs, topics] = await Promise.all([
    list(t, p + "students", "students", { fields: "nextPageToken,students(userId,profile/name)" }),
    list(t, p + "courseWork", "courseWork", { fields: "nextPageToken,courseWork(id,title,topicId,maxPoints,dueDate,dueTime)" }),
    list(t, p + "courseWork/-/studentSubmissions", "studentSubmissions", { fields: "nextPageToken,studentSubmissions(userId,courseWorkId,state,late,assignedGrade,draftGrade)" }, 60),
    list(t, p + "topics", "topic")]);
  const topic = new Map(topics.items.map(x => [x.topicId, x.name])), cells: Record<string, Record<string, unknown>> = {};
  for (const s of people.items) cells[s.userId] = {};   // only students in the class now
  for (const x of subs.items) {
    if (!cells[x.userId]) continue;
    const g = x.assignedGrade ?? x.draftGrade ?? null;
    cells[x.userId][x.courseWorkId] = { grade: g, draft: g !== null && x.assignedGrade == null, done: x.state === "TURNED_IN" || x.state === "RETURNED", late: x.late === true };
  }
  return json(req, { more: people.more || work.more || subs.more,
    students: people.items.map(s => ({ id: String(s.userId), first: String(s.profile?.name?.givenName ?? ""), last: String(s.profile?.name?.familyName ?? ""), full: String(s.profile?.name?.fullName ?? "") })),
    work: work.items.map(x => ({ id: String(x.id), title: String(x.title ?? "Untitled"), topic: topic.get(x.topicId) ?? "", points: x.maxPoints ?? null, due: dueOf(x) })), cells });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(req) });
  const route = new URL(req.url).pathname.split("/").filter(Boolean).pop(), m = `${req.method} ${route}`;
  try {
    if (m === "GET status") return await status(req);
    if (m === "GET courses") return await courses(req);
    if (m === "GET course") return await course(req);
    if (m === "GET grades") return await grades(req);
    if (m === "POST connect-url") return await connectUrl(req);
    if (m === "POST exchange") return await exchange(req);
    if (m === "POST disconnect") return await disconnect(req);
    return json(req, { error: "Not found" }, 404);
  } catch (e) {
    if (e instanceof HttpError) return json(req, { error: e.message, ...(e.code ? { code: e.code } : {}) }, e.status);
    console.error(e instanceof Error ? e.name + ": " + e.message : e);
    const slow = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
    return json(req, { error: slow ? "Google took too long to answer. Try again." : "Something went wrong. Try again." }, slow ? 504 : 500);
  }
});
