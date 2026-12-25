// Production pack: the per-video extras every post needs beyond the MP4.
// Pure builders (unit-tested in worker/tools/production-test.mjs), used by
// the render worker (subtitle file + hook frame) and the posting function
// (platform descriptions, pinned-comment text, content warning).
//
// Added 2026-12-16 audit ("add any other necessary stuff"):
// - SRT/VTT subtitle FILE from shot timings (accessibility + optional
//   manual upload only — subtitles are never burned into the video).
// - Hook first-frame text: big on-screen hook title over the opening ~3s
//   (spoken hook line; NO burned-in subtitles) so the frame
//   TikTok/Facebook pick as cover already carries the hook.
// - Per-platform description templates with AI disclosure + hashtags.
// - Pinned-comment text (question that invites replies; posting it is a
//   manual/one-tap step — no platform API here can pin reliably).
// - Content warnings for sensitive cases (both niches here are sensitive:
//   true crime + money-facts), shown in Queue and prepended to descriptions.
// - Content fingerprint for duplicate/repost guarding at queue time.
// Deliberately NOT here: analytics fetching (needs per-platform read
// scopes + app review; posted-history already records ids/urls to join
// later) and auto pinned comments (YouTube commentThreads needs the
// youtube.force-ssl scope we do not request; TikTok/Facebook have no
// pin API for this flow).

const clip = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
export const cleanHashtags = (hashtags = []) =>
  [...new Set((hashtags || []).map((h) => "#" + String(h).trim().replace(/^#+/, "").replace(/[^a-zA-Z0-9_]/g, "")).filter((h) => h.length > 1))];

// ---------- content warnings ----------
const WARNINGS = {
  "money-habits": "Educational only, not financial advice.",
  "money-facts": "Educational only, not financial advice. Check current rules and rates.",
};
export const contentWarning = (niche) => WARNINGS[String(niche || "").toLowerCase()] || null;

// ---------- hook frame ----------
/** Short hook text for the opening frame / Reel cover (<= 6 words). */
export function hookFrameText({ thumbnailText = "", hook = "", title = "" } = {}) {
  const fromThumb = clip(thumbnailText, 60);
  if (fromThumb) return fromThumb.toUpperCase();
  const words = clip(hook || title, 120).split(/\s+/).filter(Boolean).slice(0, 6).join(" ");
  return words.toUpperCase() || "MONEY TIP";
}
/** Millisecond timestamp of the hook frame TikTok should use as cover. */
export const COVER_TIMESTAMP_MS = 500;

// ---------- subtitles ----------
const stamp = (sec, comma) => {
  const ms = Math.max(0, Math.round(sec * 1000));
  const h = String(Math.floor(ms / 36e5)).padStart(2, "0");
  const m = String(Math.floor(ms / 6e4) % 60).padStart(2, "0");
  const s = String(Math.floor(ms / 1000) % 60).padStart(2, "0");
  return `${h}:${m}:${s}${comma ? "," : "."}${String(ms % 1000).padStart(3, "0")}`;
};
// Split a long narration into <=42-char caption lines at word boundaries.
export function captionLines(text, max = 42) {
  const words = clip(text, 600).split(/\s+/).filter(Boolean);
  const lines = [];
  let line = "";
  for (const w of words) {
    if (line && (line + " " + w).length > max) { lines.push(line); line = w; }
    else line = line ? line + " " + w : w;
  }
  if (line) lines.push(line);
  return lines.length ? lines : [""];
}
/**
 * Subtitle cues from laid-out shots [{narration, start, duration}].
 * Long narrations split into sequential cues inside the shot window.
 */
export function subtitleCues(shots = []) {
  const cues = [];
  for (const shot of shots) {
    const text = clip(shot?.narration, 600);
    if (!text) continue;
    const start = Math.max(0, Number(shot.start) || 0);
    const dur = Math.max(0.4, Number(shot.duration) || 2);
    const lines = captionLines(text);
    // Group lines two per cue (standard subtitle block).
    const blocks = [];
    for (let i = 0; i < lines.length; i += 2) blocks.push(lines.slice(i, i + 2).join("\n"));
    const each = dur / blocks.length;
    blocks.forEach((block, i) => cues.push({
      start: start + i * each, end: start + (i + 1) * each - 0.04, text: block,
    }));
  }
  return cues.sort((a, b) => a.start - b.start);
}
export const buildSrt = (shots = []) =>
  subtitleCues(shots).map((c, i) => `${i + 1}\n${stamp(c.start, true)} --> ${stamp(c.end, true)}\n${c.text}\n`).join("\n");
export const buildVtt = (shots = []) =>
  "WEBVTT\n\n" + subtitleCues(shots).map((c) => `${stamp(c.start, false)} --> ${stamp(c.end, false)}\n${c.text}\n`).join("\n");

// ---------- descriptions + pinned comment ----------
const AI_LINE = "Animated explainer: narration and pixel-art animation are AI-generated; characters are fictional pixel-art people. Educational only, not financial advice. Rules and rates change, so check current official sources for your situation.";
export const noDashes = (v = "") => String(v ?? "")
  .replace(/\s*(?:[\u2014\u2013]|--)\s*/g, ", ").replace(/\s+-\s+/g, ", ")
  .replace(/,\s*,/g, ",").replace(/,\s*([.!?:;])/g, "$1").replace(/[ \t]{2,}/g, " ").trim();
export function buildDescriptions({ title = "", caption = "", hashtags = [], niche = null, format = "short", hook = "", contentWarning: warningOverride = null } = {}) {
  const tags = cleanHashtags(hashtags);
  const warning = clip(warningOverride, 300) || contentWarning(niche);
  const head = clip(caption || hook || title, 400);
  const youtube = [
    head,
    warning,
    AI_LINE,
    "Figures are round examples based on public sources such as the IRS, CFPB, Federal Reserve and BLS; details are fact-checked before publishing.",
    [...tags, ...(format === "short" ? ["#Shorts"] : [])].join(" "),
  ].filter(Boolean).join("\n\n").slice(0, 4900);
  const short = [head, warning, tags.join(" ")].filter(Boolean).join("\n").slice(0, 2200);
  const d = { youtube, tiktok: short, facebook: short, instagram: short };
  for (const k of Object.keys(d)) d[k] = d[k].split("\n").map(noDashes).join("\n");
  return d;
}
export function pinnedCommentText({ title = "", niche = null } = {}) {
  const t = clip(title, 90);
  const byNiche = {
    "money-habits": "What is your best money habit? 👇",
    "money-facts": "Did you know this about money? 👇",
  };
  return `${byNiche[String(niche || "").toLowerCase()] || "Which money topic should we cover next? 👇"}${t ? ` (${t})` : ""}`;
}

// ---------- duplicate / repost guard ----------
/** Stable fingerprint of a story (title+query normalised). Queueing the
 *  same story twice, or reposting a posted one, matches on this. */
export function contentFingerprint({ title = "", query = "" } = {}) {
  const norm = (v) => String(v || "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
  const base = norm(query) || norm(title);
  let h = 0x811c9dc5;
  for (let i = 0; i < base.length; i++) { h ^= base.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return base ? `fp-${(h >>> 0).toString(16)}` : null;
}
export function findDuplicate(idea = {}, { items = [], history = [] } = {}) {
  const fp = contentFingerprint(idea);
  if (!fp) return null;
  const hitItem = items.find((it) => contentFingerprint(it?.idea || {}) === fp);
  if (hitItem) return { where: "queue", id: hitItem.id, title: hitItem.idea?.title || "" };
  const hitHistory = history.find((h) => contentFingerprint(h || {}) === fp);
  if (hitHistory) return { where: "posted-history", id: hitHistory.id, title: hitHistory.title || "" };
  return null;
}

// ---------- failure alerts (Queue) ----------
/** Human alert lines for anything needing Isaac's attention on an item. */
export function itemAlerts(item = {}) {
  const alerts = [];
  const p = item.platforms || {};
  for (const [name, label] of [["youtube", "YouTube"], ["tiktok", "TikTok"], ["facebook", "Facebook"], ["instagram", "Instagram"]]) {
    const s = p[name]?.status;
    if (s === "failed") alerts.push(`${label} posting failed, retry from the Queue or upload manually.`);
    if (s === "not_configured") alerts.push(`${label} is not configured, MP4 kept for manual upload.`);
    if (s === "processing") alerts.push(`${label} is still processing, check the platform before reposting.`);
    if (s === "inbox") alerts.push(`${label} sent to the app inbox, finish posting in the app.`);
  }
  if (item.status === "failed" && !item.cloudinary) alerts.push("Render failed, retry continues from saved script/voice.");
  if (item.coverStatus && String(item.coverStatus).startsWith("failed")) alerts.push("Reel cover could not be attached, the platform picked its own frame.");
  if (item.thumbnailStatus && String(item.thumbnailStatus).startsWith("failed")) alerts.push("YouTube thumbnail could not be set, set it manually in YouTube Studio.");
  if (Array.isArray(item.silentShots) && item.silentShots.length) alerts.push(`${item.silentShots.length} shot(s) used silent fallback voice — review before posting.`);
  return alerts;
}
