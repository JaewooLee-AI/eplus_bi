// 대시보드 데이터 가공 검증 (service_role, 로컬 전용) — node --conditions=react-server scripts/check-data.mts
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { getDashboardData } from "../src/lib/dashboard-data.ts";

const env = Object.fromEntries(readFileSync("../.env", "utf8").split("\n").filter((l) => l.includes("=") && !l.startsWith("#")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]));
const sb = createClient(env.SUPABASE_URL, env.SUPABASE_service_role, { auth: { persistSession: false } });
const t0 = Date.now();
const d = await getDashboardData(sb);
console.log(`fetch+shape ${Date.now() - t0}ms`);
console.log("balance days", d.balance.length, d.balance[0], d.balance.at(-1));
console.log("forecast", d.forecast.length, "pnl", d.pnl.length, "alerts", d.alerts.length, "daily", d.dailySales.length);
for (const w of d.waterfall) {
  const sum = w.opening + w.steps.reduce((s, x) => s + x.value, 0);
  console.log(w.month, "open", w.opening, "close", w.closing, "diff", sum - w.closing, w.steps.map((s) => `${s.label}:${Math.round(s.value / 1e6)}M`).join(" "));
}
console.log("cost", d.costByCategory.map((c) => `${c.name}:${Math.round(c.amount / 1e8 * 10) / 10}억`).join(" "));
console.log("vendors", d.topVendors.map((v) => v.name).join(", "));
const nulls = d.dailySales.filter((x) => x.ly == null).length;
console.log("daily ly null", nulls, "sample", d.dailySales.slice(-2));
