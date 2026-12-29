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
//   GET  open?id=&item=&file=     LMS staff  A Drive file attached to that classwork (item: w, m or a + its id): its name, how to show it and a
//                                            link that works for a few hours. For a folder: what's inside. The person needs no Google sign-in.
//   GET  file?t=                  that link  Streams the file itself. The link is signed here and names one file only.
//
// CDPH reviewers can also open status, courses, course, grades and open, but only for the classes an admin marked for them, without announcements
// or links to live quizzes or answer files. The database decides which classes (reviewer_gclassroom).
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
  "classroom.coursework.students.readonly", "classroom.topics.readonly", "classroom.rosters.readonly", "drive.readonly"].map(s => G + s);
// Google has two names for "View course work and grades for students" and can answer with the other one (same consent text).
const ALSO: Record<string, string> = { [G + "classroom.coursework.students.readonly"]: G + "classroom.student-submissions.students.readonly" };
const API = "https://classroom.googleapis.com/v1/", DRIVE = "https://www.googleapis.com/drive/v3/files";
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
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, range",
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

let cached: { value: string; expires: number; at: string; files: boolean } | null = null;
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
  cached = { value: j.access_token, expires: Date.now() + (j.expires_in ?? 3600) * 1000, at: data.connected_at, files: String(j.scope ?? "").split(" ").includes(G + "drive.readonly") };
  return cached.value;
}
type Any = Record<string, any>;
function refused(status: number, j: Any, path: string): never {
  const msg = String(j?.error?.message ?? "");
  console.error("classroom", path.replace(/\d{5,}/g, "#"), status, String(j?.error?.status ?? ""));
  if (status === 403 && /has not been used|is disabled|SERVICE_DISABLED/i.test(msg + JSON.stringify(j?.error?.details ?? ""))) throw new HttpError(409, "The Google Classroom API isn't turned on in the school's Google Cloud project yet.");
  if (status === 404) throw new HttpError(404, "That class isn't in Google Classroom any more.");
  if (status === 401) { cached = null; throw new HttpError(409, "The Google Classroom connection has ended. An admin needs to connect it again."); }
  if (status === 403 && /SCOPE_INSUFFICIENT|insufficient authentication scopes/i.test(msg + JSON.stringify(j?.error?.details ?? ""))) throw new HttpError(403, "This needs one more Google permission. An admin has to connect Google Classroom one more time.", "reconnect");
  if (status === 403) throw new HttpError(403, "Google didn't allow this. An admin may need to connect again and tick every box.");
  if (status === 429) throw new HttpError(429, "Google is busy. Try again in a minute.");
  throw new HttpError(502, `Google Classroom didn't answer (${status}). Try again.`);
}
async function list(token: string, path: string, key: string, params: Record<string, string> = {}, pages = MAX_PAGES): Promise<{ items: Any[]; more: boolean }> {
  const items: Any[] = []; let next = "";
  for (let i = 0; i < pages; i++) {
    const q = new URLSearchParams({ ...params, pageSize: String(PAGE), ...(next ? { pageToken: next } : {}) });
    const r = await fetch(`${API}${path}?${q}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) refused(r.status, j, path);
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
  // Files open here once the connection includes Google's "see your Drive files" permission.
  let files = false;
  if (data) try { await googleToken(); files = !!cached?.files; } catch { /* the class list says what's wrong */ }
  if (only) return json(req, { connected: !!data, files });
  return json(req, { files, configured: !!(CLIENT_ID && CLIENT_SECRET), connected: !!data, account_email: data?.account_email ?? ACCOUNT, connected_at: data?.connected_at ?? null });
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
    throw new HttpError(400, `Google didn't include every permission (missing: ${missing.join(", ")}). Click Connect again and tick every box.`);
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

// ---------------------------------------------------------------- files
// Drive ids in a web address: a file, a Google Doc, Sheet or Slides, or a folder. Not forms.
const DRIVE_URL = /https?:\/\/(?:drive|docs)\.google\.com\/(?!(?:[^\s"<>]*\/)?forms\/)[^\s"<>]*?(?:\/d\/|\/folders\/|[?&]id=)([\w-]{10,})/g;
const driveIds = (s: unknown) => [...String(s ?? "").matchAll(DRIVE_URL)].map(m => m[1]);
const FOLDER = "application/vnd.google-apps.folder", SHORTCUT = "application/vnd.google-apps.shortcut", NATIVE = "application/vnd.google-apps.";
const PRINTS = ["document", "spreadsheet", "presentation", "drawing"].map(k => NATIVE + k);   // Google makes a copy of these
// The page draws a Sheet or a Doc from Google's web copy (a zip), so it still looks like one. Slides have no such copy: PDF.
const COPY: Record<string, [string, string]> = { [NATIVE + "spreadsheet"]: ["sheet", "application/zip"], [NATIVE + "document"]: ["doc", "application/zip"], [NATIVE + "drawing"]: ["view", "image/png"] };
const LINKED = ["anyoneWithLink", "anyone"];   // Drive's own ids for "Anyone with the link"
const FIELDS = "id,name,mimeType,size,parents,trashed,shortcutDetails,permissionIds,webViewLink";
async function drive(token: string, path: string): Promise<Any> {
  const r = await fetch(DRIVE + path, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) });
  const j = await r.json().catch(() => ({}));
  if (r.ok) return j;
  const why = JSON.stringify(j?.error ?? "");
  console.error("drive", r.status, String(j?.error?.status ?? ""));
  if (/SCOPE_INSUFFICIENT|insufficientPermissions|insufficient authentication scopes/i.test(why)) throw new HttpError(403, "Opening files here needs one more Google permission. An admin has to connect Google Classroom one more time.", "reconnect");
  if (/SERVICE_DISABLED|accessNotConfigured/i.test(why)) throw new HttpError(409, "The Google Drive API isn't turned on in the school's Google Cloud project yet.");
  if (r.status === 404 || r.status === 403) throw new HttpError(404, `This file was deleted, or it isn't shared with ${ACCOUNT}.`);
  if (r.status === 401) { cached = null; throw new HttpError(409, "The Google Classroom connection has ended. An admin needs to connect it again."); }
  if (r.status === 429) throw new HttpError(429, "Google is busy. Try again in a minute.");
  throw new HttpError(502, `Google Drive didn't answer (${r.status}). Try again.`);
}
const about = (token: string, id: string) => drive(token, `/${encodeURIComponent(id)}?supportsAllDrives=true&fields=${FIELDS}`);
const hidden = (name: unknown, mime: unknown) => ANSWERS.test(String(name)) || mime === NATIVE + "form";   // from CDPH reviewers

// The signed link: only this function can make one, and it opens one file until it runs out.
const KEY = crypto.subtle.importKey("raw", new TextEncoder().encode("gclassroom-file:" + Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
const b64 = (u: Uint8Array) => btoa(Array.from(u, c => String.fromCharCode(c)).join("")).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
async function ticket(x: Any) {
  const p = b64(new TextEncoder().encode(JSON.stringify(x)));
  return p + "." + b64(new Uint8Array(await crypto.subtle.sign("HMAC", await KEY, new TextEncoder().encode(p))));
}
async function readTicket(s: string): Promise<Any> {
  try {
    const [p, sig] = s.split(".");
    if (await crypto.subtle.verify("HMAC", await KEY, unb64(sig), new TextEncoder().encode(p))) { const x = JSON.parse(new TextDecoder().decode(unb64(p))); if (x.exp > Date.now()) return x; }
  } catch { /* refused below */ }
  throw new HttpError(403, "This link has run out. Open the file again from the class.");
}

async function open(req: Request) {
  const { id, reviewer } = await courseId(req), q = new URL(req.url).searchParams, want = q.get("file") ?? "";
  const m = (q.get("item") ?? "").match(/^([wma])(\d{1,30})$/);
  if (!m || !/^[\w-]{10,200}$/.test(want)) throw new HttpError(400, "Choose a file first.");
  if (reviewer && m[1] === "a") throw new HttpError(403, "This file isn't open to you.");
  const t = await googleToken(), path = `courses/${id}/${{ w: "courseWork", m: "courseWorkMaterials", a: "announcements" }[m[1]]}/${m[2]}`;
  const r = await fetch(API + path, { headers: { Authorization: `Bearer ${t}` }, signal: AbortSignal.timeout(20_000) }), x = await r.json().catch(() => ({}));
  if (!r.ok) refused(r.status, x, path);
  // The same view of the classwork this person gets on the page: only what it links to can be opened.
  let shown: Any = { url: null, text: String(x.text ?? x.description ?? ""), files: files(x.materials) };
  if (reviewer) shown = forReviewer(shown, String(x.title ?? ""));
  const ok = new Set([...shown.files.flatMap((f: Any) => driveIds(f.url)), ...driveIds(shown.text)]);
  let f = await about(t, want);
  // Not attached itself: it must sit inside an attached folder.
  for (let at = f, n = 0; !ok.has(String(at.id)); n++) {
    if (n > 6 || !at.parents?.[0] || (reviewer && n && hidden(at.name, at.mimeType))) throw new HttpError(403, "This file isn't part of this classwork.");
    at = await about(t, at.parents[0]).catch(() => { throw new HttpError(403, "This file isn't part of this classwork."); });
  }
  if (reviewer && hidden(f.name, f.mimeType)) throw new HttpError(403, "This file isn't open to you.");
  if (f.mimeType === SHORTCUT && f.shortcutDetails?.targetId) { f = await about(t, f.shortcutDetails.targetId); if (reviewer && hidden(f.name, f.mimeType)) throw new HttpError(403, "This file isn't open to you."); }
  if (f.trashed) throw new HttpError(404, "This file is in the trash in Google Drive.");
  const name = String(f.name ?? "File");
  if (f.mimeType === FOLDER) {
    const list: Any[] = []; let next = "";
    for (let i = 0; i < 3; i++) {
      const j = await drive(t, "?" + new URLSearchParams({ q: `'${f.id}' in parents and trashed = false`, orderBy: "folder,name_natural", pageSize: "200", supportsAllDrives: "true", includeItemsFromAllDrives: "true", fields: "nextPageToken,files(id,name,mimeType,shortcutDetails)", ...(next ? { pageToken: next } : {}) }));
      list.push(...(j.files ?? [])); next = j.nextPageToken ?? ""; if (!next) break;
    }
    return json(req, { kind: "folder", name, more: !!next, files: list.filter(c => !reviewer || !hidden(c.name, c.shortcutDetails?.targetMimeType ?? c.mimeType)).map(c => ({ id: String(c.id), name: String(c.name), folder: c.mimeType === FOLDER })) });
  }
  // Pages opened before this still ask without v=2, and get a PDF.
  const now = q.get("v") === "2", link = https(f.webViewLink);
  // Shared with anyone who has the link: the real file opens in Google, and Google asks for no sign-in.
  if (now && link && (f.permissionIds ?? []).some((p: string) => LINKED.includes(p))) return json(req, { kind: "google", name, url: link });
  const copy = now ? COPY[f.mimeType] : undefined;
  if (copy) return json(req, { kind: copy[0], name, type: copy[1], size: null, t: await ticket({ f: f.id, as: copy[1], type: copy[1], exp: Date.now() + 3600_000 }) });
  const pdf = PRINTS.includes(f.mimeType);
  if (!pdf && String(f.mimeType).startsWith(NATIVE)) throw new HttpError(415, "This kind of Google file can only be opened in Google.");
  // Only types a browser shows safely are shown; everything else is a download.
  const type = pdf ? "application/pdf" : String(f.mimeType ?? "");
  const kind = /^(video|audio)\//.test(type) ? "media" : /^(application\/pdf|image\/(png|jpeg|gif|webp)|text\/plain)$/.test(type) ? "view" : "download";
  return json(req, { kind, name, type, size: pdf ? null : Number(f.size) || null, t: await ticket({ f: f.id, pdf, type: kind === "download" ? "application/octet-stream" : type, exp: Date.now() + (kind === "media" ? 4 : 1) * 3600_000 }) });
}
async function file(req: Request) {
  const x = await readTicket(new URL(req.url).searchParams.get("t") ?? ""), t = await googleToken();
  const h: Record<string, string> = { Authorization: `Bearer ${t}` };
  let url = `${DRIVE}/${encodeURIComponent(x.f)}?alt=media&supportsAllDrives=true`;
  const as = x.as ?? (x.pdf ? "application/pdf" : "");
  if (as) url = https((await drive(t, `/${encodeURIComponent(x.f)}?supportsAllDrives=true&fields=exportLinks`)).exportLinks?.[as]) ?? `${DRIVE}/${encodeURIComponent(x.f)}/export?mimeType=${encodeURIComponent(as)}`;
  else {
    // A player asks for a video in parts; each answer is at most 8 MB so it never runs into the server's time limit.
    const m = (req.headers.get("range") ?? "").match(/^bytes=(\d+)-(\d*)$/);
    if (m) h.Range = `bytes=${m[1]}-${Math.min(m[2] ? +m[2] : Infinity, +m[1] + 8 * 1024 * 1024 - 1)}`;
  }
  const r = await fetch(url, { headers: h });
  if (!r.ok) {
    const why = await r.text().catch(() => "");
    console.error("drive file", r.status);
    if (r.status === 416) return new Response(null, { status: 416, headers: corsHeaders(req) });
    throw new HttpError(r.status === 429 ? 429 : 502, /cannotDownload|exportSizeLimit/i.test(why) ? "The file's owner turned off downloads in Google Drive, or it's too big to open here." : "Google Drive didn't send this file. Try again.");
  }
  const out: Record<string, string> = { ...corsHeaders(req), "Content-Type": x.type, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Disposition": x.type === "application/octet-stream" ? "attachment" : "inline" };
  for (const k of ["content-length", "content-range", "accept-ranges"]) { const v = r.headers.get(k); if (v && !(k === "content-length" && r.headers.get("content-encoding"))) out[k] = v; }
  return new Response(r.body, { status: r.status, headers: out });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(req) });
  const route = new URL(req.url).pathname.split("/").filter(Boolean).pop(), m = `${req.method} ${route}`;
  try {
    if (m === "GET status") return await status(req);
    if (m === "GET courses") return await courses(req);
    if (m === "GET course") return await course(req);
    if (m === "GET grades") return await grades(req);
    if (m === "GET open") return await open(req);
    if (m === "GET file") return await file(req);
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
