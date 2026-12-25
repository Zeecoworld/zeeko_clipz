// Auto-select tests (no network, no API keys).
// Run: node worker/tools/autoselect-test.mjs
// Covers lib/autoselect.mjs: spark scoring, threshold, daily cap,
// dedupe vs queue/history/log, country/niche balance, slot spacing,
// Short/Long mix, review hold, config parsing.
import assert from "node:assert/strict";
import {
  parseAutoSelectConfig, sparkScore, scoreIdeas, planAutoSelection,
  planSlots, slotInstant, dayKey, isDuplicateStory, spokenForTexts,
  nicheTrendRanking,
} from "../../netlify/lib/autoselect.mjs";

let passed = 0;
const ok = (name, fn) => Promise.resolve().then(fn).then(() => { passed++; console.log("ok -", name); });
const NOW = Date.parse("2026-12-16T08:00:00.000Z"); // 09:00 Africa/Lagos

const idea = (over = {}) => ({
  title: "The Heist That Fooled Everyone", query: "great train robbery heist",
  niche: "money-habits", country: "US", countries: ["US"], kind: "trends",
  source: "Google Trends US", sources: ["Google Trends US"],
  score: 84, traffic: "200+", trafficNum: 200,
  publishedAt: "2026-12-16T07:30:00.000Z",
  factCheckNote: "Verify dates and names.", ...over,
});
const scored = (list, ctx = {}) => scoreIdeas(list, { now: NOW, ...ctx });
const cfg = (env = {}, settings = {}) => parseAutoSelectConfig(env, settings);

await ok("config defaults: on, spark>=75, min 2/day, max 3/day, slots 09/14/19 Lagos, every-5th Long", () => {
  const c = cfg({});
  assert.equal(c.enabled, true); assert.equal(c.minSpark, 75);
  assert.equal(c.maxPerDay, 3); assert.equal(c.minPerDay, 2); assert.equal(c.longEvery, 5);
  assert.equal(c.timeZone, "Africa/Lagos");
  assert.equal(c.review, false); assert.deepEqual(c.slots, ["09:00", "14:00", "19:00"]);
  assert.equal(cfg({ AUTO_SELECT: "off" }).enabled, false);
  assert.equal(cfg({ AUTO_SELECT: "off" }, { enabled: true }).enabled, true); // UI beats env
  assert.equal(cfg({ AUTO_SELECT_REVIEW: "on" }).review, true);
  assert.equal(cfg({ AUTO_SELECT_MIN_SPARK: "60", AUTO_SELECT_MAX_PER_DAY: "99" }).maxPerDay, 20);
});

await ok("spark: strong multi-source US trend beats weak single news", () => {
  const strong = sparkScore(idea({
    trafficNum: 100000, traffic: "100K+", score: 100,
    sources: ["Google Trends US", "ABC News", "Google News US"],
    countries: ["US", "ALL"], country: "US",
  }), { now: NOW });
  const weak = sparkScore(idea({
    kind: "news", trafficNum: 0, traffic: null, score: 55,
    publishedAt: "2026-12-10T07:30:00.000Z",
  }), { now: NOW });
  assert.ok(strong.spark >= 85, `strong=${strong.spark}`);
  assert.ok(weak.spark < 55, `weak=${weak.spark}`);
  assert.ok(strong.spark <= 100 && weak.spark >= 0);
  const sum = Object.values(strong.breakdown).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - strong.spark) <= 1, "breakdown sums to spark");
});

await ok("spark: velocity rewards a rising story, niche placeholder is neutral", () => {
  const base = sparkScore(idea(), { now: NOW });
  const rising = sparkScore(idea(), { now: NOW, previousSpark: 40 });
  const falling = sparkScore(idea(), { now: NOW, previousSpark: 120 });
  assert.ok(rising.spark > base.spark && falling.spark < base.spark);
  assert.equal(base.breakdown.niche, 1);
});

await ok("threshold: below-spark ideas never auto-queue beyond the daily minimum", () => {
  const ideas = scored([idea({ kind: "news", trafficNum: 0, score: 50, title: "Quiet Local Case", query: "quiet local case" })]);
  assert.ok(ideas[0].spark < 75, `spark=${ideas[0].spark}`);
  // With the daily minimum disabled, spark>=75 is a hard gate.
  const plan = planAutoSelection({ ideas, config: cfg({ AUTO_SELECT_MIN_PER_DAY: "0" }), now: NOW });
  assert.equal(plan.selected.length, 0);
  assert.match(plan.skipped[0].reason, /spark \d+ < 75/);
});

await ok("daily minimum: fill guarantees 2/day when spark>=75 starves", () => {
  // No idea clears 75, but three eligible money-habits/mystery ideas exist.
  const mk = (n, niche, score) => idea({
    title: `Case ${n}`, query: ["alpha cold case clue", "bravo vanished woman", "charlie bank heist"][n - 1],
    niche, kind: "news", trafficNum: 0, score,
    sources: ["Google News US", "ABC News"],
  });
  const ideas = scored([mk(1, "money-habits", 70), mk(2, "money-facts", 65), mk(3, "money-habits", 60)]);
  assert.ok(ideas.every((i) => i.spark < 75 && i.spark >= 40), ideas.map((i) => i.spark).join(","));
  const plan = planAutoSelection({ ideas, config: cfg({}), now: NOW });
  assert.equal(plan.selected.length, 2, "exactly the daily minimum, not the cap");
  assert.equal(plan.fillCount, 2);
  assert.ok(plan.selected.every((s) => s.fill));
  assert.match(plan.selected[0].reason, /daily-minimum fill/);
  // Fill never repeats a story already queued/posted.
  const dup = planAutoSelection({ ideas, config: cfg({}), now: NOW,
    history: [{ title: "Case 1", query: "alpha cold case clue" }] });
  assert.equal(dup.selected.length, 2);
  assert.ok(!dup.selected.some((s) => s.idea.title === "Case 1"));
  // One threshold pick + fill tops up to 2, third stays spark-gated.
  const mixed = scored([idea({ title: "Hot Case", query: "hot cold case", trafficNum: 50000, score: 100 }),
    mk(2, "money-facts", 65), mk(3, "money-habits", 60)]);
  const plan2 = planAutoSelection({ ideas: mixed, config: cfg({}), now: NOW });
  assert.equal(plan2.selected.length, 2);
  assert.equal(plan2.fillCount, 1);
  // Today's earlier pick counts toward the minimum.
  const plan3 = planAutoSelection({ ideas, config: cfg({}), now: NOW,
    autoLog: [{ at: "2026-12-16T06:00:00.000Z", status: "queued", title: "Earlier", query: "earlier case" }] });
  assert.equal(plan3.selected.length, 1);
  // Too-weak ideas (spark < 40) and non-chibi niches never fill.
  const weak = scored([idea({ kind: "news", trafficNum: 0, score: 5, title: "Weak Case", query: "weak case", publishedAt: "2026-12-01T07:30:00.000Z" }),
    idea({ kind: "news", trafficNum: 0, score: 70, title: "Old Niche", query: "old niche story", niche: "history", sources: ["A", "B"] })]);
  const plan4 = planAutoSelection({ ideas: weak, config: cfg({}), now: NOW });
  assert.equal(plan4.selected.length, 0, JSON.stringify(weak.map((i) => [i.title, i.spark])));
  // Min is capped by max.
  const plan5 = planAutoSelection({ ideas, config: cfg({ AUTO_SELECT_MIN_PER_DAY: "5", AUTO_SELECT_MAX_PER_DAY: "1" }), now: NOW });
  assert.equal(plan5.selected.length, 1);
});

await ok("daily cap: today's earlier auto-picks count, refreshes cannot stack", () => {
  const ideas = scored([
    idea({ title: "Story One", query: "alpha heist story", trafficNum: 50000, score: 100 }),
    idea({ title: "Story Two", query: "bravo mystery story", trafficNum: 50000, score: 100, niche: "money-facts", country: "US", countries: ["US"] }),
  ]);
  const autoLog = [1, 2].map((n) => ({
    at: "2026-12-16T06:00:00.000Z", status: "queued", title: `Earlier ${n}`, query: `earlier story ${n}`, country: "US", niche: "money-facts",
  }));
  const plan = planAutoSelection({ ideas, autoLog, config: cfg({}), now: NOW });
  assert.equal(plan.todayCount, 2); assert.equal(plan.capLeft, 1);
  assert.equal(plan.selected.length, 1);
  const full = planAutoSelection({ ideas, autoLog: [...autoLog, { at: "2026-12-16T07:00:00.000Z", status: "draft", title: "Earlier 3", query: "earlier story 3" }], config: cfg({}), now: NOW });
  assert.equal(full.selected.length, 0);
  assert.match(full.skipped[0].reason, /daily cap/);
});

await ok("dedupe: same story in queue, posted history or log is never re-queued", () => {
  const ideas = scored([idea({ trafficNum: 50000, score: 100 })]);
  for (const ctx of [
    { items: [{ status: "ready", idea: { title: "The Heist That Fooled Everyone!", query: "great train robbery" } }] },
    { history: [{ title: "The Heist That Fooled Everyone", query: "great train robbery heist" }] },
    { autoLog: [{ at: "2026-12-15T06:00:00.000Z", status: "queued", title: "Other Title", query: "great train robbery heist story" }] },
  ]) {
    const plan = planAutoSelection({ ideas, config: cfg({}), now: NOW, ...ctx });
    assert.equal(plan.selected.length, 0, JSON.stringify(Object.keys(ctx)));
    assert.match(plan.skipped[0].reason, /dedupe/);
  }
  assert.equal(isDuplicateStory(idea(), spokenForTexts({ history: [{ title: "Unrelated Whale Story", query: "whale rescue" }] })), false);
});

await ok("balance: second pick prefers a different country/niche at equal spark", () => {
  const mk = (n, country, niche) => idea({
    title: `Story ${n}`, query: `unique story ${n} ${country}`, country, countries: [country],
    niche, trafficNum: 50000, score: 100, sources: ["A", "B", "C"],
  });
  const ideas = scored([mk(1, "US", "money-habits"), mk(2, "US", "money-habits"), mk(3, "ALL", "money-facts")]);
  const plan = planAutoSelection({ ideas, config: cfg({ AUTO_SELECT_MAX_PER_DAY: "2" }), now: NOW });
  assert.equal(plan.selected.length, 2);
  assert.deepEqual(plan.selected.map((s) => s.idea.country).sort(), ["ALL", "US"]);
});

await ok("slots: spaced, lead time respected, no collision with existing schedule", () => {
  const c = cfg({});
  const slots = planSlots(3, { now: NOW, config: c, existingTimes: ["2026-12-16T13:00:00.000Z"] }); // 14:00 Lagos taken
  assert.equal(slots.length, 3);
  const times = slots.map((s) => Date.parse(s));
  assert.ok(times.every((t) => t >= NOW + 45 * 6e4));
  for (const t of times) assert.ok(Math.abs(t - Date.parse("2026-12-16T13:00:00.000Z")) >= 4 * 36e5);
  for (let i = 1; i < times.length; i++) assert.ok(times[i] - times[i - 1] >= 4 * 36e5);
  assert.equal(dayKey(NOW, "Africa/Lagos"), "2026-12-16");
  assert.equal(new Date(slotInstant("2026-12-16", "14:00", "Africa/Lagos")).toISOString(), "2026-12-16T13:00:00.000Z");
});

await ok("length mix: Short by default, every Nth auto-pick is Long", () => {
  const ideas = scored([idea({ trafficNum: 50000, score: 100 })]);
  const autoLog = [1, 2, 3, 4].map((n) => ({
    at: "2026-12-15T06:00:00.000Z", status: "queued", title: `Old ${n}`, query: `old story ${n}`,
  }));
  const plan = planAutoSelection({ ideas, autoLog, config: cfg({}), now: NOW });
  assert.equal(plan.selected[0].length, "long"); // 5th auto-pick
  assert.match(plan.selected[0].reason, /spark \d+ ≥ 75/);
  const shorts = planAutoSelection({ ideas, config: cfg({ AUTO_SELECT_LONG_EVERY: "0" }), now: NOW });
  assert.equal(shorts.selected[0].length, "short");
});

await ok("review hold + disabled are reflected in the plan", () => {
  const ideas = scored([idea({ trafficNum: 50000, score: 100 })]);
  const review = planAutoSelection({ ideas, config: cfg({ AUTO_SELECT_REVIEW: "on" }), now: NOW });
  assert.match(review.selected[0].reason, /held for review/);
  const off = planAutoSelection({ ideas, config: cfg({ AUTO_SELECT: "off" }), now: NOW });
  assert.equal(off.selected.length, 0);
  assert.match(off.skipped[0].reason, /auto-select off/);
});

await ok("niche ranking: aggregate strength, breadth beats single spike at equal top", () => {
  const ideas = [
    { title: "A1", niche: "money-habits", spark: 90 }, { title: "A2", niche: "money-habits", spark: 88 },
    { title: "A3", niche: "money-habits", spark: 86 },
    { title: "B1", niche: "money-facts", spark: 92 },
  ];
  const rank = nicheTrendRanking(ideas, { minSpark: 75 });
  assert.equal(rank[0].niche, "money-habits"); // three hot stories > one spike
  assert.equal(rank[0].rank, 1); assert.equal(rank[0].eligibleCount, 3);
  assert.equal(rank[1].niche, "money-facts");
  assert.ok(rank.every((r) => r.strength >= 0 && r.strength <= 100));
});

await ok("niche-first selection: hottest niche produced before cooler niche", () => {
  const mk = (n, niche, score) => idea({
    title: `Story ${n}`, query: ["alpha cold case clue","bravo bank heist","charlie courtroom twist","delta vanished woman"][n-1], niche,
    country: "US", countries: ["US"], trafficNum: 50000, score,
    sources: ["A", "B", "C"],
  });
  // True crime: three strong ideas (hottest niche). Mysteries: one
  // slightly higher-spark idea. Cap 2 must both come from true crime first.
  const ideas = scored([mk(1, "money-habits", 96), mk(2, "money-habits", 94), mk(3, "money-habits", 92), mk(4, "money-facts", 100)]);
  const plan = planAutoSelection({ ideas, config: cfg({ AUTO_SELECT_MAX_PER_DAY: "2" }), now: NOW });
  assert.equal(plan.nicheRanking[0].niche, "money-habits");
  assert.deepEqual(plan.selected.map((x) => x.idea.niche), ["money-habits", "money-habits"]);
  assert.equal(plan.selected[0].nicheRank, 1);
  assert.match(plan.selected[0].reason, /trending #1/);
});

await ok("top-niches config: parsed, clamped, 0 disables niche priority", () => {
  assert.equal(cfg({}).topNiches, 3);
  assert.equal(cfg({ AUTO_SELECT_TOP_NICHES: "1" }).topNiches, 1);
  assert.equal(cfg({ AUTO_SELECT_TOP_NICHES: "99" }).topNiches, 17);
  const mk = (n, niche, score) => idea({
    title: `Story ${n}`, query: ["echo prison escape","foxtrot missing hiker","golf courtroom verdict"][n-1], niche,
    country: "US", countries: ["US"], trafficNum: 50000, score, sources: ["A", "B", "C"],
  });
  const ideas = scored([mk(1, "money-habits", 90), mk(2, "money-habits", 90), mk(3, "money-facts", 100)]);
  const off = planAutoSelection({ ideas, config: cfg({ AUTO_SELECT_TOP_NICHES: "0", AUTO_SELECT_MAX_PER_DAY: "1" }), now: NOW });
  assert.equal(off.selected[0].idea.niche, "money-facts"); // raw spark wins when off
});

console.log(`\n${passed} autoselect tests passed`);
