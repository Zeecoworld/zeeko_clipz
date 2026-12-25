// Detailed pixel rooms (one shared shell, per-place furniture) and the lying-in-leaves close-up.
import React from "react";

const kit = () => { const e = []; const r = (x, y, w, h, fill, opacity) => e.push(<rect key={e.length} x={Math.round(x)} y={Math.round(y)} width={Math.ceil(w)} height={Math.ceil(h)} fill={fill} opacity={opacity} />);
  const o = (cx, cy, rx, ry, c, a) => { for (let j = -ry; j <= ry; j++) { const w = Math.round(rx * Math.sqrt(1 - (j / (ry + 0.5)) ** 2)); r(cx - w, cy + j, w * 2, 1, c, a); } }; return { e, r, o }; };
const LOOK = { kitchen: ["#8fb8a8", "#a0663f"], bank: ["#c9b99a", "#6b6a78"], office: ["#8d9ac4", "#6a4a52"], store: ["#d9a58a", "#8a8290"], school: ["#b8c48f", "#9a6e48"], cafe: ["#a8705c", "#5a3a34"], house: ["#c99a86", "#8a5a44"] };
export const ROOM_KINDS = Object.keys(LOOK);

export function Room({ kind, W, H, floor, t, time }) {
  const { e, r, o } = kit(), [wall, ground] = LOOK[kind], night = time === "night", f = Math.floor(t * 4);
  r(-8, -8, W + 16, floor + 8, wall);
  for (let x = -8; x < W + 8; x += 8) r(x, -8, 1, floor - 16, "#000", 0.07);
  r(-8, floor - 18, W + 16, 18, "#3a2440", 0.25); r(-8, floor - 19, W + 16, 1, "#fff", 0.35);
  r(-8, floor, W + 16, H - floor + 8, ground);
  for (let y = floor, i = 0; y < H + 8; y += 4, i++) { r(-8, y, W + 16, 1, "#000", 0.18); for (let x = (i % 2) * 11 - 8; x < W + 8; x += 22) r(x, y, 1, 4, "#000", 0.18); }
  // window with sky, frame, curtains
  const wx = 8, wy = floor - 70;
  r(wx - 2, wy - 2, 34, 36, "#4a2c3a"); r(wx, wy, 30, 32, night ? "#141a48" : time === "sunset" ? "#f09a70" : "#8fd0f0");
  o(wx + 22, wy + 8, 4, 4, night ? "#dfe8ff" : "#fff0a8"); o(wx + 8 + (f % 12) / 2, wy + 20, 7, 2, "#fff", night ? 0.2 : 0.8);
  r(wx + 14, wy, 2, 32, "#4a2c3a"); r(wx, wy + 15, 30, 2, "#4a2c3a");
  [wx - 4, wx + 29].forEach((x) => { r(x, wy - 4, 5, 40, "#b84a5a"); r(x + 1, wy - 4, 1, 40, "#e0707a"); });
  // hanging lamp glow
  const lx = W * 0.6; r(lx, -8, 1, floor - 74, "#2a1d38"); r(lx - 4, floor - 82, 9, 4, "#e8b92e"); [20, 13, 7].forEach((k) => o(lx, floor - 74, k, k, "#ffe0a0", 0.08));
  const shelf = (x, y, w) => { r(x, y, w, 2, "#5a3a34"); for (let i = 1; i < w - 3; i += 4) { const h = 4 + ((i * 7) % 5); r(x + i, y - h, 3, h, ["#e06a5a", "#4f8fc0", "#e8c050", "#6aa870"][(i >> 2) % 4]); r(x + i, y - h, 1, h, "#fff", 0.3); } };
  const counter = (x, w, c) => { r(x, floor - 22, w, 22, c); r(x - 1, floor - 24, w + 2, 3, "#e8dccb"); for (let i = x + 3; i < x + w - 8; i += 13) { r(i, floor - 18, 10, 14, "#000", 0.18); r(i + 7, floor - 12, 2, 1, "#ffe0a0"); } };
  if (kind === "kitchen") { counter(-4, W * 0.55, "#c87850"); shelf(W * 0.55, floor - 46, 30); r(W - 20, floor - 50, 18, 50, "#dfe8ee"); r(W - 20, floor - 32, 18, 1, "#8a9aa8"); r(W - 17, floor - 44, 2, 8, "#8a9aa8"); r(8, floor - 30, 10, 6, "#5a6a80"); for (let i = 0; i < 3; i++) r(11 + i * 2, floor - 34 - ((f + i * 2) % 6), 1, 2, "#fff", 0.6); }
  if (kind === "bank") { [4, W - 12].forEach((x) => { r(x, floor - 60, 8, 60, "#e8dccb"); r(x + 6, floor - 60, 2, 60, "#a89880"); }); counter(16, W - 32, "#6a4a3a"); for (let x = 22; x < W - 22; x += 5) r(x, floor - 44, 1, 20, "#e8b92e"); r(W * 0.5, floor - 54, 22, 8, "#2a2340"); r(W * 0.5 + 3, floor - 51, 16, 2, "#6fe0a0"); }
  if (kind === "office") { shelf(W * 0.55, floor - 50, 34); counter(W - 40, 36, "#7a5040"); r(W - 32, floor - 40, 18, 13, "#2a2340"); r(W - 30, floor - 38, 14, 9, "#6fd0f0"); for (let i = 0; i < 4; i++) r(W - 28 + i * 3, floor - 30 - ((i * 3 + f) % 6), 2, 2, "#fff"); }
  if (kind === "store" || kind === "house") { [0, 1, 2].forEach((i) => shelf(W - 42, floor - 14 - i * 16, 40)); if (kind === "store") counter(2, 34, "#4f7a8a"); else { r(2, floor - 16, 36, 16, "#4f6a9a"); r(2, floor - 26, 36, 11, "#6484b8"); r(5, floor - 17, 14, 4, "#e8b0b8"); } }
  if (kind === "school") { r(W * 0.45, floor - 60, 44, 28, "#7a5040"); r(W * 0.45 + 2, floor - 58, 40, 24, "#2f5a48"); [[4, 6, 18], [4, 11, 28], [4, 16, 12]].forEach(([x, y, w]) => r(W * 0.45 + x, floor - 58 + y, w, 1, "#dfeee4")); counter(W - 26, 22, "#a0663f"); }
  if (kind === "cafe") { shelf(W * 0.52, floor - 48, 38); counter(W - 44, 42, "#7a4a34"); r(W - 30, floor - 36, 16, 12, "#b8c0c8"); r(W - 27, floor - 33, 4, 3, "#e06a5a"); r(6, floor - 16, 20, 3, "#5a3a34"); r(15, floor - 13, 2, 13, "#5a3a34"); r(12, floor - 20, 6, 4, "#f4f1ea"); }
  // potted plant
  const px = W * 0.42; r(px, floor - 8, 8, 8, "#c06a48"); [[0, -13], [6, -16], [3, -21]].forEach(([x, y]) => o(px + 1 + x, floor + y, 4, 5, "#3f8a55"));
  return <>{e}</>;
}

export function LeafCloseup({ W, H, t }) {
  const { e, r, o } = kit(), cx = Math.round(W / 2), cy = Math.round(H * 0.45), breathe = Math.floor(t * 1.5) % 2, blink = Math.floor(t * 8) % 30 < 2;
  const skin = "#d9a0b4", shade = "#a8709c", hair = "#3d6a94", line = "#33285a";
  r(-8, -8, W + 16, H + 16, "#4a7f86");
  // pointed leaves with a midrib and slanted veins, in two layers
  const leaf = (x, y, len, ang, c) => { const dx = Math.cos(ang), dy = Math.sin(ang), sway = Math.sin(t + x) * 1.5;
    for (let i = 0; i <= len; i++) { const w = Math.round(Math.sin(Math.PI * Math.pow(i / len, 0.8)) * len * 0.24), px = x + dx * i + (sway * i) / len, py = y + dy * i;
      for (let k = -w; k <= w; k++) r(px - dy * k, py + dx * k, 2, 2, k < 0 ? c : "#2c5668");
      r(px, py, 1, 1, "#8fc0b0"); if (i % 7 === 3) for (let k = 1; k < w; k++) { r(px - dy * k + dx * k, py + dx * k + dy * k, 1, 1, "#6aa49c"); r(px + dy * k + dx * k, py - dx * k + dy * k, 1, 1, "#4f8a86"); } } };
  [[-4, 0.2, 40, 0.5], [1.04, 0.05, 38, 2.3], [-4, 0.55, 34, -0.2], [1.05, 0.5, 36, 3.5], [0, 0.95, 46, -0.7], [1, 0.9, 50, 3.9], [0.5, 1.02, 34, -1.3], [0.3, 0, 26, 0.9]].forEach(([x, y, len, ang], i) => leaf(x < 0 ? x : W * x, H * y, len, ang, i % 2 ? "#356e6c" : "#3f7d70"));
  // tapered limb from shoulder to elbow to hand: arms fold up behind the head
  const limb = (x1, y1, x2, y2, w1, w2, c) => { for (let i = 0; i <= 30; i++) { const k = i / 30, w = Math.round((w1 + (w2 - w1) * k) / 2); o(Math.round(x1 + (x2 - x1) * k), Math.round(y1 + (y2 - y1) * k), w, w, c); } };
  o(cx, cy + 50 + breathe, 23, 27, "#3a2f66");
  [-1, 1].forEach((d) => { const c = d < 0 ? skin : shade; limb(cx + d * 18, cy + 32, cx + d * 37, cy + 4, 11, 9, c); limb(cx + d * 37, cy + 4, cx + d * 17, cy - 9, 9, 6, c); limb(cx + d * 17, cy + 34, cx + d * 26, cy + 22, 14, 12, "#4a3d80"); });
  r(cx - 5, cy + 18, 10, 12, shade);
  o(cx, cy - 3, 25, 25, hair); o(cx, cy + 3, 20, 20, skin);
  o(cx - 21, cy + 6, 4, 5, skin); o(cx + 21, cy + 6, 4, 5, shade);
  o(cx - 3, cy - 17, 22, 9, hair); [[-19, 16], [-13, 11], [-6, 8], [2, 12], [9, 7], [16, 15]].forEach(([x, h]) => { r(cx + x, cy - 14, 6, h, hair); r(cx + x + 1, cy - 14 + h, 3, 2, hair); }); r(cx - 14, cy - 22, 16, 2, "#6a9ac0");
  [-10, 10].forEach((x) => { r(cx + x - 6, cy - 2, 11, 2, line); if (blink) return r(cx + x - 5, cy + 5, 10, 1, line); o(cx + x, cy + 5, 6, 5, "#f4e4f0"); o(cx + x + 1, cy + 5, 4, 4, "#b86a9c"); o(cx + x + 1, cy + 6, 2, 2, line); r(cx + x + 2, cy + 2, 2, 2, "#fff"); r(cx + x - 6, cy, 13, 1, line); });
  [-13, 13].forEach((x) => o(cx + x, cy + 13, 5, 2, "#d0708c", 0.6)); [[-8, 11], [-5, 13], [6, 12], [9, 11]].forEach(([x, y]) => r(cx + x, cy + y, 1, 1, shade));
  r(cx, cy + 10, 1, 2, shade); r(cx - 3, cy + 17, 7, 1, line); r(cx - 4, cy + 16, 1, 1, line); r(cx + 4, cy + 16, 1, 1, line);
  for (let i = 0; i < 12; i++) { const x = (i * 29 + t * 5 + Math.sin(t + i) * 4) % W, y = (i * 47 + t * (7 + (i % 4))) % H; o(x, y, 2, 1 + (i % 2), "#d9a0e0"); r(x, y, 1, 1, "#f4d0f4"); }
  return <>{e}</>;
}
