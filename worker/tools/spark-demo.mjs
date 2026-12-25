// Spark demo: score sample/trends-demo.json candidates with the real
// auto-select engine and show what would auto-queue. No keys/network.
// Run: node worker/tools/spark-demo.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { scoreIdeas, planAutoSelection, parseAutoSelectConfig } from "../../netlify/lib/autoselect.mjs";

const demo = JSON.parse(readFileSync(new URL("../../sample/trends-demo.json", import.meta.url), "utf8"));
const now = Date.parse(demo.fetchedAt || "2026-12-16T09:47:00.000Z");
const ideas = scoreIdeas(
  demo.candidates.map((c) => ({ ...c, title: c.query })),
  { now },
).sort((a, b) => b.spark - a.spark);

console.log(`Spark scores for ${ideas.length} realtime candidates (fetched ${demo.fetchedAt})\n`);
for (const i of ideas.slice(0, 15)) {
  console.log(`🔥 ${String(i.spark).padStart(3)}  [${i.country}] ${i.query.slice(0, 90)}`);
  console.log(`      ${i.sparkReason} · breakdown ${JSON.stringify(i.sparkBreakdown)}`);
}
const dist = { ">=85": 0, "75-84": 0, "60-74": 0, "<60": 0 };
for (const i of ideas) dist[i.spark >= 85 ? ">=85" : i.spark >= 75 ? "75-84" : i.spark >= 60 ? "60-74" : "<60"]++;
console.log("\nDistribution:", dist);

const config = parseAutoSelectConfig({});
const plan = planAutoSelection({ ideas, config, now });
console.log(`\nNiche trend ranking (hottest first; production starts here):`);
for (const r of plan.nicheRanking.slice(0, 8)) console.log(`  #${r.rank} ${r.niche} strength ${r.strength} · ${r.ideaCount} ideas · ${r.eligibleCount} eligible · top 🔥${r.topSpark}`);
console.log(`\nAuto-select plan (top ${config.topNiches} niches first, spark >= ${config.minSpark}, min ${config.minPerDay}/day, max ${config.maxPerDay}/day, slots ${config.slots.join("/")} ${config.timeZone}):`);
for (const s of plan.selected) console.log(`  ⚡ QUEUE ${s.length} at ${s.publishAt} — 🔥 ${s.idea.spark} ${s.idea.query.slice(0, 80)}\n     ${s.reason}`);
if (!plan.selected.length) console.log("  (nothing eligible in this sample, even for the daily-minimum fill)");
console.log(`  skipped: ${plan.skipped.length} (below threshold / cap / dedupe)`);

writeFileSync(new URL("../../sample/spark-demo.json", import.meta.url), JSON.stringify({
  generatedAt: new Date().toISOString(), sourceFetchedAt: demo.fetchedAt,
  distribution: dist,
  top: ideas.slice(0, 15).map((i) => ({ spark: i.spark, country: i.country, niche: i.niche, query: i.query, sparkReason: i.sparkReason, breakdown: i.sparkBreakdown })),
  nicheRanking: plan.nicheRanking,
  wouldAutoQueue: plan.selected.map((s) => ({ spark: s.idea.spark, niche: s.idea.niche, nicheRank: s.nicheRank, length: s.length, publishAt: s.publishAt, query: s.idea.query, reason: s.reason })),
}, null, 2) + "\n");
console.log("\nWrote sample/spark-demo.json");
