// CAL ACE: Project1 dry run. Reads the Project1 Sheet (read-only) with the tracker's Google Drive connection and copies
// its tabs into public.project1_staging, so it can be compared with the tracker before anything is imported.
// It never writes to the Sheet or to tracker tables.
//
//   POST /functions/v1/project1-preview   header x-preview-key: <one-time key from public.project1_preview_key>
//        { spreadsheet_id }   →  { tabs: { name: rows } }

import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const CLIENT_ID = Deno.env.get("GOOGLE_CLIENT_ID") ?? "";
const CLIENT_SECRET = Deno.env.get("GOOGLE_CLIENT_SECRET") ?? "";
const TABS = ["Students", "Registrations", "Payment Log", "Attendance Log", "RNA-HHA Registrations", "CEU Registrations", "BLS", "Leads", "Removed Students", "Class Config", "Activity Log"];

const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
const out = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

async function driveToken(): Promise<string> {
  const { data } = await db.from("drive_connection").select("refresh_token").eq("id", 1).maybeSingle();
  if (!data?.refresh_token || !CLIENT_ID || !CLIENT_SECRET) throw new Error("Google Drive isn't connected.");
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, refresh_token: data.refresh_token, grant_type: "refresh_token" }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`Google sign-in failed: ${j.error_description ?? j.error}`);
  return j.access_token as string;
}

function asObjects(rows: string[][]): Record<string, string>[] {
  if (!rows.length) return [];
  const header = rows[0].map((h) => String(h ?? "").trim());
  return rows.slice(1).map((row, i) => {
    const o: Record<string, string> = { _row: String(i + 2) };
    header.forEach((h, k) => { const v = row[k]; if (h && v !== undefined && v !== null && String(v) !== "") o[h] = String(v); });
    return o;
  }).filter((o) => Object.keys(o).length > 1);
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return out({ error: "POST only" }, 405);
  try {
    const key = req.headers.get("x-preview-key") ?? "";
    const { data: k } = await db.from("project1_preview_key").select("key, expires_at").eq("id", 1).maybeSingle();
    if (!key || !k || k.key !== key || new Date(k.expires_at) < new Date()) return out({ error: "Not allowed." }, 403);
    const { spreadsheet_id } = await req.json().catch(() => ({}));
    if (typeof spreadsheet_id !== "string" || !/^[A-Za-z0-9_-]{20,}$/.test(spreadsheet_id)) return out({ error: "spreadsheet_id needed" }, 400);

    const token = await driveToken();
    const params = new URLSearchParams({ valueRenderOption: "FORMATTED_VALUE", majorDimension: "ROWS" });
    for (const t of TABS) params.append("ranges", `'${t.replace(/'/g, "''")}'`);
    const r = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheet_id}/values:batchGet?${params}`, { headers: { Authorization: `Bearer ${token}` } });
    if (!r.ok) return out({ error: `Google Sheets answered ${r.status}`, detail: (await r.text()).slice(0, 300) }, 502);
    const j = await r.json();

    await db.from("project1_staging").delete().in("tab", TABS);
    const counts: Record<string, number> = {};
    for (let i = 0; i < TABS.length; i++) {
      const raw = (j.valueRanges?.[i]?.values ?? []) as string[][];
      // Activity Log and Class Config keep their raw columns (the import reads them by position).
      const rows = TABS[i] === "Class Config" || TABS[i] === "Activity Log"
        ? raw.map((row, n) => ({ _row: String(n + 1), cols: row.map((v) => String(v ?? "")) })).filter((o) => o.cols.some((v) => v !== ""))
        : asObjects(raw);
      for (let s = 0; s < rows.length; s += 1000) {
        const chunk = rows.slice(s, s + 1000).map((o) => ({ tab: TABS[i], row_num: Number(o._row), data: o }));
        const { error } = await db.from("project1_staging").insert(chunk);
        if (error) throw new Error(`${TABS[i]}: ${error.message}`);
      }
      counts[TABS[i]] = rows.length;
    }
    return out({ tabs: counts });
  } catch (e) {
    return out({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
