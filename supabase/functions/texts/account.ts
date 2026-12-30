// The account math, copied word for word from the billing function so a text never shows a different amount.
// If computeAccount changes in billing/index.ts, copy it here too (the test compares the two).
// deno-lint-ignore-file no-explicit-any
const TZ = "America/Los_Angeles";
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const cents = (n: number) => Math.round(n * 100);
const STAGES = ["registration", "reg_balance", "first_partial", "final"];
const NAMES: Record<string, string> = { registration: "Registration", reg_balance: "Registration balance", first_partial: "First installment", final: "Final installment", charges: "Additional charges" };
export const addDays = (d: string, n: number) => { const x = new Date(d + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
export type Pay = { id: number; stage: string; amount: number; method: string; paid_on: string | null; created_at: string; status: string | null; reference: string | null; description: string | null; stripe_event_id: string | null; verified_by: string | null; created_by: string | null };
export type Adj = { kind: string; label: string; amount: number; due_date: string | null; created_at: string };
export function computeAccount(s: Record<string, any>, c: Record<string, any> | null, pays: Pay[], adjs: Adj[], plans: Record<string, Record<string, number | string>>, billing: Record<string, any>) {
  const sumK = (k: string) => adjs.filter(x => x.kind === k).reduce((t, x) => t + Number(x.amount), 0);
  const charges = sumK("charge"), reductions = sumK("discount") + sumK("credit");
  const plan = plans[s.pay_plan] ?? {}, rules = (billing.due ?? {}) as Record<string, string>, own = (s.pay_due ?? {}) as Record<string, string>;
  const end = s.end_date || (c ? ((s.schedule === "weekend" && c.weekend_end) || c.weekday_end || c.weekend_end) : null);
  const dueOf = (k: string) => {
    if (own[k]) return own[k];
    const rule = String(rules[k] ?? "start");
    if (rule === "enrollment") return String(s.created_at ?? "").slice(0, 10) || null;
    const m = rule.match(/^(start|end)([+-]\d+)?$/); if (!m) return null;
    const base = m[1] === "start" ? c?.start_date : end; if (!base) return null;
    return m[2] ? addDays(base, Number(m[2])) : base;
  };
  const ok = (pays ?? []).filter(p => (p.status ?? "confirmed") === "confirmed");
  const paidFor = (k: string) => ok.filter(p => p.stage === k).reduce((t, p) => t + Number(p.amount), 0);
  const t = today();
  // Same rule as the tracker (schedOf): discounts and credits come off the remaining installments, last one first,
  // then off additional charges; whatever is left over is a credit on the account. Tuition itself never changes.
  const base = STAGES.filter(k => Number(plan[k] ?? 0) > 0).map(k => ({ k, label: NAMES[k], amount: Number(plan[k]), due: dueOf(k) as string | null }));
  if (charges > 0) base.push({ k: "charges", label: "Additional charges", amount: charges, due: adjs.filter(x => x.kind === "charge").map(x => x.due_date || String(x.created_at).slice(0, 10)).sort()[0] ?? null });
  let cut = cents(reductions);
  const order = [...base.filter(r => r.k !== "charges").reverse(), ...base.filter(r => r.k === "charges")];
  for (const r of order) { if (cut <= 0) break; const room = Math.max(0, cents(r.amount) - cents(paidFor(r.k))), take = Math.min(cut, room); r.amount = (cents(r.amount) - take) / 100; cut -= take; }
  const sch = base.map(({ k, label, amount, due }) => {
    const paid = paidFor(k), open = Math.max(0, Math.round((amount - paid) * 100) / 100);
    const pending = (pays ?? []).filter(p => p.stage === k && p.status === "pending").reduce((x, p) => x + Number(p.amount), 0);
    const last = ok.filter(p => p.stage === k).map(p => p.paid_on || String(p.created_at).slice(0, 10)).sort().pop() ?? null;
    return { k, label, amount, paid, open, due, paid_on: open <= 0 ? last : null, pending,
      status: open <= 0 ? "paid" : pending >= open ? "pending" : due && due < t ? "overdue" : paid > 0 ? "partial" : "upcoming" };
  });
  const tuition = STAGES.reduce((x, k) => x + Number(plan[k] ?? 0), 0), paid = ok.reduce((x, p) => x + Number(p.amount), 0);
  const total = Math.round((tuition + charges - reductions) * 100) / 100;
  const balance = Math.max(0, Math.round((total - paid) * 100) / 100), credit = Math.max(0, Math.round((paid - total) * 100) / 100), next = sch.find(r => r.open > 0) ?? null;
  return { s, c, sch, tuition, charges, reductions, adjs, paid, balance, credit, next, pays: pays ?? [], billing };
}
