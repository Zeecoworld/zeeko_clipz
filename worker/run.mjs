// Render worker. For each queued idea:
//   shot-spec script (Gemini, validated by engine validateSpec)
//   -> narrator voiceover per shot (Gemini TTS, silent fallback labelled)
//   -> layout shots on a timeline -> Remotion render (main composition,
//      plus 'Thumbnail' still for long) -> Cloudinary -> report "ready"
//      to Netlify with caption/hashtags/thumbnail URL.
// Netlify then posts at the scheduled time (selected platforms) and cleans up.
// Production data (script, voice) is SAVED BEFORE rendering, locally and on
// Netlify, so a failed job resumes at the stage that failed.
// Runs in GitHub Actions (.github/workflows/render.yml) or any Node 20+ box.
//
// Engine contract (scene agent owns worker/remotion/** and
// worker/engine/spec.mjs): spec.mjs exports validateSpec(raw,format)
// (incl. hookText/hookLines), wordTimings, sceneSeed; Remotion
// compositions: main story (props: shots with start/duration, format,
// seed, hookText/hookLines — NO burned-in subtitles), 'Thumbnail' and
// 'ReelCover'. Composition IDs below must match worker/remotion/Root.jsx.
// Missing engine files fail with a clear message at script/render time,
// not at import time.
import { illustrate } from "./engine/pixai.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { pickFormat, ACTS } from "../netlify/lib/config.mjs";
import { autoDeleteEnabled, autoDeleteThumbnailEnabled } from "../netlify/lib/autodelete.mjs";
import { isTransient, xfetch } from "../netlify/lib/llm.mjs";
import { writeScript, loadSpecEngine } from "./engine/script.mjs";
import { buildSrt, buildVtt, buildDescriptions, pinnedCommentText, contentWarning, hookFrameText, COVER_TIMESTAMP_MS } from "../netlify/lib/production.mjs";
import { voiceShots, assembleWav, SR } from "./engine/tts.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hashSeed = (s) => [...String(s)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);

// Deterministic per-video seed: same video -> same scenes on resume/re-render.
async function sceneSeedFor(id, title) {
  try {
    const engine = await loadSpecEngine();
    if (typeof engine.sceneSeed === "function") {
      const v = engine.sceneSeed(title, id); // engine signature: sceneSeed(title, id)
      if (typeof v === "number" && Number.isFinite(v)) return v;
      if (typeof v === "string" && v) return hashSeed(v);
    }
  } catch { /* engine missing: script/render stages raise the clear error */ }
  return hashSeed(`${id}:${title}`);
}

// Lay shots on the timeline: short lead-in, a beat between shots, tail room
// for the ending card. Each shot gains start/duration/voiceStart (seconds).
export function layoutShots(shots, durs, withTimings = null) {
  const PAD = 0.35, TAIL = 0.6;
  const durations = shots.map((s, i) => Math.max(0.6, durs[i] || 2) + PAD);
  if (durations.length) durations[durations.length - 1] += TAIL - PAD;
  let laid;
  if (typeof withTimings === "function") {
    // Engine helper: attaches start/duration exactly as the composition expects.
    laid = withTimings({ shots }, durations).shots;
  } else {
    let t = 0;
    laid = shots.map((s, i) => { const shot = { ...s, start: t, duration: durations[i] }; t += durations[i]; return shot; });
  }
  laid = laid.map((s, i) => ({ ...s, index: i, voiceStart: s.start, voiceDuration: Math.max(0.6, durs[i] || 2) }));
  const last = laid[laid.length - 1];
  return { shots: laid, durationSec: last ? last.start + last.duration : 0 };
}

// Saved production data: local disk (resumes within this run) + Netlify Blobs
// via queue-data (resumes across runs). Mirrors yt-idea-engine.
export function prodStore(id, dir) {
  const base = process.env.NETLIFY_URL, h = { "x-worker-secret": process.env.WORKER_SECRET || "" };
  const remote = !!base && !!process.env.WORKER_SECRET, pushed = new Set();
  const url = (q = "") => `${base}/.netlify/functions/queue-data?id=${id}${q}`;
  const file = path.join(dir, "prod.json"), segFile = (i) => path.join(dir, `seg-${i}.pcm`);
  const post = (patch) => xfetch(url(), { method: "POST", headers: { ...h, "content-type": "application/json" }, body: JSON.stringify({ patch }) }, { timeout: 20000, label: "Saving progress" }).then((r) => { if (!r.ok) throw new Error(`Saving progress failed (${r.status})`); });
  const put = (i, buf) => xfetch(url(`&seg=${i}`), { method: "PUT", headers: h, body: buf }, { timeout: 30000, label: "Saving voiceover" }).then((r) => { if (!r.ok) throw new Error(`Saving voiceover failed (${r.status})`); pushed.add(i); });
  return {
    async load() {
      if (fs.existsSync(file)) try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch {}
      if (remote) {
        try { const r = await xfetch(url(), { headers: h }, { timeout: 20000, label: "Loading saved progress" }); if (r.ok) { const j = await r.json(); fs.writeFileSync(file, JSON.stringify(j)); return j; } }
        catch (e) { console.warn(e.message); }
      }
      return {};
    },
    async save(patch) {
      let cur = {};
      try { cur = JSON.parse(fs.readFileSync(file, "utf8")); } catch {}
      fs.writeFileSync(file, JSON.stringify({ ...cur, ...patch }));
      if (remote) await post(patch);
    },
    async saveSeg(i, buf) { fs.writeFileSync(segFile(i), buf); if (remote) await put(i, buf); },
    async loadSeg(i) {
      if (fs.existsSync(segFile(i))) return fs.readFileSync(segFile(i));
      if (remote) try { const r = await xfetch(url(`&seg=${i}`), { headers: h }, { timeout: 30000, label: "Loading saved voiceover" }); if (r.ok) { const b = Buffer.from(await r.arrayBuffer()); fs.writeFileSync(segFile(i), b); pushed.add(i); return b; } } catch (e) { console.warn(e.message); }
      return null;
    },
    async flush(prod) {
      if (!remote) return;
      await post(prod);
      for (const i of Object.keys(prod.voice || {})) if (!pushed.has(+i) && fs.existsSync(segFile(i))) await put(+i, fs.readFileSync(segFile(i)));
    },
  };
}

async function cloudinaryUpload(file, id, kind) {
  const { CLOUDINARY_CLOUD_NAME: cloud, CLOUDINARY_API_KEY: key, CLOUDINARY_API_SECRET: secret } = process.env;
  if (!cloud || !key || !secret) throw new Error("Cloudinary secrets are not set (CLOUDINARY_CLOUD_NAME/API_KEY/API_SECRET).");
  const isImage = kind === "image" || kind === "cover";
  const timestamp = String(Math.floor(Date.now() / 1000));
  const folder = isImage ? "pixel-thumbnails" : "pixel-stories";
  const public_id = `${kind === "cover" ? "cover" : isImage ? "thumb" : "pixel"}-${id}`;
  const signature = createHash("sha1").update(`folder=${folder}&public_id=${public_id}&timestamp=${timestamp}${secret}`).digest("hex");
  const fd = new FormData();
  fd.append("file", new Blob([fs.readFileSync(file)], { type: isImage ? "image/jpeg" : "video/mp4" }), kind === "cover" ? "cover.jpg" : isImage ? "thumbnail.jpg" : "pixel.mp4");
  Object.entries({ api_key: key, timestamp, folder, public_id, signature }).forEach(([k, v]) => fd.append(k, v));
  const r = await xfetch(`https://api.cloudinary.com/v1_1/${cloud}/${isImage ? "image" : "video"}/upload`, { method: "POST", body: fd }, { timeout: 300000, label: "Cloudinary upload" });
  const j = await r.json().catch(() => ({}));
  if (!j.secure_url) throw new Error("Cloudinary upload failed: " + (j.error?.message || r.status));
  return { publicId: j.public_id, url: j.secure_url };
}

// PNG still -> JPEG under YouTube's 2 MB custom-thumbnail limit (ffmpeg in CI).
function toJpeg(png, jpg) {
  return new Promise((resolve, reject) => {
    const pr = spawn("ffmpeg", ["-y", "-v", "error", "-i", png, "-q:v", "3", jpg], { stdio: ["ignore", "ignore", "pipe"] });
    let err = ""; pr.stderr.on("data", (d) => { err += d; });
    pr.on("error", reject);
    pr.on("close", (code) => (code === 0 ? resolve() : reject(new Error("ffmpeg thumbnail convert failed: " + err.slice(-160)))));
  });
}

async function main() {
  if (!process.env.PAYLOAD) throw new Error('PAYLOAD env var is not set. Expected JSON: {"items":[{"id":"abc","idea":{"title":"...","length":"short"}}]}');
  const P = JSON.parse(process.env.PAYLOAD);
  if (!Array.isArray(P.items) || !P.items.length) throw new Error("PAYLOAD.items must be a non-empty array.");
  // Without these the job can finish while the Queue never hears about it.
  process.env.NETLIFY_URL = (process.env.NETLIFY_URL || "").trim().replace(/\/+$/, "");
  if (process.env.GITHUB_ACTIONS && (!process.env.NETLIFY_URL || !process.env.WORKER_SECRET)) throw new Error("NETLIFY_URL or WORKER_SECRET is missing in GitHub repo secrets.");
  // Returns true only when Netlify accepted the update (local-copy cleanup
  // below depends on the ready report actually landing).
  const report = async (id, patch) => {
    if (!process.env.NETLIFY_URL) return false;
    try {
      const r = await xfetch(`${process.env.NETLIFY_URL}/.netlify/functions/queue-status`, { method: "POST", headers: { "content-type": "application/json", "x-worker-secret": process.env.WORKER_SECRET || "" }, body: JSON.stringify({ id, ...patch }) }, { timeout: 20000, label: "Status update" });
      if (!r.ok) console.warn(`Status update was refused (${r.status}). ${r.status === 403 ? "WORKER_SECRET in GitHub does not match WORKER_SECRET in Netlify." : r.status === 400 ? "Netlify does not know this video id (was it removed?)." : ""}`);
      return r.ok;
    } catch (e) { console.warn(e.message); return false; }
  };
  const renderedThisRun = new Set();

  const renderOne = async ({ id, idea }, st) => {
    const dir = path.resolve("work", String(id).replace(/\W/g, "_"));
    fs.mkdirSync(dir, { recursive: true });
    const ps = prodStore(id, dir), prod = await ps.load();
    const format = pickFormat(idea); // per-idea length > FORMAT > CHIBI_FORMAT > short
    const seed = prod.seed ?? (await sceneSeedFor(id, idea.title));
    if (prod.seed !== seed) { prod.seed = seed; await ps.save({ seed }); }
    const saved = () => [prod.script && "script", Object.keys(prod.voice || {}).length && "voiceover"].filter(Boolean);
    const stage = (name, detail = "") => { st.stage = name; st.saved = saved(); return report(id, { status: "rendering", stage: name, detail, saved: st.saved }); };
    if (saved().length) console.log(`Resuming ${id}: already saved (${saved().join(", ")}), skipping those stages.`);

    // 1. Shot-spec script (Gemini + validateSpec). Saved immediately.
    // A format change invalidates the old script and voice.
    if (prod.script && prod.script.format !== format) { prod.script = null; prod.voice = {}; prod.thumbnail = null; prod.cover = null; }
    if (!prod.script) {
      await stage("script");
      const m = await writeScript(idea, format);
      prod.script = { ...m.spec, provider: m.provider, model: m.model, estSeconds: m.estSeconds, savedAt: new Date().toISOString() };
      await ps.save({ script: prod.script });
    }
    const spec = prod.script;
    // Anime artwork per shot (only when PIXAI_API_KEY is set). Saved so a retry does not pay twice.
    await illustrate(spec.shots, { save: () => ps.save({ script: prod.script }) });

    // 2. Narrator voiceover, shot by shot. Saved recordings are never
    // re-spoken, except silent-fallback shots, which are retried on resume.
    prod.voice = prod.voice || {};
    const { segs, durs, silentShots, ttsNote } = await voiceShots(spec.shots, {
      have: async (i) => (prod.voice[i] && !prod.voice[i].silent ? ps.loadSeg(i) : null),
      start: (i, n) => stage("voice", `shot ${i + 1} of ${n}`),
      saved: async (i, buf, { silent }) => { await ps.saveSeg(i, buf); prod.voice[i] = { dur: buf.length / (SR * 2), silent: !!silent }; await ps.save({ voice: prod.voice }); st.saved = saved(); },
    });
    if (ttsNote) console.warn(ttsNote);
    await ps.flush(prod); // production data is on Netlify before rendering starts

    // 3. Timeline + assembled narration WAV in the Remotion public dir.
    const engine = await loadSpecEngine().catch(() => null);
    const { shots, durationSec } = layoutShots(spec.shots, durs, engine?.withTimings);
    const hasVoice = silentShots.length < shots.length;
    fs.writeFileSync(path.join(dir, "voice.wav"), assembleWav(shots, segs, durationSec));

    // 4. Remotion render (main composition; 'Thumbnail' still for long).
    const entryPoint = path.resolve("remotion/index.jsx");
    if (!fs.existsSync(entryPoint)) throw new Error("Pixel engine not found: worker/remotion/index.jsx is missing. The scene agent owns worker/remotion/** (main story, 'Thumbnail' and 'ReelCover' compositions); add those files, then re-run.");
    const { bundle } = await import("@remotion/bundler");
    const { renderMedia, renderStill, selectComposition } = await import("@remotion/renderer");
    const out = path.join(dir, "out.mp4");
    const browserExecutable = process.env.BROWSER_EXECUTABLE || undefined;
    // GitHub passes an unset repo variable as "" (not undefined); drop it so the
    // default mode is not tried twice before falling back to swangle.
    const glModes = [...new Set([process.env.RENDER_GL, null, "swangle"].filter((v) => v !== undefined && v !== ""))];
    const withGlRetry = async (fn) => {
      let lastErr;
      for (const gl of glModes) {
        try { return await fn(gl ? { gl } : {}); }
        catch (e) { lastErr = e; if (!/webgl|gl context|gpu|angle|canvas/i.test(e.message)) break; console.warn(`Render with gl=${gl} failed, trying next mode: ${String(e.message).slice(0, 160)}`); }
      }
      throw lastErr;
    };
    let serveUrl = null;
    const getBundle = async () => (serveUrl ??= await bundle({ entryPoint, publicDir: dir }));

    if (!(renderedThisRun.has(id) && fs.existsSync(out))) {
      await stage("render");
      const inputProps = {
        shots, format, seed, durationSec, hasVoice, audio: "voice.wav",
        title: spec.title || idea.title, caption: spec.caption, hashtags: spec.hashtags,
        thumbnail: spec.thumbnail || null, channel: process.env.CHANNEL_NAME || "Pixel Money",
        // NO burned-in subtitles, ever. The only opening on-screen words
        // are the big hook title (first ~3s, spoken hook line in shot 1).
        captions: false,
        hookText: spec.hookText || hookFrameText({ thumbnailText: spec.thumbnail?.text, hook: idea.hook, title: spec.title || idea.title }),
        hookLines: spec.hookLines || null,
        hookAccent: spec.thumbnail?.accent?.startsWith?.("#") ? spec.thumbnail.accent : "#e02b2b",
      };
      await withGlRetry(async (chromiumOptions) => {
        const composition = await selectComposition({ serveUrl: await getBundle(), id: "ChibiStory", inputProps, browserExecutable, chromiumOptions });
        await renderMedia({ composition, serveUrl, codec: "h264", crf: 20, outputLocation: out, inputProps, browserExecutable, chromiumOptions, concurrency: Math.max(1, Math.min(Number(process.env.RENDER_CONCURRENCY || 2), os.cpus().length)) });
      });
      renderedThisRun.add(id);
    } else console.log("Reusing the video already rendered in this run.");

    // Thumbnail (long by default; THUMBNAIL=on also for shorts, =off never).
    // Best effort: a thumbnail failure never fails the video.
    let thumbnail = prod.thumbnail || null;
    const wantThumb = process.env.THUMBNAIL === "off" ? false : process.env.THUMBNAIL === "on" ? true : format === "long";
    if (wantThumb && !thumbnail?.url) {
      try {
        await stage("thumbnail");
        const thumbSpec = spec.thumbnail || { text: idea.thumbnail || spec.title || "", emotion: "shocked", accent: "#e63b2e" };
        const tProps = { thumbnail: thumbSpec, spec: thumbSpec, title: spec.title || idea.title, format, seed, channel: process.env.CHANNEL_NAME || "" };
        await withGlRetry(async (chromiumOptions) => {
          const composition = await selectComposition({ serveUrl: await getBundle(), id: "Thumbnail", inputProps: tProps, browserExecutable, chromiumOptions });
          await renderStill({ composition, serveUrl, output: path.join(dir, "thumbnail.png"), frame: 15, inputProps: tProps, browserExecutable, chromiumOptions });
        });
        await toJpeg(path.join(dir, "thumbnail.png"), path.join(dir, "thumbnail.jpg"));
        const up = await cloudinaryUpload(path.join(dir, "thumbnail.jpg"), id, "image");
        thumbnail = { ...up, spec: thumbSpec, bytes: fs.statSync(path.join(dir, "thumbnail.jpg")).size };
        prod.thumbnail = thumbnail;
        await ps.save({ thumbnail });
        console.log(`Thumbnail: "${thumbSpec.text}" -> ${up.url}`);
      } catch (e) { console.warn(`Thumbnail failed (video continues): ${String(e.message).slice(0, 200)}`); thumbnail = null; }
    }


    // Reel/Shorts cover (vertical 720x1280) for short format: attached on
    // Facebook via the thumbnails edge, set on YouTube Shorts via
    // thumbnails.set, kept as poster otherwise. REEL_COVER=off disables.
    // Best effort like the thumbnail: failure never fails the video.
    let cover = prod.cover || null;
    if (format === "short" && process.env.REEL_COVER !== "off" && !cover?.url) {
      try {
        await stage("cover");
        const coverSpec = spec.thumbnail || { text: idea.thumbnail || spec.title || "", emotion: "shocked", accent: "#e63b2e" };
        const role = spec.shots?.[0]?.characters?.[0]?.role || "detective";
        const cProps = { thumbnail: coverSpec, spec: coverSpec, title: spec.title || idea.title, format, seed, role, channel: process.env.CHANNEL_NAME || "" };
        await withGlRetry(async (chromiumOptions) => {
          const composition = await selectComposition({ serveUrl: await getBundle(), id: "ReelCover", inputProps: cProps, browserExecutable, chromiumOptions });
          await renderStill({ composition, serveUrl, output: path.join(dir, "cover.png"), frame: 15, inputProps: cProps, browserExecutable, chromiumOptions });
        });
        await toJpeg(path.join(dir, "cover.png"), path.join(dir, "cover.jpg"));
        const up = await cloudinaryUpload(path.join(dir, "cover.jpg"), id, "cover");
        cover = { ...up, spec: coverSpec, bytes: fs.statSync(path.join(dir, "cover.jpg")).size, width: 720, height: 1280 };
        prod.cover = cover;
        await ps.save({ cover });
        console.log(`Reel cover: "${coverSpec.text}" -> ${up.url}`);
      } catch (e) { console.warn(`Reel cover failed (video continues): ${String(e.message).slice(0, 200)}`); cover = null; }
    }

    // Production pack: subtitle FILE (SRT/VTT from shot timings, optional
    // manual upload only — never burned in), platform descriptions,
    // pinned-comment text, content warning.
    const subtitles = { srt: buildSrt(shots), vtt: buildVtt(shots) };
    fs.writeFileSync(path.join(dir, "subtitles.srt"), subtitles.srt);
    const descriptions = buildDescriptions({ title: spec.title || idea.title, caption: spec.caption, hashtags: spec.hashtags, niche: spec.niche || idea.niche, format, hook: idea.hook, contentWarning: spec.contentWarning || idea.contentWarning || null });
    const pinnedComment = pinnedCommentText({ title: spec.title || idea.title, niche: spec.niche || idea.niche });
    const warning = spec.contentWarning || idea.contentWarning || contentWarning(spec.niche || idea.niche);

    // 5. Cloudinary, then report ready. Netlify posts at the scheduled time
    // (post-due every 15 min, or Post now in the Queue).
    await stage("upload");
    let cloudinary = null;
    if (process.env.ALLOW_LOCAL === "1" && !process.env.CLOUDINARY_CLOUD_NAME) {
      console.log(`ALLOW_LOCAL=1 and no Cloudinary configured: keeping ${out} locally, not reporting ready.`);
    } else {
      cloudinary = await cloudinaryUpload(out, id, "video");
    }
    const actSummary = format === "long" ? ACTS.map((a) => `${a} ${spec.shots.filter((s) => s.act === a).length}`).join("/") : null;
    const reported = await report(id, {
      status: "ready", title: spec.title || idea.title, lengthMode: format, format,
      durationSec: Math.round(durationSec * 10) / 10, thumbnail, cover,
      subtitles, descriptions, pinnedComment, contentWarning: warning,
      hookText: spec.hookText || null, hookLines: spec.hookLines || null,
      coverTimestampMs: COVER_TIMESTAMP_MS,
      script: spec.shots.map((s) => s.narration).join(" "),
      points: format === "long" ? ACTS.map((a) => a[0].toUpperCase() + a.slice(1)) : [],
      caption: spec.caption, hashtags: spec.hashtags, aiProvider: spec.provider,
      // Resolved niche + nonfiction fact-check note, surfaced in the Queue
      // for review before/after posting (persisted by queue-status).
      niche: spec.niche || idea.niche || null,
      factCheckNote: spec.factCheckNote || idea.factCheckNote || "",
      storyboard: spec.shots.map((s, i) => `${i + 1}. ${s.act ? `[${s.act}] ` : ""}${s.environment || ""}/${s.camera || ""}: ${s.narration}`.slice(0, 290)),
      ttsNote, silentShots,
      imageInfo: `Pixel-art money explainer ${format} (${durationSec.toFixed(0)}s, ${shots.length} shots${actSummary ? `, acts ${actSummary}` : ""}, seed ${seed}, no burned-in subtitles, hook "${spec.hookText || ""}").${ttsNote ? " " + ttsNote : " Narrator voice complete."}${thumbnail ? ` Thumbnail: "${thumbnail.spec.text}" ${thumbnail.url}` : ""}${cover ? ` Reel cover: "${cover.spec.text}" ${cover.url}` : ""}`,
      cloudinary,
    });
    console.log(`Ready: ${spec.title || idea.title} [${format}] (${durationSec.toFixed(1)}s, ${shots.length} shots) -> ${cloudinary?.url || out}. Netlify posts it at the scheduled time (selected platforms).`);
    // Local-copy cleanup: once the Cloudinary upload is confirmed AND Netlify
    // accepted the ready report, the rendered MP4 on this box is redundant
    // (Netlify deletes the Cloudinary copy after every selected platform confirms;
    // see netlify/lib/autodelete.mjs). Script/voice/prod.json stay so a
    // re-render can still resume. AUTO_DELETE_AFTER_POST=off keeps the MP4;
    // the local thumbnail files go only with AUTO_DELETE_THUMBNAIL=on.
    // No Cloudinary upload (ALLOW_LOCAL) or an unaccepted report keeps
    // everything: the local file may be the only copy Netlify knows about.
    if (cloudinary && reported && autoDeleteEnabled({ idea })) {
      const localFiles = [out, ...(autoDeleteThumbnailEnabled({ idea }) ? [path.join(dir, "thumbnail.png"), path.join(dir, "thumbnail.jpg"), path.join(dir, "cover.png"), path.join(dir, "cover.jpg")] : [])];
      for (const f of localFiles) { try { fs.rmSync(f, { force: true }); } catch (e) { console.warn(`Local cleanup could not delete ${f}: ${e.message}`); } }
      console.log(`Local copy deleted after confirmed Cloudinary upload + ready report: ${localFiles.map((f) => path.basename(f)).join(", ")} (script/voice kept for resume).`);
    } else if (cloudinary && !reported) {
      console.warn(`Keeping local copy ${out}: Netlify did not confirm the ready report, so this box may hold the only known copy.`);
    }
  };

  let failed = 0;
  for (const item of P.items) {
    const st = { stage: null, saved: [] };
    await report(item.id, { status: "rendering" });
    for (let attempt = 1; ; attempt++) {
      try { await renderOne(item, st); break; }
      catch (e) {
        if (attempt < 3 && isTransient(e.message)) { console.warn(`Attempt ${attempt} hit a temporary problem (${e.message}). Waiting, then continuing from saved progress.`); await sleep(attempt * 90000); continue; }
        failed++; console.error(e.message);
        await report(item.id, { status: "failed", error: String(e.message).slice(0, 300), stage: st.stage, saved: st.saved });
        break;
      }
    }
  }
  if (failed) process.exit(1);
}

if (process.env.PAYLOAD) main().catch((e) => { console.error(e.message); process.exit(1); });
