// theme.js — shared look constants + deterministic seeded helpers for the
// pixel-art scene renderer. Pure functions only (no hooks), so every scene
// component renders identically in Remotion and in offline proof harnesses.

export const OUTLINE = "#14142b"; // pixel-art outline
export const FONT = "'Courier New', 'DejaVu Sans Mono', 'Liberation Mono', monospace";
export const BRAND = "PIXEL MONEY";

/** FNV-1a string hash -> uint32. */
export function hashStr(s) {
  let h = 0x811c9dc5;
  const str = String(s ?? "");
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Deterministic PRNG (mulberry32) seeded from any value. */
export function rngFrom(seed) {
  let a = (typeof seed === "number" ? seed : hashStr(seed)) >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const pickSeeded = (rng, arr) => arr[Math.floor(rng() * arr.length) % arr.length];
export const rangeSeeded = (rng, lo, hi) => lo + rng() * (hi - lo);
export const clamp01 = (v) => Math.min(1, Math.max(0, v));
export const lerp = (a, b, p) => a + (b - a) * p;
export const easeOut = (p) => 1 - Math.pow(1 - clamp01(p), 3);
export const easeInOut = (p) => { const q = clamp01(p); return q * q * (3 - 2 * q); };

/** Star polygon points centred on (cx, cy). */
export function starPoints(cx, cy, rOuter, rInner = rOuter * 0.45, rot = -Math.PI / 2) {
  const pts = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? rOuter : rInner;
    const a = rot + (i * Math.PI) / 5;
    pts.push(`${(cx + Math.cos(a) * r).toFixed(1)},${(cy + Math.sin(a) * r).toFixed(1)}`);
  }
  return pts.join(" ");
}
