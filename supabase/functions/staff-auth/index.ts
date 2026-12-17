// CAL ACE tracker: staff sign-in with email + password.
//
//   POST login         { email, password }   3 wrong passwords lock that email for 30 minutes; returns a session
//   POST set-password  { password }          signed-in staff choose their own password (clears "must change")
//   POST admin-set     { email, password }   admin gives someone a temporary password (they must change it), unlocks them
//   POST admin-unlock  { email }             admin clears a lock
//   GET  status                              admin: which staff have a password and who is locked
//
// The password stored in Supabase Auth is an HMAC of what the person types (public.staff_pw_derive, keyed with a secret
// that stays in the database). Supabase's own sign-in can't be used to guess passwords, so the 3-try limit here holds.

import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const ALLOWED_ORIGINS = ["https://jpaulcorpuz-gif.github.io", "https://strmera.calacenursingacademy.com", "https://www.calace.one", "http://localhost:5173"];
const MAX_TRIES = 3, LOCK_MINUTES = 30, MIN_LEN = 8;

const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
class HttpError extends Error { constructor(public status: number, message: string, public extra: Record<string, unknown> = {}) { super(message); } }
function cors(req: Request): Record<string, string> {
  const o = req.headers.get("origin") ?? "";
  return { "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(o) ? o : ALLOWED_ORIGINS[0], "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Vary": "Origin" };
}
const json = (req: Request, body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });
const norm = (e: unknown) => String(e ?? "").trim().toLowerCase().slice(0, 200);
async function derive(email: string, password: string): Promise<string> {
  const { data, error } = await db.rpc("staff_pw_derive", { p_email: email, p_password: password });
  if (error || !data) throw new HttpError(500, "Sign-in is unavailable right now. Please try again.");
  return data as string;
}
const minutesLeft = (until: string) => Math.max(1, Math.ceil((Date.parse(until) - Date.now()) / 60000));

// The sign-in lists: staff, and CDPH reviewers (read-only accounts that are never on the staff list).
async function account(email: string) {
  const { data: st } = await db.from("staff").select("email, role, active, must_change_password").eq("email", email).maybeSingle();
  if (st) return { ...st, table: "staff", admin: st.role === "admin" };
  const { data: r } = await db.from("reviewers").select("email, active, expires_on, must_change_password").eq("email", email).maybeSingle();
  if (!r) return null;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date());
  return { email: r.email as string, role: "reviewer", active: r.active && (!r.expires_on || r.expires_on >= today), must_change_password: r.must_change_password as boolean, table: "reviewers", admin: false };
}
async function caller(req: Request) {
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data } = jwt ? await db.auth.getUser(jwt) : { data: null };
  const email = data?.user?.email?.toLowerCase();
  if (!email) throw new HttpError(401, "Please sign in again.");
  const st = await account(email);
  if (!st || !st.active) throw new HttpError(403, "This account isn't on the staff list.");
  return { id: data!.user!.id, email, admin: st.admin, table: st.table };
}

// ---------------------------------------------------------------- sign in
async function login(req: Request) {
  const { email: e, password } = await req.json().catch(() => ({}));
  const email = norm(e), pw = String(password ?? "");
  if (!email || !pw) throw new HttpError(400, "Enter your email and password.");
  // Reserve this try first (atomic in the database), so simultaneous attempts can't get past the limit.
  const { data: t, error: tErr } = await db.rpc("staff_login_try", { p_email: email });
  if (tErr || !t) throw new HttpError(500, "Sign-in is unavailable right now. Please try again.");
  const lockMsg = (until: string) => `Too many wrong passwords. This account is locked for ${minutesLeft(until)} more minute${minutesLeft(until) === 1 ? "" : "s"}. An admin can unlock it sooner.`;
  if ((t as { locked_until?: string }).locked_until) throw new HttpError(423, lockMsg((t as { locked_until: string }).locked_until), { locked: true });
  const n = Number((t as { tries: number }).tries);

  const st = await account(email);
  let session = null;
  if (st?.active && pw.length <= 200) {
    const anon = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false } });
    const { data, error } = await anon.auth.signInWithPassword({ email, password: await derive(email, pw) });
    if (!error) session = data.session;
  }
  if (!session) {
    if (n >= MAX_TRIES) {
      const until = new Date(Date.now() + LOCK_MINUTES * 60000).toISOString();
      await db.from("staff_login_guard").update({ failures: 0, locked_until: until }).eq("email", email);
      if (st) await db.from("activity_log").insert({ user_email: email, action: "Sign-in locked", details: `${MAX_TRIES} wrong passwords; locked for ${LOCK_MINUTES} minutes` });
      throw new HttpError(423, `Too many wrong passwords. This account is locked for ${LOCK_MINUTES} minutes. An admin can unlock it sooner.`, { locked: true });
    }
    const left = MAX_TRIES - n;
    throw new HttpError(401, `Wrong email or password. ${left} ${left === 1 ? "try" : "tries"} left before a ${LOCK_MINUTES}-minute lock.`, { left });
  }
  await db.from("staff_login_guard").delete().eq("email", email);
  return json(req, { session: { access_token: session.access_token, refresh_token: session.refresh_token }, must_change: !!st?.must_change_password });
}

// ---------------------------------------------------------------- passwords
// Changing a password ends that person's existing sessions, so hand back a new one for the page to keep working.
async function freshSession(email: string, pw: string) {
  const anon = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false } });
  const { data, error } = await anon.auth.signInWithPassword({ email, password: await derive(email, pw) });
  return error || !data.session ? null : { access_token: data.session.access_token, refresh_token: data.session.refresh_token };
}
function checkStrength(pw: string) {
  if (pw.length < MIN_LEN) throw new HttpError(400, `Use at least ${MIN_LEN} characters.`);
  if (pw.length > 200) throw new HttpError(400, "That password is too long.");
  if (/^(.)\1+$/.test(pw) || /^(password|12345678|123456789|qwertyui)/i.test(pw)) throw new HttpError(400, "Choose a password that's harder to guess.");
}
async function setPassword(req: Request) {
  const me = await caller(req);
  const { password } = await req.json().catch(() => ({}));
  const pw = String(password ?? ""); checkStrength(pw);
  const { error } = await db.auth.admin.updateUserById(me.id, { password: await derive(me.email, pw) });
  if (error) throw new HttpError(500, "Couldn't save your password. Please try again.");
  await db.from(me.table).update({ must_change_password: false, password_set_at: new Date().toISOString() }).eq("email", me.email);
  await db.from("activity_log").insert({ user_email: me.email, action: "Password changed", details: "Changed their own sign-in password" });
  return json(req, { ok: true, session: await freshSession(me.email, pw) });
}
async function adminSet(req: Request) {
  const me = await caller(req); if (!me.admin) throw new HttpError(403, "Only admins can set passwords.");
  const { email: e, password } = await req.json().catch(() => ({}));
  const email = norm(e), pw = String(password ?? ""); checkStrength(pw);
  const st = await account(email);
  if (!st) throw new HttpError(404, "That email isn't on the staff list.");
  const derived = await derive(email, pw);
  const { data: uid } = await db.rpc("auth_user_id", { p_email: email });
  const res = uid ? await db.auth.admin.updateUserById(uid as string, { password: derived, email_confirm: true })
    : await db.auth.admin.createUser({ email, password: derived, email_confirm: true });
  if (res.error) throw new HttpError(500, "Couldn't set the password: " + res.error.message);
  await db.from(st.table).update({ must_change_password: email !== me.email, password_set_at: new Date().toISOString() }).eq("email", email);
  await db.from("staff_login_guard").delete().eq("email", email);
  await db.from("activity_log").insert({ user_email: me.email, action: "Password set by admin", student_name: email, details: email === me.email ? "Set their own password" : "Temporary password; they must change it at their next sign-in" });
  return json(req, { ok: true, session: email === me.email ? await freshSession(email, pw) : null });
}
async function adminUnlock(req: Request) {
  const me = await caller(req); if (!me.admin) throw new HttpError(403, "Only admins can unlock sign-ins.");
  const { email: e } = await req.json().catch(() => ({}));
  const email = norm(e);
  await db.from("staff_login_guard").delete().eq("email", email);
  await db.from("activity_log").insert({ user_email: me.email, action: "Sign-in unlocked", student_name: email });
  return json(req, { ok: true });
}
async function status(req: Request) {
  const me = await caller(req); if (!me.admin) throw new HttpError(403, "Only admins can see sign-in status.");
  const [{ data: st }, { data: rv }, { data: guard }] = await Promise.all([db.from("staff").select("email, password_set_at, must_change_password"), db.from("reviewers").select("email, password_set_at, must_change_password"), db.from("staff_login_guard").select("*")]);
  const staff = [...(st ?? []), ...(rv ?? [])];
  const g = new Map((guard ?? []).map(x => [x.email, x]));
  return json(req, { staff: staff.map(s => { const x = g.get(s.email); const locked = x?.locked_until && Date.parse(x.locked_until) > Date.now();
    return { email: s.email, has_password: !!s.password_set_at, must_change: s.must_change_password, locked_until: locked ? x!.locked_until : null, failures: locked ? 0 : (x?.failures ?? 0) }; }) });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  const route = new URL(req.url).pathname.split("/").filter(Boolean).pop();
  try {
    if (route === "login" && req.method === "POST") return await login(req);
    if (route === "set-password" && req.method === "POST") return await setPassword(req);
    if (route === "admin-set" && req.method === "POST") return await adminSet(req);
    if (route === "admin-unlock" && req.method === "POST") return await adminUnlock(req);
    if (route === "status" && req.method === "GET") return await status(req);
    return json(req, { error: "Not found" }, 404);
  } catch (e) {
    const s = e instanceof HttpError ? e.status : 500;
    if (!(e instanceof HttpError)) console.error(e);
    return json(req, { error: e instanceof Error ? e.message : "Something went wrong.", ...(e instanceof HttpError ? e.extra : {}) }, s);
  }
});
