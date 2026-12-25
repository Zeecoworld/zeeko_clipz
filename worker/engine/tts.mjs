// Narrator voiceover: one Gemini TTS call per shot (single voice), so every
// shot gets an exact duration for the Remotion layout. PCM is raw 16-bit mono
// at 24 kHz, assembled into one WAV placed at each shot's start time.
//
// Fallback: if TTS still fails after retries, that shot gets SILENT audio of
// the estimated narration length and is labelled (silentShots + ttsNote in
// the ready report and Queue UI) instead of failing the whole video. Set
// TTS_STRICT=1 to fail the render instead of shipping any silent shot.
import { xfetch } from "../../netlify/lib/llm.mjs";
import { NARRATOR } from "../../netlify/lib/config.mjs";

export const SR = 24000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const estimateSpeechSec = (text) => Math.max(1.2, String(text || "").trim().split(/\s+/).filter(Boolean).length / 2.5);

export async function synthShot(text, opts = {}) {
  const model = process.env.GEMINI_TTS_MODEL || "gemini-3.1-flash-tts-preview";
  const r = await xfetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY || "" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: `Say ${opts.style || NARRATOR.style}: ${text}` }] }],
      generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: opts.voice || process.env.TTS_VOICE || NARRATOR.voice } } } },
    }),
  }, { timeout: 90000, label: "Gemini narrator voice (text-to-speech)" });
  const j = await r.json().catch(() => ({}));
  const b64 = j.candidates?.[0]?.content?.parts?.find((p) => p.inlineData)?.inlineData?.data;
  if (!b64) throw new Error("Gemini TTS returned no audio: " + (j.error?.message || JSON.stringify(j).slice(0, 200)));
  const pcm = Buffer.from(b64, "base64");
  return pcm.length % 2 ? pcm.subarray(0, -1) : pcm;
}

// Free local voice (no API key or quota). On with TTS_ENGINE=kokoro.
let kokoro;
export async function synthKokoro(text) {
  kokoro ??= import("kokoro-js").then((m) => m.KokoroTTS.from_pretrained("onnx-community/Kokoro-82M-v1.0-ONNX", { dtype: "q8", device: "cpu" }));
  const { audio, sampling_rate } = await (await kokoro).generate(text, { voice: process.env.KOKORO_VOICE || "am_michael" });
  if (sampling_rate !== SR) throw new Error(`Kokoro returned ${sampling_rate} Hz audio, expected ${SR}`);
  const pcm = Buffer.alloc(audio.length * 2);
  audio.forEach((v, i) => pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), i * 2));
  return pcm;
}

// Trim leading/trailing near-silence and normalise level, so shots butt
// together cleanly and one loud shot doesn't jump out.
export function trimAndLevel(pcm, { threshold = 400, target = 0.85 } = {}) {
  const n = Math.floor(pcm.length / 2);
  if (!n) return pcm;
  const at = (i) => Math.abs(pcm.readInt16LE(i * 2));
  let a = 0, b = n - 1;
  while (a < n && at(a) < threshold) a++;
  while (b > a && at(b) < threshold) b--;
  if (a >= b) return pcm;
  const pad = Math.floor(SR * 0.04);
  a = Math.max(0, a - pad); b = Math.min(n - 1, b + pad);
  let peak = 1;
  for (let i = a; i <= b; i++) peak = Math.max(peak, at(i));
  const gain = Math.min(3, (target * 32767) / peak), out = Buffer.alloc((b - a + 1) * 2);
  for (let i = a; i <= b; i++) out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(pcm.readInt16LE(i * 2) * gain))), (i - a) * 2);
  return out;
}

export const silentPcm = (sec) => Buffer.alloc(Math.ceil(sec * SR) * 2);

// Voice every shot. hooks.have(i) returns an already-saved recording (resume:
// skipped, not re-spoken); hooks.saved(i, buf, {silent}) persists a new one
// immediately; hooks.start(i, n) reports progress. deps.synth is injectable
// for tests. Returns { segs, durs, silentShots, ttsNote }.
export async function voiceShots(shots, hooks = {}, deps = {}) {
  const local = process.env.TTS_ENGINE === "kokoro";
  const synth = deps.synth || (local ? synthKokoro : synthShot);
  const delayMs = deps.delayMs ?? (local ? 0 : Number(process.env.TTS_DELAY_MS || 700));
  const retries = deps.retries ?? 4;
  const segs = [], silentShots = [];
  for (const [i, shot] of shots.entries()) {
    let seg = hooks.have ? await hooks.have(i) : null;
    if (seg) { segs.push(seg); continue; }
    if (hooks.start) await hooks.start(i, shots.length);
    let lastErr = "";
    for (let a = 0; a <= retries && !seg; a++) {
      try { seg = trimAndLevel(await synth(shot.narration)); }
      catch (e) { lastErr = e.message; if (a < retries) await sleep(deps.retryWaitMs ?? 5000 * 2 ** a); }
    }
    let silent = false;
    if (!seg) {
      if (process.env.TTS_STRICT === "1") throw new Error(`Voiceover failed on shot ${i + 1} of ${shots.length}: ${lastErr}`);
      silent = true; silentShots.push(i);
      seg = silentPcm(estimateSpeechSec(shot.narration));
      console.warn(`Shot ${i + 1} has NO voice (silent fallback, labelled): ${lastErr}`);
    }
    if (hooks.saved) await hooks.saved(i, seg, { silent });
    segs.push(seg);
    if (delayMs) await sleep(delayMs);
  }
  const durs = segs.map((s) => s.length / (SR * 2));
  const ttsNote = silentShots.length
    ? `Silent fallback: ${silentShots.length} of ${shots.length} shots have no narration audio (shots ${silentShots.map((i) => i + 1).join(", ")}). TTS failed after retries; timing is estimated. Re-render to retry the voice.`
    : null;
  return { segs, durs, silentShots, ttsNote };
}

export function wavFromPcm(pcm) {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + pcm.length, 4); h.write("WAVE", 8); h.write("fmt ", 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(SR, 24);
  h.writeUInt32LE(SR * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

// Place each shot's narration PCM at its layout start on one silent track.
export function assembleWav(layoutShots, segs, totalSec) {
  const out = Buffer.alloc(Math.ceil(totalSec * SR) * 2);
  layoutShots.forEach((s, i) => {
    const seg = segs[i]; if (!seg) return;
    const off = Math.round((s.voiceStart ?? s.start) * SR) * 2;
    if (off < out.length) seg.copy(out, off, 0, Math.min(seg.length, out.length - off));
  });
  return wavFromPcm(out);
}
