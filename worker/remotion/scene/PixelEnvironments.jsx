// PixelEnvironments.jsx — ten retro pixel-art money scenes on an 8px art
// grid (720x1280 vertical = 90x160 cells, 1280x720 = 160x90). Pure functions
// of (kind, time of day, seed, t); everything is flat <rect>s.
import React from "react";
import { rngFrom, FONT } from "./theme.js";
import { Room, ROOM_KINDS, LeafCloseup } from "./Rooms.jsx";
import { SceneIsland, SceneBeach } from "./CinematicScenes.jsx";

export const PX = 8;
export const OUTDOOR = new Set(["street", "house", "city", "park"]);
const SKY = { day: ["#5fb8f5", "#7cc8fa", "#a2d9fc", "#c6e8fd"], sunset: ["#4d3f8c", "#b04f7c", "#f2845a", "#ffc47a"], night: ["#0a0e2b", "#111a45", "#1a2760", "#26367a"] };
const INK = "#14142b";

const mk = () => { const els = []; const r = (x, y, w, h, c) => els.push(<rect key={els.length} x={x} y={y} width={w} height={h} fill={c} />); return [els, r]; };
const txt = (els, x, y, size, str, fill, anchor = "middle") => els.push(<text key={els.length} x={x} y={y} fontSize={size} fontFamily={FONT} fontWeight={700} fill={fill} textAnchor={anchor}>{str}</text>);
const pal = (c) => SKY[c.time] || SKY.day;

function sky(c, r, h) {
  const p = pal(c), band = Math.ceil(h / 4);
  p.forEach((col, i) => r(0, i * band, c.W, band + 1, col));
  if (c.time === "night") { const g = rngFrom(c.seed + 5); for (let i = 0; i < 36; i++) { const x = Math.floor(g() * c.W), y = Math.floor(g() * h * 0.7); if ((i + Math.floor(c.t * 2)) % 7) r(x, y, 1, 1, "#ffffff"); } r(c.W * 0.78, h * 0.12, 5, 5, "#f4f1d0"); r(c.W * 0.78 + 2, h * 0.12, 3, 3, "#d9d6ae"); }
  else { r(c.W * 0.78, h * 0.1, 6, 6, c.time === "sunset" ? "#ffb347" : "#ffe45c"); }
  const g = rngFrom(c.seed + 9);
  for (let i = 0; i < 3; i++) { const x = ((g() * c.W + c.t * (1.2 + i * 0.4)) % (c.W + 20)) - 10, y = h * (0.12 + i * 0.16), col = c.time === "night" ? "#3a4a8c" : "#ffffff"; r(x, y, 10, 2, col); r(x + 2, y - 1, 6, 1, col); r(x + 1, y + 2, 8, 1, col); }
}
const checker = (r, x0, y0, w, h, a, b, s = 4) => { for (let j = 0; y0 + j * s < y0 + h; j++) for (let i = 0; x0 + i * s < x0 + w; i++) r(x0 + i * s, y0 + j * s, Math.min(s, x0 + w - (x0 + i * s)), Math.min(s, y0 + h - (y0 + j * s)), (i + j) % 2 ? a : b); };
const windowPane = (r, x, y, w, h, c, frame = "#f4efe6") => { r(x - 1, y - 1, w + 2, h + 2, frame); const p = pal(c); p.forEach((col, i) => r(x, y + (h / 4) * i, w, h / 4 + 0.5, col)); r(x + w / 2 - 0.5, y, 1, h, frame); r(x, y + h / 2 - 0.5, w, 1, frame); };
const building = (r, c, x, base, w, h, col, g) => { r(x, base - h, w, h, col); r(x, base - h, w, 1, "rgba(255,255,255,0.18)"); for (let j = 3; j < h - 2; j += 4) for (let i = 2; i < w - 2; i += 3) { const on = c.time === "night" ? g() > 0.45 : g() > 0.85; r(x + i, base - h + j, 2, 2, on ? (c.time === "night" ? "#ffd86b" : "#ffe9a0") : (c.time === "night" ? "#1b2556" : "#8fc4e8")); } };
const tree = (r, x, y, s, col = "#2f9e4a") => { r(x + s - 1, y + s * 1.6, 2, s * 1.2, "#6a4224"); r(x + 1, y, s * 2 - 2, s, col); r(x, y + s * 0.6, s * 2, s, col); r(x + 2, y - 1, s * 2 - 4, 1, col); r(x + 2, y + s * 0.3, 3, 2, "#58c26a"); };
const lamp = (r, x, y, c) => { r(x, y, 1, 14, "#3c3f55"); r(x - 2, y - 1, 5, 2, "#3c3f55"); r(x - 1, y + 1, 3, 2, c.time === "night" ? "#ffe9a0" : "#aab4c4"); };
const car = (r, x, y, col) => { r(x, y + 3, 16, 5, col); r(x + 3, y, 9, 4, col); r(x + 4, y + 1, 3, 2, "#bfe6ff"); r(x + 8, y + 1, 3, 2, "#bfe6ff"); r(x + 2, y + 8, 4, 3, INK); r(x + 11, y + 8, 4, 3, INK); r(x + 15, y + 4, 1, 2, "#ffe45c"); };

function SceneKitchen(c) { const [e, r] = mk(); const f = c.floor;
  r(0, 0, c.W, f, "#f0dcae"); r(0, f * 0.62, c.W, f * 0.38, "#d8b87e");
  for (let i = 0; i < 6; i++) { const x = 4 + i * (c.W - 8) / 6; r(x, 6, (c.W - 8) / 6 - 1, 14, "#8a5a34"); r(x + 1, 7, (c.W - 8) / 6 - 3, 12, "#a06a3e"); r(x + (c.W - 8) / 12 - 1, 17, 2, 1, "#e8d8a8"); }
  windowPane(r, c.W * 0.5 - 9, 26, 18, 18, c); r(c.W * 0.5 - 12, 24, 4, 24, "#d9534f"); r(c.W * 0.5 + 8, 24, 4, 24, "#d9534f");
  const cx = c.W * 0.16, cy = 30; r(cx, cy, 9, 9, "#fff"); r(cx + 4, cy + 1, 1, 4, INK); r(cx + 4 + (Math.floor(c.t) % 2), cy + 4, 3, 1, INK);
  checker(r, 0, f, c.W, c.H - f, "#c9a273", "#b78a5c", 4);
  const tx = c.W * 0.14, tw = c.W * 0.72; r(tx, f - 9, tw, 3, "#a8683a"); r(tx + 2, f - 6, 3, 9, "#7a4a28"); r(tx + tw - 5, f - 6, 3, 9, "#7a4a28");
  r(tx + 4, f - 13, 8, 4, "#ffffff"); r(tx + 4, f - 13, 8, 1, "#e0463c"); r(tx + 14, f - 12, 7, 3, "#ffffff"); r(tx + 14, f - 12, 7, 1, "#3fbf6a"); r(tx + tw - 12, f - 13, 4, 4, "#e8e0d0"); r(tx + tw - 8, f - 12, 1, 2, "#e8e0d0");
  return <>{e}</>; }
function SceneBank(c) { const [e, r] = mk(); const f = c.floor;
  r(0, 0, c.W, f, "#e9e1cb"); r(0, 0, c.W, 6, "#c9b98a"); r(0, f - 5, c.W, 5, "#cbbf9d");
  [0.12, 0.5, 0.88].forEach((p) => { const x = c.W * p - 3; r(x, 6, 7, f - 11, "#f7f3e8"); r(x + 5, 6, 2, f - 11, "#d8d0bc"); r(x - 1, 6, 9, 2, "#c9b98a"); r(x - 1, f - 7, 9, 2, "#c9b98a"); });
  const vx = c.W * 0.5, vy = f * 0.45, R = 14;
  for (let j = -R; j <= R; j++) { const w = Math.floor(Math.sqrt(R * R - j * j)); r(vx - w, vy + j, w * 2, 1, "#8d99a8"); }
  for (let j = -9; j <= 9; j++) { const w = Math.floor(Math.sqrt(81 - j * j)); r(vx - w, vy + j, w * 2, 1, "#b9c4d0"); }
  r(vx - 1, vy - 7, 2, 14, "#5b6676"); r(vx - 7, vy - 1, 14, 2, "#5b6676"); r(vx - 2, vy - 2, 4, 4, "#e8b92e");
  r(c.W * 0.2, 11, c.W * 0.6, 5, INK); txt(e, c.W * 0.5, 15, 4, "PIXEL BANK", "#ffd23d");
  checker(r, 0, f, c.W, c.H - f, "#f2efe6", "#aeb6c2", 4);
  r(c.W * 0.06, f - 8, c.W * 0.88, 3, "#8a5a34"); r(c.W * 0.06, f - 5, c.W * 0.88, 5, "#6a4224"); r(c.W * 0.1, f - 20, c.W * 0.8, 12, "rgba(190,230,255,0.28)");
  return <>{e}</>; }
function SceneCity(c) { const [e, r] = mk(); const f = c.floor, g = rngFrom(c.seed + 21); sky(c, r, f);
  let x = -2; while (x < c.W) { const w = 8 + Math.floor(g() * 8), h = 24 + Math.floor(g() * 40); building(r, c, x, f - 5, w, h, c.time === "night" ? "#1b2250" : "#7e8fb5", g); x += w + 1; }
  r(c.W * 0.1, f * 0.3, 20, 10, INK); r(c.W * 0.1 + 1, f * 0.3 + 1, 18, 8, "#2fa356"); txt(e, c.W * 0.1 + 10, f * 0.3 + 8, 8, "$", "#ffffff");
  r(0, f - 5, c.W, 5, "#9aa3b2"); r(0, f, c.W, c.H - f, "#464a5e"); for (let i = 0; i < c.W; i += 12) r(i + (c.t * 3 % 12), f + 10, 6, 1, "#f2d34a");
  car(r, ((c.t * 6) % (c.W + 30)) - 20, f + 2, "#e0463c"); lamp(r, c.W * 0.7, f - 18, c);
  return <>{e}</>; }
function SceneOffice(c) { const [e, r] = mk(); const f = c.floor, g = rngFrom(c.seed + 33);
  r(0, 0, c.W, f, "#cfd8e6"); r(0, f - 5, c.W, 5, "#aab6c8");
  windowPane(r, c.W * 0.5 - 18, 8, 36, 28, c, "#8895aa"); let x = c.W * 0.5 - 17; while (x < c.W * 0.5 + 16) { const w = 5, h = 6 + Math.floor(g() * 14); r(x, 36 - h, w, h, c.time === "night" ? "#1b2250" : "#6f84ad"); x += w + 1; }
  r(c.W * 0.08, 14, 14, 22, "#8a5a34"); for (let j = 0; j < 4; j++) for (let i = 0; i < 3; i++) r(c.W * 0.08 + 1 + i * 4, 15 + j * 5, 3, 4, ["#e0463c", "#3f6fe0", "#3fbf6a", "#ffd23d"][(i + j) % 4]);
  r(c.W * 0.86, f - 14, 6, 6, "#2f9e4a"); r(c.W * 0.86 + 1, f - 17, 4, 3, "#3fbf6a"); r(c.W * 0.86 + 1, f - 8, 4, 8, "#b86a3a");
  r(0, f, c.W, c.H - f, "#3a4a6b"); for (let i = 0; i < c.W; i += 6) r(i, f, 1, c.H - f, "#33425f");
  const dx = c.W * 0.2, dw = c.W * 0.6; r(dx, f - 10, dw, 3, "#9a6a3f"); r(dx + 2, f - 7, 3, 8, "#6a4224"); r(dx + dw - 5, f - 7, 3, 8, "#6a4224");
  r(dx + dw / 2 - 7, f - 22, 14, 11, INK); r(dx + dw / 2 - 6, f - 21, 12, 9, "#1f2b4d"); const pts = [8, 7, 8, 5, 6, 3, 4]; pts.forEach((p, i) => r(dx + dw / 2 - 5 + i * 1.6, f - 12 - p, 1.5, 1.5, "#3fe08a")); r(dx + dw / 2 - 2, f - 11, 4, 1, "#5b6676");
  return <>{e}</>; }
function SceneStore(c) { const [e, r] = mk(); const f = c.floor, g = rngFrom(c.seed + 44);
  r(0, 0, c.W, f, "#f3efe2"); r(0, 0, c.W, 4, "#e0463c");
  [14, 30].forEach((y) => { r(c.W * 0.06, y, c.W * 0.88, 2, "#8a5a34"); for (let x = c.W * 0.06 + 1; x < c.W * 0.94 - 5; x += 6) { r(x, y - 7, 5, 7, ["#e0463c", "#3f6fe0", "#3fbf6a", "#ffd23d", "#8466c9", "#f08a2e"][Math.floor(g() * 6)]); r(x, y - 1, 5, 1, "#ffffff"); } });
  r(c.W * 0.5 - 14, 40, 28, 8, "#e0463c"); r(c.W * 0.5 - 14, 40, 28, 1, "#ffffff"); txt(e, c.W * 0.5, 47, 6, "BIG SALE", "#ffffff");
  checker(r, 0, f, c.W, c.H - f, "#f4efe6", "#c9d3df", 4);
  r(c.W * 0.62, f - 9, c.W * 0.3, 8, "#3a4a6b"); r(c.W * 0.62, f - 11, c.W * 0.3, 2, "#aab6c8"); r(c.W * 0.7, f - 17, 9, 6, INK); r(c.W * 0.7 + 1, f - 16, 7, 4, "#3fe08a");
  return <>{e}</>; }
function SceneHouse(c) { const [e, r] = mk(); const f = c.floor; sky(c, r, f);
  r(0, f - 3, c.W, c.H, "#5fb85a"); for (let i = 0; i < c.W; i += 4) r(i, f - 3 + (i % 8 ? 1 : 0), 2, 1, "#4a9a48"); r(0, f + 12, c.W, 5, "#c7cbd6");
  const hx = c.W * 0.2, hw = c.W * 0.6, hh = 26; r(hx, f - hh, hw, hh, c.time === "night" ? "#8f8466" : "#f3e3c3");
  for (let j = 0; j < 14; j++) r(hx - 3 + j, f - hh - j, hw + 6 - j * 2, 1, "#b03a3a"); r(hx + hw * 0.7, f - hh - 14, 4, 10, "#8a4a3a");
  r(hx + hw / 2 - 3, f - 14, 6, 14, "#6a4224"); r(hx + hw / 2 + 1, f - 8, 1, 1, "#e8b92e");
  [hx + 4, hx + hw - 12].forEach((x) => { r(x, f - 20, 8, 8, "#f4efe6"); r(x + 1, f - 19, 6, 6, c.time === "night" ? "#ffd86b" : "#8fd0ff"); r(x + 3.5, f - 19, 1, 6, "#f4efe6"); });
  tree(r, c.W * 0.04, f - 20, 5); r(c.W * 0.86, f - 7, 1, 8, "#6a4224"); r(c.W * 0.82, f - 11, 9, 5, "#ffffff"); r(c.W * 0.82, f - 11, 9, 1, "#e0463c"); txt(e, c.W * 0.865, f - 7, 3, "SALE", "#14142b");
  return <>{e}</>; }
function SceneStreet(c) { const [e, r] = mk(); const f = c.floor, g = rngFrom(c.seed + 55); sky(c, r, f);
  let x = -2; const cols = ["#d9534f", "#f0ad4e", "#5bc0de", "#8466c9", "#3fbf6a"]; while (x < c.W) { const w = 16 + Math.floor(g() * 6), col = cols[Math.floor(g() * 5)];
    r(x, f - 34, w, 34, "#c9b79a"); r(x, f - 34, w, 3, col); r(x + 2, f - 16, w - 4, 12, "#1f2b4d"); r(x + 2, f - 16, w - 4, 12, c.time === "night" ? "#ffd86b" : "#8fd0ff");
    for (let i = 0; i < w - 4; i += 2) r(x + 2 + i, f - 20, 2, 4, i % 4 ? "#ffffff" : col); r(x + 3, f - 30, w - 6, 5, "#14142b"); x += w + 1; }
  r(0, f, c.W, 6, "#b9bfcc"); r(0, f + 6, c.W, c.H, "#464a5e"); for (let i = 0; i < c.W; i += 12) r(i + (c.t * 3 % 12), f + 18, 6, 1, "#f2d34a");
  lamp(r, c.W * 0.12, f - 14, c); lamp(r, c.W * 0.88, f - 14, c); car(r, c.W - ((c.t * 5) % (c.W + 30)), f + 8, "#3f6fe0");
  return <>{e}</>; }
function SceneSchool(c) { const [e, r] = mk(); const f = c.floor;
  r(0, 0, c.W, f, "#e6e2c4"); r(0, f - 5, c.W, 5, "#b7ae88");
  r(c.W * 0.14, 8, c.W * 0.72, 22, "#8a5a34"); r(c.W * 0.14 + 1, 9, c.W * 0.72 - 2, 20, "#2f6a4f"); txt(e, c.W * 0.5, 20, 7, "1 + 1 = $", "#f4f4ea"); r(c.W * 0.2, 25, 9, 1, "#f4f4ea");
  r(c.W * 0.04, 12, 8, 8, "#ffffff"); r(c.W * 0.04 + 3, 13, 1, 4, INK); r(c.W * 0.04 + 3, 16, 3, 1, INK);
  r(0, f, c.W, c.H - f, "#c58a52"); for (let i = 0; i < c.W; i += 8) r(i, f, 1, c.H - f, "#b3783f");
  [0.12, 0.68].forEach((p) => { const x = c.W * p; r(x, f - 9, 18, 2, "#d9a566"); r(x + 1, f - 7, 2, 8, "#6a4224"); r(x + 15, f - 7, 2, 8, "#6a4224"); r(x + 4, f - 12, 5, 3, "#ffffff"); });
  return <>{e}</>; }
function SceneCafe(c) { const [e, r] = mk(); const f = c.floor;
  r(0, 0, c.W, f, "#ead2b0"); r(0, f * 0.6, c.W, f * 0.4, "#b98a5a");
  windowPane(r, c.W * 0.08, 16, 22, 26, c); txt(e, c.W * 0.08 + 11, 14, 4, "CAFE", "#6a4224");
  r(c.W * 0.5, 8, c.W * 0.42, 22, INK); r(c.W * 0.5 + 1, 9, c.W * 0.42 - 2, 20, "#2b3a34"); txt(e, c.W * 0.71, 17, 4, "LATTE $6", "#f4f4ea"); txt(e, c.W * 0.71, 25, 4, "MUFFIN $4", "#ffd23d");
  checker(r, 0, f, c.W, c.H - f, "#f0e6d2", "#a9805a", 4);
  r(c.W * 0.05, f - 9, c.W * 0.9, 3, "#6a4224"); r(c.W * 0.05, f - 6, c.W * 0.9, 7, "#4a3020"); for (let i = 0; i < 4; i++) { const x = c.W * 0.15 + i * (c.W * 0.2); r(x, f - 13, 4, 4, "#ffffff"); r(x + 4, f - 12, 1, 2, "#ffffff"); r(x, f - 13, 4, 1, "#8a5a34"); }
  return <>{e}</>; }
function ScenePark(c) { const [e, r] = mk(); const f = c.floor; sky(c, r, f);
  r(0, f - 14, c.W, 14, "#4fae55"); for (let i = 0; i < c.W; i += 6) r(i, f - 14, 3, 2, "#6fc86a");
  tree(r, c.W * 0.06, f - 34, 6, "#2f9e4a"); tree(r, c.W * 0.78, f - 38, 7, "#3aa655"); tree(r, c.W * 0.5, f - 26, 4, "#2f9e4a");
  r(0, f, c.W, c.H - f, "#7fc46a"); r(c.W * 0.3, f, c.W * 0.4, c.H - f, "#d9c79a"); for (let i = 0; i < c.H - f; i += 5) r(c.W * 0.3 + (i % 10 ? 2 : 4), f + i, 4, 1, "#c4b184");
  r(c.W * 0.62, f - 8, 16, 2, "#8a5a34"); r(c.W * 0.62, f - 12, 16, 2, "#8a5a34"); r(c.W * 0.62 + 1, f - 6, 2, 6, "#3c3f55"); r(c.W * 0.62 + 13, f - 6, 2, 6, "#3c3f55");
  return <>{e}</>; }

const SCENES = { kitchen: SceneKitchen, bank: SceneBank, city: SceneCity, office: SceneOffice, store: SceneStore, house: SceneHouse, street: SceneStreet, school: SceneSchool, cafe: SceneCafe, park: ScenePark };
export const ENV_KINDS = Object.keys(SCENES);

export function Environment({ kind = "street", timeOfDay = "day", seed = 1, shotIndex = 0, t = 0, width = 720, height = 1280, closeup = false }) {
  const W = Math.ceil(width / PX), H = Math.ceil(height / PX);
  const floor = Math.round(((height > width ? 0.7 : 0.72) * height) / PX);
  // Outdoor shots use the detailed scenes: street by day is a beach, the rest of these are the night island.
  const lit = timeOfDay === "day" || timeOfDay === "sunset";
  const Scene = kind === "street" && lit ? SceneBeach : (kind === "house" || kind === "park" || kind === "street") && timeOfDay !== "day" ? SceneIsland : ROOM_KINDS.includes(kind) ? Room : SCENES[kind] || SceneStreet;
  // 7% overscan so zoom-out camera moves never reveal the frame edge.
  return (
    <g shapeRendering="crispEdges" transform={`translate(${width / 2} ${height / 2}) scale(1.07) translate(${-width / 2} ${-height / 2}) scale(${PX})`}>
      <rect x={-8} y={-8} width={W + 16} height={H + 16} fill="#101736" />
      {closeup ? <LeafCloseup W={W} H={H} t={t} /> : <Scene kind={kind} W={W} H={H} floor={floor} t={t} time={timeOfDay} seed={(seed | 0) + shotIndex * 7} />}
      {!closeup && Scene !== SceneIsland && Scene !== SceneBeach && (<>
        {[0.12, 0.55].map((x) => <polygon key={x} points={`${W * x},0 ${W * x + 12},0 ${W * x + 34},${floor} ${W * x + 8},${floor}`} fill="#ffe2a8" opacity={0.09} />)}
        {Array.from({ length: 26 }, (_, i) => <rect key={i} x={Math.round((i * 37 + t * 2) % W)} y={Math.round((i * 53 + t * (3 + (i % 3))) % floor)} width={1} height={1} fill="#fff3d0" opacity={0.6} />)}
        <rect x={-8} y={floor} width={W + 16} height={H - floor + 8} fill="#24163f" opacity={0.18} />
      </>)}
    </g>
  );
}
