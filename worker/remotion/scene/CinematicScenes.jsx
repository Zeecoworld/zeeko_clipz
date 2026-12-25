// Detailed pixel-art outdoor scenes: rainy-night floating island and a bright beach.
// Units are art cells. Everything moves in whole cells for a real pixel-animation feel.
import React from "react";
import { rngFrom } from "./theme.js";

function painter() {
  const els = [];
  const r = (x, y, w, h, fill, opacity) => els.push(<rect key={els.length} x={Math.round(x)} y={Math.round(y)} width={Math.ceil(w)} height={Math.ceil(h)} fill={fill} opacity={opacity} />);
  const disc = (cx, cy, rad, fill, opacity) => { for (let j = -rad; j <= rad; j++) { const w = Math.round(Math.sqrt(rad * rad - j * j)); r(cx - w, cy + j, w * 2 + 1, 1, fill, opacity); } };
  const glow = (x, y, rad, col) => [1, 0.65, 0.35].forEach((k) => disc(x, y, Math.round(rad * k), col, 0.08));
  return { els, r, disc, glow };
}

// Banded sky with a dithered seam between bands.
function sky(p, W, H, cols) {
  const band = Math.ceil(H / cols.length);
  cols.forEach((c, i) => {
    p.r(-8, i * band - (i ? 0 : 8), W + 16, band + 8, c);
    if (i) for (let x = -8; x < W + 8; x += 2) { p.r(x, i * band - 1, 1, 1, c); p.r(x + 1, i * band - 3, 1, 1, c); }
  });
}
function cloud(p, x, y, w, col, lit) {
  p.r(x, y, w, 4, col); p.r(x + w * 0.15, y - 2, w * 0.4, 2, col); p.r(x + w * 0.25, y - 4, w * 0.22, 2, col);
  p.r(x + w * 0.6, y - 1, w * 0.25, 1, col); p.r(x + 2, y + 4, w - 6, 1, col); p.r(x + w * 0.25, y - 4, w * 0.22, 1, lit); p.r(x, y, w * 0.15, 1, lit);
}

export function SceneIsland({ W, H, t, seed, time }) {
  const p = painter(), { r, disc, glow } = p, rnd = rngFrom(seed + 77), f = Math.floor(t * 8);
  const wide = W > H, g = Math.round(H * (wide ? 0.874 : 0.86)), cx = Math.round(W / 2);
  sky(p, W, H, time === "sunset" ? ["#1c1945", "#38245c", "#6d3566", "#b85a6a", "#e8906a"] : ["#070a1f", "#0c1130", "#121842", "#1b1f52", "#2a2360"]);
  for (let i = 0; i < 45; i++) { const x = rnd() * W, y = rnd() * g * 0.65; if ((i + f) % 17) r(x, y, 1, 1, "#dfe8ff", 0.8); }
  const mx = W * 0.8, my = H * (wide ? 0.18 : 0.24);
  glow(mx, my, 17, "#cfe0ff"); disc(mx, my, 8, "#d7e2e4"); disc(mx - 2, my - 2, 2, "#aebfce"); disc(mx + 3, my + 3, 1, "#aebfce");
  [[0.02, 0.17, 30], [0.55, 0.27, 38], [0.2, 0.37, 34]].forEach(([x, y, w], i) => cloud(p, ((x * W + t * (0.8 + i * 0.4) + w) % (W + w * 2)) - w, H * y, w, "#1e2454", "#343c74"));
  // house
  const hw = 34, hx = wide ? Math.round(W * 0.14) : 2, top = g - 30;
  r(hx + 24, top - 17, 5, 14, "#5a2c36"); r(hx + 23, top - 18, 7, 2, "#2b2036");
  for (let i = 0; i < 4; i++) { const a = (f / 3 + i * 3) % 12; r(hx + 25 + Math.sin(a) * 2 + a / 3, top - 20 - a, 3, 2, "#9a98b8", 0.45 - a / 30); }
  for (let j = 0; j < 14; j++) { const w = 8 + j * 2.3; r(hx + hw / 2 - w / 2, top - 14 + j, w, 1, j % 3 ? "#1f3b55" : "#2d5270"); }
  r(hx, top, hw, 30, "#4a4263"); r(hx - 1, top + 14, hw + 2, 2, "#2a2340");
  for (let y = top + 18; y < g; y += 3) r(hx, y, hw, 1, "#382f50");
  [hx + 1, hx + 16, hx + 31].forEach((x) => r(x, top, 2, 14, "#2a2340"));
  [[4, 3], [23, 3], [21, 19]].forEach(([x, y], i) => { const lit = (f + i * 3) % 11 ? "#ffab3d" : "#ffc75a"; glow(hx + x + 3, top + y + 4, 9, "#ff9d3c"); r(hx + x - 1, top + y - 1, 9, 10, "#1b1530"); r(hx + x, top + y, 7, 8, lit); r(hx + x + 1, top + y + 4, 3, 4, "#ffe08a"); r(hx + x + 3, top + y, 1, 8, "#1b1530"); r(hx + x, top + y + 3, 7, 1, "#1b1530"); });
  r(hx + 6, g - 12, 8, 12, "#1b1530"); r(hx + 12, g - 11, 1, 11, "#ff9d3c"); r(hx + 11, g - 6, 1, 1, "#ffd86b");
  // bare tree with swinging lanterns
  const tx = wide ? Math.round(W * 0.84) : W - 13;
  r(tx, g - 34, 3, 34, "#2a1d38");
  [[-1, 30], [1, 26], [-1, 20]].forEach(([d, h], k) => { for (let i = 1; i < 12; i++) r(tx + 1 + d * i, g - h - Math.floor(i / 2), 2, 2, "#2a1d38"); r(tx + d * 12, g - h - 8, 1, 1, "#e07a2a"); const lx = tx + d * 8 + Math.round(Math.sin(t * 2 + k)), ly = g - h + 2; r(tx + d * 8 + 1, g - h - 3, 1, 5, "#120d22"); glow(lx + 1, ly + 1, 6, "#ffb0c8"); r(lx, ly, 3, 4, "#ffd1a8"); r(lx, ly, 3, 1, "#8fbf6a"); });
  // street lamp
  const sx = wide ? Math.round(W * 0.6) : Math.round(W * 0.56);
  r(sx, g - 28, 1, 28, "#1b1530"); glow(sx, g - 29, 13, "#ffd27a"); r(sx - 1, g - 31, 3, 4, "#ffe9a0"); r(sx - 2, g - 32, 5, 1, "#1b1530");
  // campfire
  const fx = wide ? hx + hw + 7 : Math.round(W * 0.7); glow(fx, g - 3, 13, "#ff7a2a");
  for (let i = -3; i <= 3; i++) { const h = 3 + ((f * 3 + i * 5 + 40) % 5) - Math.abs(i); if (h > 0) { r(fx + i, g - h, 1, h, "#ff7a2a"); r(fx + i, g - Math.ceil(h / 2), 1, Math.ceil(h / 2), "#ffd23d"); } }
  for (let i = 0; i < 5; i++) { const a = (f + i * 5) % 18; r(fx + Math.sin(a / 3 + i) * 3, g - 6 - a, 1, 1, "#ffb347", 1 - a / 18); }
  // floating island: grass, soil, rocks, crystal
  r(-1, g, W + 2, 2, "#2f6a48");
  for (let x = 0; x < W; x += 3) r(x, g - 1 - ((x * 7) % 3 === 0 ? 1 : 0), 1, 2, "#3f8a55");
  const depth = H - g + 2;
  for (let j = 2; j < depth; j++) { const w = (W + 2) * Math.sqrt(Math.max(0, 1 - Math.pow(j / depth, 2) * 0.75)); r(cx - w / 2, g + j, w, 1, j < depth * 0.4 ? "#3a2440" : "#2a1a33"); }
  for (let i = 0; i < 34; i++) { const x = W * 0.08 + rnd() * W * 0.84, y = g + 4 + rnd() * (depth - 8); r(x, y, 3, 2, "#4c466a"); r(x, y, 2, 1, "#6a6490"); }
  const kx = cx - 6, ky = H - 8; glow(kx + 2, ky, 9, "#4fe3ff"); [[0, 4], [2, 7], [4, 5]].forEach(([x, h]) => { r(kx + x, ky + 3 - h, 2, h, "#3fc4e8"); r(kx + x, ky + 3 - h, 1, 2, "#c8f7ff"); });
  // fireflies and rain
  for (let i = 0; i < 9; i++) { const x = rnd() * W + Math.sin(t + i) * 3, y = g - 6 - rnd() * 36 + Math.cos(t * 1.4 + i) * 2; glow(x, y, 3, "#5fffe0"); r(x, y, 1, 1, "#b8fff0"); }
  for (let i = 0; i < 70; i++) { const x = rnd() * (W + 20), y = (rnd() * H + t * 70) % H; r(x - y * 0.12, y, 1, 3, "#8fb4e8", 0.45); }
  return <>{p.els}</>;
}

export function SceneBeach({ W, H, t, seed, time }) {
  const p = painter(), { r, disc, glow } = p, rnd = rngFrom(seed + 88), f = Math.floor(t * 6);
  const sea = Math.round(H * 0.56), sand = Math.round(H * 0.72), dusk = time === "sunset";
  sky(p, W, H, dusk ? ["#4d3f8c", "#8a4a86", "#d8697a", "#ffa070", "#ffd08a"] : ["#3f9fe0", "#58b4ea", "#7accf0", "#a5e0f4", "#d0f0f4"]);
  const sx = W * 0.76, sy = H * 0.24; glow(sx, sy, 16, "#fff3b0"); disc(sx, sy, 5, "#fff0a8");
  [[0.0, 0.3, 36], [0.5, 0.4, 44], [0.25, 0.17, 26]].forEach(([x, y, w], i) => cloud(p, ((x * W + t * (1 + i * 0.3) + w) % (W + w * 2)) - w, H * y, w, dusk ? "#f7b6a0" : "#eef8fb", "#ffffff"));
  // far mountains and near sea stack
  for (let x = -8; x < W + 8; x++) { const h = 7 + Math.abs(Math.sin(x / 13)) * 9 + Math.abs(Math.sin(x / 5)) * 2; r(x, sea - h, 1, h, "#6f93ab"); }
  for (let j = 0; j < 46; j++) { const w = 6 + j * 0.35 + (j % 5); r(10 - w / 2 + j * 0.12, sea - 46 + j, w, 1, "#3d4a58"); r(10 - w / 2 + j * 0.12, sea - 46 + j, w * 0.3, 1, "#5d6b74"); if (j < 12) r(9, sea - 46 + j, 3, 1, "#4f7a55"); }
  ["#127f9a", "#169cb0", "#1fb8bf", "#4fd3c8"].forEach((c, i) => { const h = (sand - sea) / 4; r(-8, sea + i * h, W + 16, h + 1, c); });
  for (let i = 0; i < 46; i++) { const x = (rnd() * W + t * 4) % W, y = sea + 1 + rnd() * (sand - sea - 3); if ((i + f) % 5) r(x, y, 3 + (i % 4), 1, "#bdf3ea", 0.6); }
  for (let x = -8; x < W + 8; x++) { const e = sand + Math.round(Math.sin(x / 7 + t * 2) * 1.5); r(x, e - 1, 1, 2, "#f4fffb"); r(x, e + 1, 1, H - e + 8, "#f0d28c"); r(x, e + 1, 1, 2, "#c9a866"); }
  for (let i = 0; i < 130; i++) r(rnd() * W, sand + 5 + rnd() * (H - sand), 1 + (i % 2), 1, i % 3 ? "#d9b56c" : "#fbe6ae");
  return <>{p.els}</>;
}
