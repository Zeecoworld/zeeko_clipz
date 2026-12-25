// audio.mjs — dependency-free procedural music + SFX synthesis (pure PCM).
// Deterministic from seed: the same story always gets the same score.
// Output is mono Float32 samples + a WAV encoder, so the pipeline can write
// score.wav / sfx files and let ffmpeg/Remotion mix them under narration.
// Levels are deliberately low (peak ~0.5) so narration stays on top.

import { mulberry32 } from "./spec.mjs";

export const SAMPLE_RATE = 44100;

const MOOD_SCORES = {
  // root = MIDI note of tonic, mode = scale degrees, bpm, progression = chord roots (semitone offsets)
  tense:   { root: 45, mode: [0, 2, 3, 5, 7, 8, 10], bpm: 84,  progression: [0, -4, 3, -2], minor: true },
  dark:    { root: 43, mode: [0, 2, 3, 5, 7, 8, 11], bpm: 72,  progression: [0, 0, -4, -2], minor: true },
  epic:    { root: 47, mode: [0, 2, 3, 5, 7, 8, 10], bpm: 96,  progression: [0, 3, 5, 7],   minor: true },
  curious: { root: 50, mode: [0, 2, 4, 5, 7, 9, 11], bpm: 92,  progression: [0, 5, -3, 7],  minor: false },
  calm:    { root: 48, mode: [0, 2, 4, 5, 7, 9, 11], bpm: 68,  progression: [0, -3, 5, 7],  minor: false },
  hopeful: { root: 50, mode: [0, 2, 4, 5, 7, 9, 11], bpm: 100, progression: [0, 7, 5, 7],   minor: false },
};

const midiHz = (m) => 440 * Math.pow(2, (m - 69) / 12);
const clampSample = (v) => Math.max(-1, Math.min(1, v));

function addTone(buf, sr, { start, dur, freq, gain, type = "sine", attack = 0.01, decay = null }) {
  const from = Math.max(0, Math.floor(start * sr));
  const to = Math.min(buf.length, Math.floor((start + dur) * sr));
  const dec = decay ?? dur;
  for (let i = from; i < to; i++) {
    const t = (i - from) / sr;
    const env = Math.min(1, t / attack) * Math.exp(-t / (dec * 0.45));
    let v;
    if (type === "triangle") v = (2 / Math.PI) * Math.asin(Math.sin(2 * Math.PI * freq * t));
    else if (type === "pluck") v = Math.sin(2 * Math.PI * freq * t) + 0.35 * Math.sin(4 * Math.PI * freq * t) + 0.12 * Math.sin(6 * Math.PI * freq * t);
    else v = Math.sin(2 * Math.PI * freq * t);
    buf[i] += gain * env * v;
  }
}

function addPad(buf, sr, { start, dur, freqs, gain }) {
  const from = Math.max(0, Math.floor(start * sr));
  const to = Math.min(buf.length, Math.floor((start + dur) * sr));
  for (let i = from; i < to; i++) {
    const t = (i - from) / sr;
    const env = Math.min(1, t / 0.6, Math.max(0, (dur - t) / 0.6));
    let v = 0;
    for (const f of freqs) {
      v += Math.sin(2 * Math.PI * f * t) + 0.4 * Math.sin(2 * Math.PI * f * 1.003 * t);
    }
    buf[i] += (gain * env * v) / (freqs.length * 1.4);
  }
}

function addNoise(buf, sr, rng, { start, dur, gain, lowpass = 0.2, swell = false }) {
  const from = Math.max(0, Math.floor(start * sr));
  const to = Math.min(buf.length, Math.floor((start + dur) * sr));
  let lp = 0;
  for (let i = from; i < to; i++) {
    const t = (i - from) / sr;
    const env = swell
      ? Math.sin((Math.PI * t) / dur) ** 2
      : Math.min(1, t / 0.02) * Math.exp(-t / (dur * 0.4));
    lp += lowpass * (rng() * 2 - 1 - lp);
    buf[i] += gain * env * lp * 2.2;
  }
}

/**
 * Synthesise a background score. Returns { samples: Float32Array, sampleRate }.
 * Structure: chord pads per bar, soft bass pulse on beats, sparse seeded
 * pluck melody, a low boom at the start and a resolving sting at the end.
 */
export function synthMusic({ durationSec, mood = "tense", seed = 1, sampleRate = SAMPLE_RATE } = {}) {
  const dur = Math.max(1, Math.min(900, Number(durationSec) || 30));
  const score = MOOD_SCORES[mood] || MOOD_SCORES.tense;
  const rng = mulberry32(seed >>> 0);
  const buf = new Float32Array(Math.ceil(dur * sampleRate));
  const beat = 60 / score.bpm;
  const bar = beat * 4;
  const bars = Math.ceil(dur / bar);

  for (let b = 0; b < bars; b++) {
    const barStart = b * bar;
    if (barStart >= dur) break;
    const chordRoot = score.root + score.progression[b % score.progression.length];
    const third = score.minor ? 3 : 4;
    const chord = [chordRoot + 12, chordRoot + 12 + third, chordRoot + 19];
    addPad(buf, sampleRate, {
      start: barStart, dur: Math.min(bar + 0.4, dur - barStart),
      freqs: chord.map(midiHz), gain: 0.16,
    });
    // Bass pulse: beats 1 and 3 (plus the "and" of 4 in tense/epic moods).
    for (const beatIdx of [0, 2]) {
      addTone(buf, sampleRate, {
        start: barStart + beatIdx * beat, dur: beat * 0.9,
        freq: midiHz(chordRoot), gain: 0.22, type: "triangle", attack: 0.005,
      });
    }
    if (mood === "tense" || mood === "epic") {
      addTone(buf, sampleRate, {
        start: barStart + 3.5 * beat, dur: beat * 0.5,
        freq: midiHz(chordRoot + 7), gain: 0.12, type: "triangle", attack: 0.005,
      });
    }
    // Sparse pluck melody from the mode, seeded so re-renders match.
    const notes = mood === "calm" ? 2 : 3;
    for (let n = 0; n < notes; n++) {
      if (rng() < 0.25) continue;
      const degree = score.mode[Math.floor(rng() * score.mode.length)];
      const octave = rng() < 0.3 ? 24 : 12;
      addTone(buf, sampleRate, {
        start: barStart + Math.floor(rng() * 8) * (beat / 2),
        dur: beat * 1.6, freq: midiHz(score.root + degree + octave),
        gain: 0.07, type: "pluck", attack: 0.004,
      });
    }
  }

  // Opening boom + closing sting, kept inside the buffer.
  addTone(buf, sampleRate, { start: 0.02, dur: 1.4, freq: midiHz(score.root - 12), gain: 0.3, decay: 1.1 });
  addNoise(buf, sampleRate, rng, { start: 0.02, dur: 0.8, gain: 0.1, lowpass: 0.06 });
  const stingAt = Math.max(0, dur - 1.6);
  for (const off of [0, score.minor ? 3 : 4, 7, 12]) {
    addTone(buf, sampleRate, {
      start: stingAt, dur: 1.5, freq: midiHz(score.root + 12 + off),
      gain: 0.09, type: "pluck", attack: 0.01,
    });
  }

  // Gentle fade in/out + soft clip.
  const fadeIn = Math.floor(0.25 * sampleRate);
  const fadeOut = Math.floor(0.8 * sampleRate);
  for (let i = 0; i < buf.length; i++) {
    let g = 1;
    if (i < fadeIn) g = i / fadeIn;
    if (i > buf.length - fadeOut) g = Math.min(g, (buf.length - i) / fadeOut);
    buf[i] = clampSample(Math.tanh(buf[i] * g * 1.15) * 0.62);
  }
  return { samples: buf, sampleRate };
}

/** One-shot sound effects: boom | whoosh | click | alarm | sting | pop. */
export function synthSfx(kind, { seed = 1, sampleRate = SAMPLE_RATE } = {}) {
  const rng = mulberry32((seed >>> 0) ^ 0x9e3779b9);
  const durations = { boom: 1.6, whoosh: 0.9, click: 0.12, alarm: 1.2, sting: 1.4, pop: 0.25 };
  const dur = durations[kind] ?? 0.5;
  const buf = new Float32Array(Math.ceil(dur * sampleRate));
  if (kind === "boom") {
    addTone(buf, sampleRate, { start: 0, dur, freq: 48, gain: 0.55, decay: 1.2, attack: 0.004 });
    addTone(buf, sampleRate, { start: 0, dur: 0.7, freq: 96, gain: 0.2, decay: 0.5, attack: 0.004 });
    addNoise(buf, sampleRate, rng, { start: 0, dur: 1.0, gain: 0.22, lowpass: 0.05 });
  } else if (kind === "whoosh") {
    addNoise(buf, sampleRate, rng, { start: 0, dur, gain: 0.3, lowpass: 0.35, swell: true });
  } else if (kind === "click") {
    addTone(buf, sampleRate, { start: 0, dur, freq: 1900, gain: 0.25, decay: 0.05, attack: 0.001 });
  } else if (kind === "alarm") {
    for (let i = 0; i < 3; i++) {
      addTone(buf, sampleRate, { start: i * 0.4, dur: 0.28, freq: 880, gain: 0.16, type: "triangle", decay: 0.4 });
      addTone(buf, sampleRate, { start: i * 0.4 + 0.14, dur: 0.14, freq: 660, gain: 0.12, type: "triangle", decay: 0.3 });
    }
  } else if (kind === "sting") {
    for (const off of [0, 3, 7, 12]) {
      addTone(buf, sampleRate, { start: 0, dur, freq: midiHz(57 + off), gain: 0.13, type: "pluck" });
    }
  } else if (kind === "pop") {
    addTone(buf, sampleRate, { start: 0, dur, freq: 520, gain: 0.3, decay: 0.12, attack: 0.002 });
  }
  for (let i = 0; i < buf.length; i++) buf[i] = clampSample(buf[i]);
  return { samples: buf, sampleRate };
}

/** Encode mono Float32 samples as a 16-bit PCM WAV (Uint8Array). */
export function encodeWav(samples, sampleRate = SAMPLE_RATE) {
  const dataBytes = samples.length * 2;
  const out = new Uint8Array(44 + dataBytes);
  const view = new DataView(out.buffer);
  const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
  writeStr(0, "RIFF"); view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, "WAVE"); writeStr(12, "fmt ");
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  writeStr(36, "data"); view.setUint32(40, dataBytes, true);
  for (let i = 0; i < samples.length; i++) {
    view.setInt16(44 + i * 2, Math.round(clampSample(samples[i]) * 32767), true);
  }
  return out;
}
