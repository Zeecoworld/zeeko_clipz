// collect-trends.mjs — run the realtime USA-only money-habits/mystery collector locally.
//   node worker/tools/collect-trends.mjs [--json sample/trends-demo.json]
// No keys needed. Prints per-source status + top candidates per country.
import { writeFileSync } from "node:fs";
import { collectRealtime, filterByCountry, countryLabel } from "../../netlify/lib/realtime.mjs";

const jsonIdx = process.argv.indexOf("--json");
const out = await collectRealtime();
console.log(`Fetched ${out.fetchedAt} · sources ok ${out.okSources}/${out.totalSources} · rejected ${out.rejected} · candidates ${out.candidates.length}`);
for (const s of out.sources) {
  console.log(`${s.ok ? "ok  " : "FAIL"} ${s.source} (${countryLabel(s.country)}) count=${s.count}${s.error ? " error=" + s.error : ""} ${s.ms}ms`);
}
for (const code of ["US", "ALL"]) {
  const top = filterByCountry(out.candidates, code).filter((c) => code === "ALL" ? c.country === "ALL" : true).slice(0, 8);
  console.log(`\nTop ${countryLabel(code)}:`);
  top.forEach((c, i) => console.log(` ${i + 1}. [${c.score}] ${c.query} — ${c.niche || "unassigned"} · ${c.source} · ${c.whyNow}`));
}
if (jsonIdx >= 0 && process.argv[jsonIdx + 1]) {
  writeFileSync(process.argv[jsonIdx + 1], JSON.stringify(out, null, 2));
  console.log(`\nWrote ${process.argv[jsonIdx + 1]}`);
}
