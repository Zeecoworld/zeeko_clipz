// PixelCharacter.jsx — retro pixel-art money characters. Every character is
// built on a 24x24 grid (1 cell = 1 art pixel), outlined automatically and
// drawn as crisp <rect> runs. Animation is stepped (5 fps) like real sprites.
// Pure function of props, so Remotion and offline proofs agree.
import React from "react";
import { OUTLINE, hashStr, rngFrom, pickSeeded } from "./theme.js";

export const SKIN_TONES = ["#ffdcb5", "#f6c595", "#e0a370", "#b97a4e", "#8a5632", "#5e3a22"];
export const HAIR_COLORS = ["#2b2118", "#4a2f1d", "#7a4a21", "#c98a3d", "#e8c877", "#22262e", "#8a8f98", "#b5522f"];
export const ROLE_STYLES = {
  saver: { torso: "#3fa56a", pants: "#34476b", accent: "#f2c230", hat: null, glasses: false },
  spender: { torso: "#e0463c", pants: "#2f3b57", accent: "#ffd23d", hat: null, glasses: false },
  teller: { torso: "#f1f4f8", pants: "#2a3350", accent: "#2f6fd6", hat: null, glasses: false, vest: true },
  advisor: { torso: "#8c97a8", pants: "#4b5568", accent: "#d63a3a", hat: null, glasses: true, tie: true },
  boss: { torso: "#262b3d", pants: "#1c2030", accent: "#e8b92e", hat: null, glasses: false, tie: true },
  landlord: { torso: "#9a6a3f", pants: "#4a3a2b", accent: "#e8e0cc", hat: "flat", glasses: false },
  parent: { torso: "#8466c9", pants: "#3a4a6b", accent: "#ffd23d", hat: null, glasses: false },
  student: { torso: "#2fa3b8", pants: "#3a4a6b", accent: "#ffffff", hat: null, glasses: true },
  shopper: { torso: "#f08a2e", pants: "#3a4a6b", accent: "#ffffff", hat: null, glasses: false },
  kid: { torso: "#f5d33f", pants: "#3b5bb5", accent: "#e0463c", hat: "cap", glasses: false },
};
export const ROLE_DEFAULT_PROP = { saver: "piggy", spender: "card", teller: "cash", advisor: "chart", boss: "calculator", landlord: "house", parent: "receipt", student: "calculator", shopper: "card", kid: "coin" };

// Face rows y=4..9, cols x=2..11. E eye, W white, K brow, M mouth, P blush, U sweat.
const FACES = {
  neutral: ["..........", "..........", "..E....E..", "..E....E..", "..........", "....MM...."],
  happy: ["..........", "..........", "..........", "..E....E..", ".P.M..M.P.", "....MM...."],
  shocked: ["..........", "..WW..WW..", "..WE..EW..", "..WW..WW..", "....MM....", "....MM...."],
  sad: ["..K....K..", "..........", "..E....E..", "..E....E..", "....MM....", "...M..M..."],
  angry: ["..KK..KK..", "...KK.KK..", "..E....E..", "..E....E..", "..........", "...MMMM..."],
  smug: ["..........", "..........", "..EE..EE..", "..........", ".......M..", "....MMM..."],
  scared: ["..........", "..WW..WW.U", "..WE..EW.U", "..WW..WW..", "...M..M...", "....MM...."],
  deadpan: ["..........", "..........", "..........", "..EE..EE..", "..........", "....MM...."],
  worried: ["..K....K..", "...K..K...", "..E....E..", "..E....E..", "..........", "...M.M.M.."],
  determined: ["..KK..KK..", "...KK.KK..", "..E....E..", "..E....E..", "..........", "....MM...."],
  suspicious: ["..KK......", "......KK..", "..EE..E...", "..........", "..........", "....MMM..."],
  relieved: ["..........", "..........", "..........", "..EE..EE..", ".P......P.", "...M..M..."],
};
const BLINK = ["..........", "..........", "..........", "..EE..EE..", "..........", "..........", ];

// Arms: [lx, ly, w, h, "T"(sleeve) | "S"(skin)] in body-local coordinates.
const ARMS = {
  stand: [[[1, 11, 2, 4, "T"], [1, 15, 2, 2, "S"]], [[11, 11, 2, 4, "T"], [11, 15, 2, 2, "S"]]],
  point: [[[1, 11, 2, 4, "T"], [1, 15, 2, 2, "S"]], [[11, 12, 3, 2, "T"], [14, 12, 3, 2, "S"]]],
  hold: [[[2, 11, 2, 3, "T"], [3, 14, 2, 2, "S"]], [[10, 11, 2, 3, "T"], [9, 14, 2, 2, "S"]]],
  type: [[[2, 11, 2, 3, "T"], [3, 14, 2, 2, "S"]], [[10, 11, 2, 3, "T"], [9, 14, 2, 2, "S"]]],
  recoil: [[[0, 8, 2, 4, "T"], [0, 6, 2, 2, "S"]], [[12, 8, 2, 4, "T"], [12, 6, 2, 2, "S"]]],
  climb: [[[1, 7, 2, 5, "T"], [1, 5, 2, 2, "S"]], [[11, 9, 2, 3, "T"], [11, 7, 2, 2, "S"]]],
  search: [[[1, 11, 2, 4, "T"], [1, 15, 2, 2, "S"]], [[11, 8, 2, 3, "T"], [10, 5, 2, 3, "S"]]],
  hide: [[[1, 9, 2, 3, "T"], [2, 5, 3, 3, "S"]], [[11, 9, 2, 3, "T"], [9, 5, 3, 3, "S"]]],
  look: [[[1, 11, 2, 4, "T"], [1, 15, 2, 2, "S"]], [[11, 11, 2, 4, "T"], [11, 15, 2, 2, "S"]]],
  sit: [[[1, 11, 2, 4, "T"], [1, 15, 2, 2, "S"]], [[11, 11, 2, 4, "T"], [11, 15, 2, 2, "S"]]],
};
function armsFor(pose, frame) {
  if (pose === "wave") return [ARMS.stand[0], frame % 2 ? [[11, 7, 2, 4, "T"], [12, 5, 2, 2, "S"]] : [[11, 7, 2, 4, "T"], [10, 5, 2, 2, "S"]]];
  if (pose === "run") return frame % 2
    ? [[[1, 9, 2, 3, "T"], [1, 7, 2, 2, "S"]], [[11, 13, 2, 3, "T"], [11, 16, 2, 2, "S"]]]
    : [[[1, 13, 2, 3, "T"], [1, 16, 2, 2, "S"]], [[11, 9, 2, 3, "T"], [11, 7, 2, 2, "S"]]];
  return ARMS[pose] || ARMS.stand;
}

// Held props: 8-wide sprites. Letters map through PROP_PAL.
const PROP_PAL = { Y: "#ffd23d", y: "#c8921a", G: "#3fbf6a", g: "#23804a", W: "#ffffff", w: "#dfe6ee", R: "#e0463c", B: "#3f6fe0", L: "#9fd8ff", D: "#2a2f45", P: "#ff9ac4", N: "#8a5a34", n: "#6a4224", S: "#b9c2cf", E: "#14142b", d: "#9aa5b4" };
export const PROPS = {
  coin: ["..YYYY..", ".YYYYYY.", "YYYyyYYY", "YYYyYYYY", "YYYYyYYY", "YYYyyYYY", ".YYYYYY.", "..YYYY.."],
  cash: ["GGGGGGGG", "GgGGGGgG", "GGGWWGGG", "GGGWWGGG", "GgGGGGgG", "GGGGGGGG"],
  card: ["BBBBBBBB", "BBBBBBBB", "BYYBBBBB", "BYYBBBBB", "BBBBBBBB", "BWWWWBBB"],
  piggy: ["..P..P..", ".PPPPPP.", "PPPPPPEP", "PPPPPPNN", ".PPPPPP.", ".P.PP.P."],
  phone: [".DDDDDD.", ".DLLLLD.", ".DLLLLD.", ".DLLLLD.", ".DLLLLD.", ".DLLLLD.", ".DDDDDD."],
  calculator: ["SSSSSSSS", "SGGGGGGS", "SSSSSSSS", "SWSWSWSR", "SSSSSSSS", "SWSWSWSR", "SSSSSSSS"],
  chart: ["WWWWWWWW", "WwwwwwGW", "WwwwGwGW", "WwGwGwGW", "WwGwGGGW", "WGGGGGGW", "WWWWWWWW"],
  house: ["...RR...", "..RRRR..", ".RRRRRR.", "RRRRRRRR", ".WWWWWW.", ".WBWWNW.", ".WWWWNW.", ".WWWWWW."],
  receipt: [".WWWWWW.", ".WddddW.", ".WWWWWW.", ".WddddW.", ".WWWWWW.", ".WddWWW.", ".WWWWWW.", ".W.W.W.."],
  wallet: ["..GGGG..", "NNNNNNNN", "NnnnnnnN", "NnnnYnnN", "NnnnnnnN", "NNNNNNNN"],
};
export const PROP_NAMES = Object.keys(PROPS);
const PROP_ALIAS = { "money-bag": "cash", magnifier: "chart", badge: "card", notebook: "receipt", briefcase: "wallet", camera: "phone", map: "chart", key: "house", flashlight: "phone" };

const mix = (c, to, k) => "#" + [1, 3, 5].map((i) => Math.round(parseInt(c.slice(i, i + 2), 16) * (1 - k) + parseInt(to.slice(i, i + 2), 16) * k).toString(16).padStart(2, "0")).join("");
const dk = (c) => mix(c, "#24163f", 0.38), lt = (c) => mix(c, "#fff1dc", 0.3);
// Hand joints per pose: [elbow x, elbow y, hand x, hand y] for left then right arm (48x64 grid).
const JOINTS = {
  stand: [[13, 32, 14, 40], [35, 32, 34, 40]], point: [[13, 32, 14, 40], [38, 28, 45, 26]],
  hold: [[13, 33, 20, 34], [35, 33, 28, 34]], type: [[13, 33, 20, 35], [35, 33, 28, 35]],
  recoil: [[9, 27, 8, 17], [39, 27, 40, 17]], climb: [[11, 19, 13, 10], [37, 24, 35, 16]],
  search: [[13, 32, 14, 40], [39, 22, 31, 14]], hide: [[12, 29, 19, 17], [36, 29, 29, 17]],
  wave: [[13, 32, 14, 40], [39, 23, 41, 13]], run: [[10, 29, 15, 24], [37, 34, 33, 42]],
};

/** Build the sprite for a character: returns { rects: [[x,y,w,h,color]], W, H }. */
export function buildSprite(character = {}, { t = 0, phase = 0, seed = 1 } = {}) {
  const W = 48, H = 64;
  const role = ROLE_STYLES[character.role] ? character.role : "saver";
  const st = ROLE_STYLES[role];
  const rng = rngFrom(hashStr(`${seed}:${role}:${character.x ?? 0}:${character.z ?? 0}`));
  const skin = pickSeeded(rng, SKIN_TONES), hair = pickSeeded(rng, HAIR_COLORS);
  const style = pickSeeded(rng, ["short", "long", "bun", "curly", "short"]);
  const frame = Math.floor((t + phase) * 8);
  const pose = character.pose || "stand";
  const emo = FACES[character.emotion] ? character.emotion : "neutral";
  const bob = ["stand", "look", "wave", "point"].includes(pose) && frame % 12 >= 6 ? 1 : 0;
  const grid = Array.from({ length: H }, () => Array(W).fill(null));
  let dy = 0;
  const put = (x, y, c) => { x = Math.round(x); y = Math.round(y) + dy; if (x >= 0 && x < W && y >= 0 && y < H) grid[y][x] = c; };
  const box = (x, y, w, h, c) => { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) put(x + i, y + j, c); };
  const oval = (cx, cy, rx, ry, c) => { for (let j = -ry; j <= ry; j++) { const w = Math.round(rx * Math.sqrt(1 - (j / (ry + 0.5)) ** 2)); box(cx - w, cy + j, w * 2, 1, c); } };
  // Thick shaded limb between two joints.
  const limb = (x1, y1, x2, y2, w, c) => { const n = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1))); for (let i = 0; i <= n; i++) { const x = Math.round(x1 + ((x2 - x1) * i) / n - w / 2), y = y1 + ((y2 - y1) * i) / n; box(x, y, w, 2, c); box(x + w - 1, y, 1, 2, dk(c)); } };

  if (style === "long") { dy = bob; oval(24, 17, 11, 12, dk(hair)); box(13, 18, 22, 13, dk(hair)); dy = 0; }
  // legs and shoes (feet stay planted)
  const step = pose === "run" || pose === "climb" ? (frame % 4 < 2 ? 4 : -4) : 0;
  if (pose === "sit") { limb(22, 41, 33, 44, 5, st.pants); limb(33, 44, 33, 59, 5, st.pants); box(30, 60, 8, 3, "#5a2a26"); }
  else [[20, 18, step], [28, 30, -step]].forEach(([hip, foot, k]) => { const up = k > 0 ? 3 : 0; limb(hip, 40, (hip + foot + k) / 2, 50 - up, 6, st.pants); limb((hip + foot + k) / 2, 50 - up, foot + k, 59 - up, 5, st.pants); box(foot + k - 3, 60 - up, 7, 3, "#5a2a26"); box(foot + k - 3, 60 - up, 3, 1, "#9a5a48"); });
  dy = bob;
  // torso
  for (let j = 0; j < 17; j++) { const w = 16 - Math.round(Math.sin((j / 17) * Math.PI) * 2) - (j < 2 ? 2 : 0); box(24 - w / 2, 25 + j, w, 1, st.torso); box(24 + w / 2 - 3, 25 + j, 3, 1, dk(st.torso)); box(24 - w / 2, 25 + j, 2, 1, lt(st.torso)); }
  box(17, 40, 14, 2, "#3a2a30"); box(23, 40, 3, 2, "#e8b92e");
  if (st.vest) { box(18, 27, 4, 13, st.accent); box(27, 27, 4, 13, st.accent); }
  box(21, 25, 7, 2, "#f4f1ea"); box(23, 27, 3, 1, "#f4f1ea");
  if (st.tie) { box(23, 27, 3, 10, st.accent); box(25, 28, 1, 9, dk(st.accent)); }
  if (role === "student") for (let j = 0; j < 10; j += 3) for (let i = 0; i < 9; i += 3) put(20 + i + (j % 2), 29 + j, lt(st.torso));
  box(22, 22, 5, 4, dk(skin));
  // arms and hands
  const j = JOINTS[pose] || JOINTS.stand;
  const swing = pose === "wave" ? (frame % 4 < 2 ? 3 : -2) : pose === "run" ? step / 2 : 0;
  const hands = j.map(([ex, ey, hx, hy], i) => { const x = hx + (i || pose === "run" ? swing : 0); limb(i ? 31 : 17, 27, ex, ey, 5, st.torso); limb(ex, ey, x, hy, 4, st.torso); return [x, hy]; });
  // head
  oval(24, 14, 8, 9, skin); box(29, 12, 3, 9, mix(skin, "#a0527a", 0.22)); box(15, 14, 2, 4, skin);
  // hair with shine and strands
  oval(24, 8, 10, 5, hair); box(14, 8, 4, 9, hair); box(31, 8, 4, 10, dk(hair));
  [[17, 4], [20, 6], [23, 3], [27, 5], [30, 3]].forEach(([x, len]) => { box(x, 10, 3, len, hair); box(x, 10 + len - 1, 1, 2, hair); });
  box(18, 5, 7, 1, lt(hair)); box(16, 7, 3, 1, lt(hair)); box(27, 6, 3, 1, lt(hair));
  if (style === "bun") oval(28, 3, 4, 3, hair);
  if (style === "curly") [15, 19, 24, 29, 33].forEach((x, i) => oval(x, 6 + (i % 2), 3, 3, hair));
  if (st.hat === "cap") { oval(24, 6, 10, 4, st.accent); box(27, 9, 11, 2, dk(st.accent)); }
  if (st.hat === "flat") { box(14, 4, 21, 4, "#6a5a48"); box(28, 8, 9, 1, "#4a3e32"); }
  // face: large eyes with highlights, brows and mouth follow the emotion
  const blink = frame % 29 === 0, wide = emo === "shocked" || emo === "scared";
  const half = ["smug", "deadpan", "suspicious", "relieved"].includes(emo);
  const tilt = ["angry", "determined"].includes(emo) ? 1 : ["sad", "worried", "scared"].includes(emo) ? -1 : 0;
  const look = pose === "look" ? 1 : 0;
  [[18, 1], [26, -1]].forEach(([x, side]) => {
    for (let i = 0; i < 4; i++) put(x + i, 11 + Math.round((i - 1.5) * side * tilt * 0.6) - (wide ? 1 : 0), dk(hair));
    if (blink || emo === "relieved") return box(x, 15, 4, 1, OUTLINE);
    box(x, 13, 4, 1, OUTLINE); box(x, 14, 4, half ? 2 : 3, "#ffffff");
    box(x + 1 + look, 14, 2, half ? 2 : 3, mix(hair, "#3f7fd0", 0.5)); put(x + 1 + look, 15, OUTLINE); put(x + 2 + look, 14, "#ffffff");
  });
  box(17, 18, 3, 1, "#f09098"); box(29, 18, 3, 1, "#e08090"); put(25, 17, dk(skin));
  const lip = "#9c3848";
  if (wide) oval(24, 20, 2, 1, lip);
  else if (emo === "happy") { box(22, 19, 5, 1, lip); box(23, 20, 3, 1, "#ff9aa6"); }
  else if (tilt < 0) { box(23, 20, 3, 1, lip); put(22, 21, lip); put(26, 21, lip); }
  else if (emo === "smug") { box(23, 20, 3, 1, lip); put(26, 19, lip); }
  else box(23, 20, 3, 1, lip);
  if (st.glasses) { [17, 25].forEach((x) => { box(x, 13, 6, 1, "#dfeaff"); box(x, 17, 6, 1, "#8fa0c8"); box(x, 13, 1, 5, "#dfeaff"); box(x + 5, 13, 1, 5, "#8fa0c8"); }); box(23, 14, 2, 1, "#dfeaff"); }
  hands.forEach(([x, y]) => { box(x - 2, y, 4, 4, skin); box(x + 1, y + 1, 1, 3, dk(skin)); });
  // prop (same art as before, held in the right hand or both)
  const name = PROPS[character.prop] ? character.prop : PROP_ALIAS[character.prop] || (character.prop ? null : ROLE_DEFAULT_PROP[role]);
  if (PROPS[name] && !["hide", "recoil", "climb"].includes(pose)) {
    const two = pose === "hold" || pose === "type";
    const px0 = two ? 20 : hands[1][0] - 3, py0 = two ? 31 : hands[1][1] + 2;
    PROPS[name].forEach((row, y) => [...row].forEach((ch, x) => { if (ch !== ".") put(px0 + x, py0 + y, PROP_PAL[ch]); }));
  }
  // Adult proportions: smaller head, longer torso and legs (nearest-pixel resample), then side lighting.
  const bands = [[0, 24, 19, 0.8], [24, 42, 21, 1], [42, 64, 30, 1]]; // [from, to, new rows, head/body width]
  const tall = [];
  for (const [a, b, n, k] of bands) for (let y = 0; y < n; y++) {
    const row = grid[a + Math.floor(((y + 0.5) * (b - a)) / n)];
    tall.push(Array.from({ length: W }, (_, x) => row[Math.floor(24 + (x + 0.5 - 24) / k)] || null));
  }
  const th = tall.length;
  const lit = tall.map((r) => r.map((c, x) => !c ? null : !r[x - 1] || !r[x - 2] ? lt(c) : !r[x + 1] || !r[x + 2] || !r[x + 3] ? dk(c) : c));
  const out = lit.map((r) => r.slice());
  for (let y = 0; y < th; y++) for (let x = 0; x < W; x++) if (!lit[y][x]) {
    const n = lit[y - 1]?.[x] || lit[y + 1]?.[x] || lit[y][x - 1] || lit[y][x + 1];
    if (n) out[y][x] = mix(n, "#14102a", 0.72);
  }
  const rects = [];
  for (let y = 0; y < th; y++) { let x = 0; while (x < W) { const c = out[y][x]; if (!c) { x++; continue; } let e = x; while (e + 1 < W && out[y][e + 1] === c) e++; rects.push([x, y, e - x + 1, 1, c]); x = e + 1; } }
  return { rects, W, H: th, anchorX: 24 };
}

/** Draw one character with its feet at (0,0); px = screen pixels per art pixel. */
export function PixelCharacter({ character = {}, t = 0, phase = 0, seed = 1, night = false, px = 8 }) {
  const cell = Math.max(2, Math.round(px * 0.4)); // finer grid than the old 24x24 sprite
  const { rects, H, anchorX } = buildSprite(character, { t, phase, seed, night });
  return (
    <g shapeRendering="crispEdges" transform={`translate(${-anchorX * cell} ${-H * cell}) scale(${cell})${character.flip ? ` translate(${anchorX * 2} 0) scale(-1 1)` : ""}`}>
      {rects.map(([x, y, w, h, c], i) => <rect key={i} x={x} y={y} width={w} height={h} fill={c} />)}
    </g>
  );
}
export { PixelCharacter as ChibiCharacter };
