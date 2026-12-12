// CAL ACE: copy new BLS and RNA/HHA sign-ups from Project1 into strmera (add-only).
//
// Project1's "BLS" tab still gets the old BLS Google Form, and staff still type RNA/HHA students into
// "RNA-HHA Registrations". This runs every 15 minutes (pg_cron, x-job-token) and adds only people strmera
// doesn't have yet. It never edits or deletes anything, and never writes to Project1.
//
//   POST run  {}     job token (schedule) or an admin's tracker sign-in
//
// Matching (row numbers in Project1 move, so they are not trusted):
//   BLS      already here if a row has the same Timestamp and the same email (or name), or the same email and BLS Dates.
//   RNA/HHA  already here if a row has the same program and the same email or the same name.

import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const CLIENT_ID = Deno.env.get("GOOGLE_CLIENT_ID") ?? "";
const CLIENT_SECRET = Deno.env.get("GOOGLE_CLIENT_SECRET") ?? "";
const PROJECT1 = "1hA6BOEEROph7AAY35LkmYNy7KbWXd4Nhpl9WUsYAyXU";

const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const low = (v: unknown) => String(v ?? "").trim().toLowerCase();

async function allowed(req: Request) {
  const job = req.headers.get("x-job-token");
  if (job) { const { data: ok } = await db.rpc("project1_job_ok", { p_token: job }); if (ok) return; throw new HttpError(401, "Not allowed."); }
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data } = jwt ? await db.auth.getUser(jwt) : { data: null };
  const email = data?.user?.email?.toLowerCase(); if (!email) throw new HttpError(401, "Please sign in again.");
  const { data: st } = await db.from("staff").select("role, active").eq("email", email).maybeSingle();
  if (!st?.active || st.role !== "admin") throw new HttpError(403, "Only admins can do this.");
}

async function googleToken() {
  const { data: c } = await db.from("drive_connection").select("refresh_token").eq("id", 1).maybeSingle();
  if (!c?.refresh_token) throw new HttpError(409, "Connect Google Cloud first.");
  const t = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, refresh_token: c.refresh_token, grant_type: "refresh_token" }) });
  const tj = await t.json(); if (!t.ok) throw new HttpError(502, "Google didn't let the tracker in. Reconnect on the Google Cloud page.");
  return tj.access_token as string;
}

// One Project1 tab as objects (header row -> keys), with the sheet row number.
async function readTab(token: string, tab: string) {
  const r = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${PROJECT1}/values/${encodeURIComponent(`'${tab}'`)}?valueRenderOption=FORMATTED_VALUE`, { headers: { Authorization: `Bearer ${token}` } });
  if (!r.ok) throw new HttpError(502, `The tracker couldn't read Project1's ${tab} tab (${r.status}).`);
  const rows = ((await r.json()).values ?? []) as string[][];
  if (rows.length < 2) return [];
  const head = rows[0].map(h => String(h ?? "").trim());
  const out: { row: number; o: Record<string, string> }[] = [];
  for (let i = 1; i < rows.length; i++) {
    const o: Record<string, string> = {};
    head.forEach((h, k) => { const v = rows[i][k]; if (h && v != null && String(v).trim() !== "") o[h] = String(v); });
    out.push({ row: i + 1, o });
  }
  return out;
}

type Have = { full_name: string | null; email: string | null; data: Record<string, string> | null; program?: string | null };
async function readAll(table: string, cols: string) {
  const all: Have[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from(table).select(cols).order("id").range(from, from + 999);
    if (error) throw new HttpError(500, `The tracker couldn't read ${table}. Nothing was copied.`);
    all.push(...((data ?? []) as unknown as Have[])); if (!data || data.length < 1000) break;
  }
  return all;
}

async function pullBls(token: string) {
  const rows = await readTab(token, "BLS"), have = await readAll("bls_registrations", "full_name, email, data");
  const seen = new Set<string>();
  have.forEach(h => {
    const ts = String(h.data?.["Timestamp"] ?? "").trim();
    if (ts && h.email) seen.add("t|" + ts + "|" + low(h.email));
    if (ts && h.full_name) seen.add("n|" + ts + "|" + low(h.full_name));
    if (h.email && h.data?.["BLS Dates"]) seen.add("d|" + low(h.email) + "|" + low(h.data["BLS Dates"]));
  });
  let added = 0;
  for (const { row, o } of rows) {
    const name = (o["Full Name"] ?? "").trim(), email = low(o["Email"]), ts = (o["Timestamp"] ?? "").trim();
    if (!name && !email) continue;
    if (!ts) continue;   // not a form entry; leave it for a person to look at
    const keys = [email && "t|" + ts + "|" + email, name && "n|" + ts + "|" + low(name), email && o["BLS Dates"] && "d|" + email + "|" + low(o["BLS Dates"])].filter(Boolean) as string[];
    if (keys.some(k => seen.has(k))) continue;
    const { error } = await db.from("bls_registrations").insert({ source_row: row, full_name: name || null, email: email || null, phone: o["Phone Number"] ?? null, data: o });
    if (error) { console.error("bls insert", row, error.message); continue; }
    keys.forEach(k => seen.add(k)); added++;
  }
  return added;
}

async function pullRnaHha(token: string) {
  const rows = await readTab(token, "RNA-HHA Registrations"), have = await readAll("rna_hha_registrations", "program, full_name, email, data");
  const seen = new Set<string>();
  have.forEach(h => {
    const p = low(h.program);
    if (h.email) seen.add("e|" + p + "|" + low(h.email));
    if (h.full_name) seen.add("n|" + p + "|" + low(h.full_name));
  });
  let added = 0;
  for (const { row, o } of rows) {
    const name = (o["Full Name"] ?? "").trim(), email = low(o["Email"]), prog = (o["Program"] ?? "").trim().toUpperCase();
    if (!name && !email) continue;
    if (prog !== "RNA" && prog !== "HHA") continue;   // unknown program; leave it for a person
    const p = low(prog);
    if ((email && seen.has("e|" + p + "|" + email)) || (name && seen.has("n|" + p + "|" + low(name)))) continue;
    const { error } = await db.from("rna_hha_registrations").insert({ source_row: row, program: prog, full_name: name || null, email: email || null, phone: o["Phone"] ?? null, data: o });
    if (error) { console.error("rna insert", row, error.message); continue; }
    if (email) seen.add("e|" + p + "|" + email); if (name) seen.add("n|" + p + "|" + low(name)); added++;
  }
  return added;
}

Deno.serve(async (req) => {
  const route = new URL(req.url).pathname.split("/").filter(Boolean).pop();
  try {
    if (req.method !== "POST" || route !== "run") return json({ error: "Not found" }, 404);
    await allowed(req);
    const token = await googleToken();
    const bls = await pullBls(token), rna_hha = await pullRnaHha(token);
    return json({ bls, rna_hha });
  } catch (e) {
    const st = e instanceof HttpError ? e.status : 500;
    if (!(e instanceof HttpError)) console.error(e);
    return json({ error: e instanceof HttpError ? e.message : "Something went wrong." }, st);
  }
});
