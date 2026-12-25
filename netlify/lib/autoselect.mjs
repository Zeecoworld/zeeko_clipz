// Automatic idea selection: popularity "spark" score (0-100) per idea, then
// auto-queue the highest-spark stories into video production under hard
// caps. Pure logic (no Blobs/network) so worker/tools/autoselect-test.mjs
// can exercise every rule; wiring lives in lib/autoselect-run.mjs, called
// after each realtime refresh (generate.mjs) and from the Ideas tab's
// "Auto-select now" button (queue function).
//
// Spark components (sum = 100):
//   trendStrength 35  Google Trends traffic (log scale) or kind baseline
//                     (trends/related/reddit/autocomplete/news), breakout
//   candidateScore 25 the realtime pipeline's own story-worthiness score
//   sources       15  how many independent feeds carry the story
//   countries     10  country presence (US-only channel; ALL/global = 6)
//   recency       10  how fresh the signal is
//   velocity       3  spark movement since the previous refresh
//   niche          2  niche performance placeholder (neutral 0.5 until
//                     real per-niche view data is wired in)
//
// Safety rails (all enforced here, before anything is queued):
// - AUTO_SELECT=off disables entirely; UI setting beats env (run layer).
// - Spark >= AUTO_SELECT_MIN_SPARK (default 75) auto-queues freely, up to
//   the daily cap. Daily-minimum fill: AUTO_SELECT_MIN_PER_DAY (default 2)
//   guarantees at least 2 auto-queued/day when eligible ideas exist — if
//   fewer than the minimum clear spark>=75, the best remaining eligible
//   ideas (spark >= 40, money-habits/money-facts only, still deduped, never a
//   repeat story) fill up to the minimum, so the threshold cannot starve
//   the channel below 2/day. Picks beyond the minimum still need >= 75.
// - At most AUTO_SELECT_MAX_PER_DAY (default 3) auto-queued per calendar
//   day in AUTO_SELECT_TZ (default Africa/Lagos), counting today's earlier
//   auto-selections from the log AND the queue, so refreshes can't stack.
// - Never re-queue the same story: exact/similar title+query match against
//   the current queue, the posted-history log and the auto-select log.
// - Niche trend rank FIRST (Isaac, 2026-12-16): each refresh ranks niches
//   by aggregate trend strength (nicheTrendRanking); auto-queue picks come
//   from the highest-trending niche first, then the next, considering the
//   top AUTO_SELECT_TOP_NICHES niches (default 3) before any lower niche
//   is used to fill remaining daily slots. Country balance and repeat
//   penalties are secondary to niche rank (raw spark still gates entry).
// - Posting slots are spaced (AUTO_SELECT_SLOTS in AUTO_SELECT_TZ, at
//   least AUTO_SELECT_MIN_GAP_HOURS apart, never colliding with an
//   existing scheduled video, always >=45 min out for rendering).
// - Length: Short by default; every AUTO_SELECT_LONG_EVERY-th auto pick
//   (default 5, 0 = never) becomes a Long.
// - AUTO_SELECT_REVIEW=on queues as a draft needing one-click approval in
//   the Queue instead of dispatching the render immediately.
// - factCheckNote is untouched: it is generated with the idea, travels to
//   the queue item, and stays visible for review either way.
import { titleKey } from "./realtime.mjs";
import { parseToggle } from "./autodelete.mjs";
import { normalizeNiche } from "./config.mjs";

// Floor for daily-minimum fill picks: below this an idea is too weak to
// produce even to reach the daily minimum.
export const FILL_MIN_SPARK = 40;

export { parseToggle };
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = (v, dflt) => { const n = Number(v); return Number.isFinite(n) ? n : dflt; };

export function parseAutoSelectConfig(env = process.env, settings = {}) {
  const slots = String(env?.AUTO_SELECT_SLOTS || "09:00,14:00,19:00")
    .split(/[, ]+/).filter((s) => /^([01]?\d|2[0-3]):[0-5]\d$/.test(s))
    .map((s) => s.padStart(5, "0"));
  return {
    enabled: typeof settings.enabled === "boolean" ? settings.enabled : parseToggle(env?.AUTO_SELECT, true),
    review: typeof settings.review === "boolean" ? settings.review : parseToggle(env?.AUTO_SELECT_REVIEW, false),
    minSpark: clamp(num(env?.AUTO_SELECT_MIN_SPARK, 75), 0, 100),
    maxPerDay: clamp(Math.floor(num(env?.AUTO_SELECT_MAX_PER_DAY, 3)), 0, 20),
    // At least this many auto-queued per day when eligible ideas exist
    // (daily-minimum fill below the spark threshold; 0 disables the fill).
    minPerDay: clamp(Math.floor(num(env?.AUTO_SELECT_MIN_PER_DAY, 2)), 0, 20),
    longEvery: clamp(Math.floor(num(env?.AUTO_SELECT_LONG_EVERY, 5)), 0, 50),
    // Niches considered first, in trend-rank order (0 = no niche priority).
    // Only two niches exist now (money-habits, money-facts).
    topNiches: clamp(Math.floor(num(env?.AUTO_SELECT_TOP_NICHES, 3)), 0, 17),
    minGapHours: clamp(num(env?.AUTO_SELECT_MIN_GAP_HOURS, 4), 0, 72),
    leadMinutes: clamp(num(env?.AUTO_SELECT_LEAD_MINUTES, 45), 5, 1440),
    slots: slots.length ? [...new Set(slots)].sort() : ["09:00", "14:00", "19:00"],
    timeZone: env?.AUTO_SELECT_TZ || "Africa/Lagos",
  };
}

// ---------- spark score ----------
const KIND_BASE = { trends: 0.8, related: 0.75, reddit: 0.6, autocomplete: 0.55, news: 0.45 };
export function sparkScore(idea = {}, { now = Date.now(), previousSpark = null, nichePerformance = {} } = {}) {
  // Trend strength: real traffic when present (200 searches is a whisper,
  // 100k+ is a roar), else the kind baseline; breakout related searches max.
  const traffic = num(idea.trafficNum, 0);
  const trafficPart = traffic > 0 ? clamp(Math.log10(traffic + 1) / 5.3, 0, 1) : 0; // ~200k -> 1
  let kindPart = KIND_BASE[idea.kind] ?? 0.4;
  if (/breakout/i.test(`${idea.signal || ""} ${idea.trendSignal || ""}`)) kindPart = 0.97;
  else if (/rising on google trends/i.test(`${idea.signal || ""}`)) kindPart = Math.max(kindPart, 0.8);
  const trendStrength = 35 * Math.max(trafficPart, kindPart);

  const candidateScore = 25 * clamp(num(idea.score, 50) / 100, 0, 1);

  const nSources = Math.max(1, (idea.sources || [idea.source]).filter(Boolean).length);
  const sources = [0, 9, 12, 14, 15][Math.min(nSources, 4)];

  const countries = [...new Set((idea.countries || [idea.country]).filter(Boolean))];
  const realCountries = countries.filter((c) => c !== "ALL").length;
  const countryPart = realCountries >= 3 ? 10 : realCountries === 2 ? 8 : countries.includes("ALL") ? 6 : 5;

  let recency = 5; // unknown age: neutral
  if (idea.publishedAt && !isNaN(Date.parse(idea.publishedAt))) {
    const ageH = (now - Date.parse(idea.publishedAt)) / 36e5;
    recency = ageH < 3 ? 10 : ageH < 12 ? 8 : ageH < 36 ? 5 : ageH < 24 * 7 ? 2 : 0;
  }

  let velocity = 1.5; // first sighting: neutral
  if (previousSpark != null && Number.isFinite(Number(previousSpark))) {
    velocity = clamp(1.5 + (num(idea.score, 50) - Number(previousSpark)) / 12, 0, 3);
  }

  const nichePerf = clamp(num(nichePerformance?.[idea.niche], 0.5), 0, 1);
  const niche = 2 * nichePerf;

  const breakdown = {
    trendStrength: r1(trendStrength), candidateScore: r1(candidateScore),
    sources, countries: countryPart, recency, velocity: r1(velocity), niche: r1(niche),
  };
  const spark = Math.round(clamp(Object.values(breakdown).reduce((a, b) => a + b, 0), 0, 100));
  const bits = [];
  if (traffic > 0) bits.push(`${idea.traffic || traffic} searches`);
  if (nSources > 1) bits.push(`${nSources} sources`);
  if (realCountries > 1) bits.push(`${realCountries} countries`);
  if (recency >= 8) bits.push("fresh signal");
  if (velocity > 2.2) bits.push("rising fast");
  return { spark, breakdown, reason: bits.length ? bits.join(" · ") : (idea.trendSignal || idea.source || "trend signal") };
}
const r1 = (v) => Math.round(v * 10) / 10;

/** Annotate ideas with spark/breakdown/reason. previousSparks: Map or
 *  object of storyKey -> previous candidate score (velocity input). */
export function scoreIdeas(ideas = [], { now = Date.now(), previousScores = {}, nichePerformance = {} } = {}) {
  return ideas.map((idea) => {
    const prev = previousScores instanceof Map ? previousScores.get(storyKey(idea)) : previousScores[storyKey(idea)];
    const { spark, breakdown, reason } = sparkScore(idea, { now, previousSpark: prev ?? null, nichePerformance });
    return { ...idea, spark, sparkBreakdown: breakdown, sparkReason: reason };
  });
}

// ---------- niche trend ranking ----------
/**
 * Rank niches by how strongly they are trending THIS refresh. Strength
 * (0-100) blends the niche's best spark, its top-3 average and breadth
 * (how many of its ideas clear the auto-select threshold), so a niche
 * with several hot stories outranks one with a single spike, and a lone
 * breakout still leads a niche full of lukewarm ideas.
 * Returns [{ niche, rank, strength, ideaCount, eligibleCount, topSpark,
 * avgSpark, topTitle }] sorted hottest first. Pure + deterministic.
 */
export function nicheTrendRanking(ideas = [], { minSpark = 75 } = {}) {
  const byNiche = new Map();
  for (const idea of ideas) {
    const niche = String(idea?.niche || idea?.pillar || "unassigned").toLowerCase().replace(/\s+/g, "-");
    if (!byNiche.has(niche)) byNiche.set(niche, []);
    byNiche.get(niche).push(idea);
  }
  const rows = [...byNiche.entries()].map(([niche, list]) => {
    const sparks = list.map((i) => num(i.spark, 0)).sort((a, b) => b - a);
    const topSpark = sparks[0] || 0;
    const top3 = sparks.slice(0, 3);
    const avgTop3 = top3.reduce((a, b) => a + b, 0) / Math.max(1, top3.length);
    const eligibleCount = sparks.filter((v) => v >= minSpark).length;
    const breadth = Math.min(15, eligibleCount * 5 + Math.min(5, list.length));
    const strength = Math.round(clamp(topSpark * 0.6 + avgTop3 * 0.25 + breadth, 0, 100));
    const top = [...list].sort((a, b) => num(b.spark, 0) - num(a.spark, 0))[0];
    return {
      niche, strength, ideaCount: list.length, eligibleCount, topSpark,
      avgSpark: Math.round(sparks.reduce((a, b) => a + b, 0) / Math.max(1, sparks.length)),
      topTitle: top?.title || top?.query || "",
    };
  }).sort((a, b) => b.strength - a.strength || b.topSpark - a.topSpark || b.eligibleCount - a.eligibleCount || b.ideaCount - a.ideaCount || a.niche.localeCompare(b.niche));
  return rows.map((r, i) => ({ ...r, rank: i + 1 }));
}
export const nicheKeyOf = (idea = {}) =>
  String(idea?.niche || idea?.pillar || "unassigned").toLowerCase().replace(/\s+/g, "-");

// ---------- dedupe ----------
export const storyKey = (x = {}) => titleKey(x.query || x.title || "");
const tokens = (t) => new Set(titleKey(t).split(" ").filter(Boolean));
export function similarStory(a, b) {
  const A = tokens(a), B = tokens(b);
  if (!A.size || !B.size) return false;
  let inter = 0; for (const w of A) if (B.has(w)) inter++;
  return inter / Math.min(A.size, B.size) >= 0.72;
}
/** All story texts already spoken for: queue items, posted history,
 *  auto-select log. An idea matching any of them is never re-queued. */
export function spokenForTexts({ items = [], history = [], autoLog = [] } = {}) {
  const texts = [];
  for (const it of items) texts.push(it?.idea?.query, it?.idea?.title, it?.videoTitle);
  for (const h of history) texts.push(h?.query, h?.title);
  for (const e of autoLog) if (e?.status === "queued" || e?.status === "draft") texts.push(e?.query, e?.title);
  return texts.filter((t) => t && String(t).trim().length > 3);
}
export const isDuplicateStory = (idea, texts) =>
  texts.some((t) => similarStory(idea.query || idea.title, t) || similarStory(idea.title, t));

// ---------- day / slot helpers (timezone-aware) ----------
export function dayKey(now = Date.now(), timeZone = "Africa/Lagos") {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(now));
  } catch { return new Date(now).toISOString().slice(0, 10); }
}
// UTC instant of a wall-clock time (HH:MM) on a dayKey date in timeZone.
export function slotInstant(day, hhmm, timeZone = "Africa/Lagos") {
  const [y, m, d] = day.split("-").map(Number);
  const [hh, mm] = hhmm.split(":").map(Number);
  let guess = Date.UTC(y, m - 1, d, hh, mm);
  for (let i = 0; i < 2; i++) {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
    }).formatToParts(new Date(guess));
    const p = Object.fromEntries(parts.map((x) => [x.type, Number(x.value)]));
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    guess += Date.UTC(y, m - 1, d, hh, mm) - asUtc;
  }
  return guess;
}
const addDays = (day, n) => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};

/** Next publish slots: configured daily slots in the timezone, at least
 *  leadMinutes out, at least minGapHours from every existing/new slot. */
export function planSlots(count, { now = Date.now(), existingTimes = [], config }) {
  const gapMs = config.minGapHours * 36e5;
  const taken = existingTimes.map((t) => new Date(t).getTime()).filter((t) => !isNaN(t));
  const out = [];
  const startDay = dayKey(now, config.timeZone);
  for (let d = 0; out.length < count && d < 14; d++) {
    for (const slot of config.slots) {
      if (out.length >= count) break;
      const t = slotInstant(addDays(startDay, d), slot, config.timeZone);
      if (t < now + config.leadMinutes * 6e4) continue;
      if ([...taken, ...out].some((x) => Math.abs(x - t) < gapMs)) continue;
      out.push(t);
    }
  }
  // Slots exhausted (tiny slot list + huge gap): fall back to gap-spaced
  // times after the last taken slot so auto-select never deadlocks.
  let cursor = Math.max(now + config.leadMinutes * 6e4, ...(taken.length ? taken : [0]), ...(out.length ? out : [0]));
  while (out.length < count) { cursor += Math.max(gapMs, 36e5); out.push(cursor); }
  return out.map((t) => new Date(t).toISOString());
}

// ---------- the selection plan ----------
const OFF_BRAND = /\b(meme ?coin|pump and dump|stock picks?|best stocks? to buy|guaranteed returns?|get rich quick|forex|sports betting|casino|day trading|options trading|nft|lawsuit|sue[sd]?|trump|biden|election|senate|senator|senators|congress|congressional|house of representatives|white house|pentagon|secretary of defense|hegseth|testify|testifies|testimony|hearing|panel|subpoena|impeach\w*|indict\w*|republicans?|democrats?|gop|governor|mayor|supreme court|cabinet|administration|campaign|ballot|midterms?|vote[sd]?|celebrity|actor|actress|movie|album|box office)\b/i;
export const isEntertainmentNews = (idea = {}) => OFF_BRAND.test(`${idea.title || ""} ${idea.query || ""}`);

/**
 * Decide which ideas auto-queue now. Pure: caller supplies ideas (already
 * spark-scored), current queue items, posted history and the auto log.
 * Returns { selected: [{idea, length, publishAt, reason, nicheRank,
 * nicheStrength}], skipped, todayCount, capLeft, nicheRanking }.
 * Selection is niche-trend-first: ideas from the highest-trending niche
 * are picked before lower niches (top AUTO_SELECT_TOP_NICHES niches are
 * exhausted first; lower niches only fill slots the top niches cannot).
 */
export function planAutoSelection({ ideas = [], items = [], history = [], autoLog = [], config, now = Date.now() }) {
  const today = dayKey(now, config.timeZone);
  const autoToday = [
    ...autoLog.filter((e) => (e.status === "queued" || e.status === "draft") && dayKey(e.at, config.timeZone) === today),
    // Queue items carry their own stamp too (covers a lost log write).
    ...items.filter((it) => it?.autoSelect?.selectedAt && dayKey(it.autoSelect.selectedAt, config.timeZone) === today)
      .map((it) => ({ title: it.idea?.title, query: it.idea?.query, country: it.idea?.country, niche: it.idea?.niche })),
  ];
  // Dedupe the two sources by story so one pick is never counted twice.
  const counted = [];
  for (const e of autoToday) if (!counted.some((c) => similarStory(e.query || e.title, c.query || c.title))) counted.push(e);
  const todayCount = counted.length;
  const capLeft = Math.max(0, config.maxPerDay - todayCount);
  const skipped = [];
  const nicheRanking = nicheTrendRanking(ideas, { minSpark: config.minSpark });
  const rankOf = new Map(nicheRanking.map((r) => [r.niche, r]));
  if (!config.enabled) return { selected: [], skipped: ideas.map((i) => ({ title: i.title, spark: i.spark, reason: "auto-select off" })), todayCount, capLeft, nicheRanking };
  if (!capLeft) return { selected: [], skipped: ideas.map((i) => ({ title: i.title, spark: i.spark, reason: `daily cap reached (${config.maxPerDay}/day)` })), todayCount, capLeft, nicheRanking };

  const texts = spokenForTexts({ items, history, autoLog });
  // Daily minimum: how many picks this run must make (counting today's
  // earlier picks) so the day reaches AUTO_SELECT_MIN_PER_DAY.
  const minNeeded = Math.max(0, Math.min(config.minPerDay ?? 2, config.maxPerDay) - todayCount);
  const pool = [];      // spark >= threshold: freely auto-queueable
  const fillPool = [];  // below threshold but eligible for the daily-minimum fill
  for (const idea of [...ideas].sort((a, b) => (b.spark || 0) - (a.spark || 0))) {
    if (isEntertainmentNews(idea)) { skipped.push({ title: idea.title, spark: idea.spark, reason: "off-brand topic" }); continue; }
    if (isDuplicateStory(idea, texts)) { skipped.push({ title: idea.title, spark: idea.spark, reason: "already queued/posted (dedupe)" }); continue; }
    if ((idea.spark || 0) >= config.minSpark) { pool.push(idea); continue; }
    // Fill eligibility: decent spark floor + a real chibi niche (true
    // crime / money-facts only — legacy/other niches never fill).
    const niche = normalizeNiche(idea.niche || idea.pillar);
    if ((idea.spark || 0) >= FILL_MIN_SPARK && niche && niche !== "auto") fillPool.push(idea);
    else skipped.push({ title: idea.title, spark: idea.spark, reason: `spark ${idea.spark} < ${config.minSpark}` });
  }

  // Niche-trend-first greedy: an idea's adjusted score is dominated by
  // its niche's trend rank (15 points per rank step, so the hottest
  // niche's eligible stories are produced before a cooler niche's, even
  // at somewhat higher raw spark), then raw spark, with country-repeat
  // and same-niche-repeat penalties only as secondary balance. The top
  // AUTO_SELECT_TOP_NICHES niches are exhausted before lower niches may
  // fill remaining slots (topNiches=0 disables niche priority).
  const topNiches = config.topNiches ?? 3;
  const countryCount = {}, nicheCount = {};
  for (const e of counted) {
    if (e.country) countryCount[e.country] = (countryCount[e.country] || 0) + 1;
    if (e.niche) nicheCount[nicheKeyOf(e)] = (nicheCount[nicheKeyOf(e)] || 0) + 1;
  }
  const rankIndex = (idea) => (rankOf.get(nicheKeyOf(idea))?.rank ?? nicheRanking.length + 1) - 1;
  const picked = []; // [{idea, fill}] — fill=true marks daily-minimum picks
  const pickFrom = (from, limit, fill) => {
    while (picked.length < limit && from.length) {
      const inTop = topNiches > 0 ? from.filter((i) => rankIndex(i) < topNiches) : [];
      const candidates = inTop.length ? inTop : from;
      let best = null, bestAdj = -Infinity;
      for (const idea of candidates) {
        const adj = idea.spark
          - (topNiches > 0 ? 15 * rankIndex(idea) : 0)
          - 3 * (countryCount[idea.country] || 0)
          - 2 * (nicheCount[nicheKeyOf(idea)] || 0);
        if (adj > bestAdj) { bestAdj = adj; best = idea; }
      }
      from.splice(from.indexOf(best), 1);
      // A pick can make a similar pooled story a duplicate; drop those
      // from BOTH pools so a fill pick can never repeat a threshold pick.
      for (const p of [pool, fillPool]) {
        for (let i = p.length - 1; i >= 0; i--) {
          if (similarStory(p[i].query || p[i].title, best.query || best.title) || similarStory(p[i].title, best.title)) {
            skipped.push({ title: p[i].title, spark: p[i].spark, reason: "already queued/posted (dedupe)" });
            p.splice(i, 1);
          }
        }
      }
      picked.push({ idea: best, fill });
      countryCount[best.country] = (countryCount[best.country] || 0) + 1;
      nicheCount[nicheKeyOf(best)] = (nicheCount[nicheKeyOf(best)] || 0) + 1;
      texts.push(best.query, best.title); // later picks can't duplicate it
    }
  };
  // 1) Threshold picks fill up to the daily cap. 2) Only if that leaves
  // the day below the daily minimum, best-available fill picks top it up
  // to the minimum (never beyond it — extra picks still need spark>=75).
  pickFrom(pool, capLeft, false);
  if (picked.length < minNeeded) pickFrom(fillPool, Math.min(capLeft, minNeeded), true);
  for (const idea of pool) skipped.push({ title: idea.title, spark: idea.spark, reason: "above threshold but daily cap filled from higher-trending niches first" });
  for (const idea of fillPool) skipped.push({ title: idea.title, spark: idea.spark, reason: `spark ${idea.spark} < ${config.minSpark} (daily minimum already met)` });

  const totalAutoBefore = autoLog.filter((e) => e.status === "queued" || e.status === "draft").length;
  const publishAts = planSlots(picked.length, {
    now, config,
    existingTimes: items.filter((it) => ["rendering", "ready", "draft"].includes(it.status)).map((it) => it.publishAt),
  });
  const selected = picked.map(({ idea, fill }, i) => {
    const nth = totalAutoBefore + i + 1;
    const length = config.longEvery > 0 && nth % config.longEvery === 0 ? "long" : "short";
    const nr = rankOf.get(nicheKeyOf(idea));
    const sparkPart = fill
      ? `🔥 spark ${idea.spark} (daily-minimum fill: best available under spark ${config.minSpark}, guaranteeing ${Math.min(config.minPerDay ?? 2, config.maxPerDay)}/day)`
      : `🔥 spark ${idea.spark} ≥ ${config.minSpark} (${idea.sparkReason || "trend signal"})`;
    return {
      idea, length, publishAt: publishAts[i], fill,
      nicheRank: nr?.rank ?? null, nicheStrength: nr?.strength ?? null,
      reason: `${sparkPart} · ${idea.niche || idea.pillar || "niche"} is trending #${nr?.rank ?? "?"} (strength ${nr?.strength ?? "?"}) · auto-pick #${nth}${length === "long" ? " · Long (every-" + config.longEvery + " mix)" : " · Short"}${config.review ? " · held for review" : ""}`,
    };
  });
  return { selected, skipped, todayCount, capLeft, nicheRanking, minPerDay: config.minPerDay ?? 2, fillCount: selected.filter((s) => s.fill).length };
}
