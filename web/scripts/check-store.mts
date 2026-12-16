// 지점 화면 데이터 검증 (service_role, 로컬 전용) — node --conditions=react-server scripts/check-store.mts
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { getStoreData } from "../src/lib/store-data.ts";

const env = Object.fromEntries(readFileSync("../.env", "utf8").split("\n").filter((l) => l.includes("=") && !l.startsWith("#")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]));
const sb = createClient(env.SUPABASE_URL, env.SUPABASE_service_role, { auth: { persistSession: false } });
for (const s of ["PN", "HP", "TG"]) {
  const t0 = Date.now();
  const d = await getStoreData(sb, s);
  console.log(`\n${s} ${Date.now() - t0}ms asOf=${d.asOf} daily=${d.daily.length} first=${d.daily[0].date}`);
  console.log(" cats", d.categories.map((c) => `${c.name}:${Math.round(c.sales / 1e6)}M/${Math.round(c.ly / 1e6)}M`).join(" "));
  console.log(" promos", d.promos.length, d.promos.slice(0, 3).map((p) => `${p.name} ${p.uplift == null ? "-" : (p.uplift * 100).toFixed(1) + "%"}`).join(" | "));
  console.log(" card", d.cardStatus.map((c) => `${c.name}:${c.settled}/${c.pending}/${c.issues}`).join(" "), "issues", d.cardIssues.length, d.cardIssues.map((i) => i.status + " " + i.approval_date));
}
