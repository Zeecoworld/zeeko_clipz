// Soft hand-painted look: gradients, rounded shapes, gentle wind. Original art, American settings.
import React from "react";

const E = ({ x, y, rx, ry = rx, f, o }) => <ellipse cx={x} cy={y} rx={rx} ry={ry} fill={f} opacity={o} />;
const R = ({ x, y, w, h, f, r = 6, o }) => <rect x={x} y={y} width={w} height={h} rx={r} fill={f} opacity={o} />;
const P = ({ d, f = "none", s, w, o }) => <path d={d} fill={f} stroke={s} strokeWidth={w} strokeLinecap="round" opacity={o} />;
const SKY = { day: ["#5aa9e0", "#d8f1ee"], sunset: ["#7b78b8", "#ffc996"], night: ["#14204a", "#4a5c94"], morning: ["#8fc4e4", "#ffe9c4"] };

const Cloud = ({ x, y, s, c }) => <g transform={`translate(${x} ${y}) scale(${s})`}>{[[0, 0, 90, 46], [-70, 18, 60, 30], [75, 16, 70, 34], [20, -30, 55, 42]].map(([a, b, rx, ry], i) => <E key={i} x={a} y={b} rx={rx} ry={ry} f={c} />)}<E x={5} y={30} rx={125} ry={16} f="#9fbdd6" o={0.35} /></g>;
const Tree = ({ x, y, s, t }) => <g transform={`translate(${x} ${y}) scale(${s})`}><P d="M0 0 Q6 -70 -4 -140" s="#7a5238" w={22} /><g transform={`rotate(${Math.sin(t * 1.3 + x) * 1.6} 0 -130)`}>{[[0, -200, 90, "#3f7d4e"], [-62, -155, 62, "#4c9158"], [64, -160, 66, "#4c9158"], [-20, -222, 58, "#6fb368"], [34, -205, 46, "#8cc774"]].map(([a, b, r, f], i) => <E key={i} x={a} y={b} rx={r} ry={r * 0.82} f={f} />)}</g></g>;

export function Environment({ kind = "street", timeOfDay = "day", t = 0, width = 720, height = 1280 }) {
  const [top, low] = SKY[timeOfDay] || SKY.day, W = width, H = height, F = H * 0.72, id = `sky-${timeOfDay}`;
  const indoor = ["kitchen", "bank", "office", "store", "school", "cafe"].includes(kind);
  const sky = <><defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={top} /><stop offset="1" stopColor={low} /></linearGradient></defs><rect x={-50} y={-50} width={W + 100} height={H + 100} fill={`url(#${id})`} /></>;
  const cloud = timeOfDay === "night" ? "#66749f" : timeOfDay === "sunset" ? "#ffe0cc" : "#fffaf0";
  const motes = Array.from({ length: 22 }, (_, i) => <E key={i} x={(i * 137 + t * 14) % W} y={(i * 211 + Math.sin(t + i) * 30) % H} rx={2 + (i % 3)} f="#fff6c8" o={0.55} />);
  if (indoor) {
    const wall = { kitchen: "#f2ddb4", bank: "#d9d3c0", office: "#c4d3cf", store: "#f0c9ad", school: "#d4ddb0", cafe: "#d9a98a" }[kind];
    return <g>{sky}<Cloud x={W * 0.28 + t * 6} y={H * 0.29} s={0.8} c={cloud} /><E x={W * 0.3} y={H * 0.5} rx={260} ry={90} f="#7fbb6a" />
      <path fillRule="evenodd" fill={wall} d={`M-50 -50H${W + 50}V${F}H-50Z M70 ${H * 0.19}h310v${H * 0.29}h-310Z`} />
      <R x={60} y={H * 0.18} w={330} h={18} f="#8a5a3c" /><R x={52} y={H * 0.48} w={346} h={22} f="#8a5a3c" /><R x={218} y={H * 0.19} w={14} h={H * 0.29} f="#8a5a3c" />
      <P d={`M60 ${H * 0.18} q70 190 0 ${H * 0.31} h-45 V${H * 0.18}Z M390 ${H * 0.18} q-70 190 0 ${H * 0.31} h45 V${H * 0.18}Z`} f="#c8665a" />
      <rect x={-50} y={F} width={W + 100} height={H} fill="#a9714a" />{[1, 2, 3, 4, 5].map((i) => <rect key={i} x={-50} y={F + i * i * 13} width={W + 100} height={4} fill="#7d5036" />)}
      <R x={430} y={F - 190} w={320} h={190} f="#96603f" r={14} /><R x={418} y={F - 212} w={340} h={34} f="#e9d5b0" r={12} />
      {[0, 1, 2].map((i) => <R key={i} x={450 + i * 90} y={F - 150} w={70} h={120} f="#7d4d33" />)}
      <R x={440} y={H * 0.3} w={240} h={14} f="#8a5a3c" />{["#c8665a", "#5b8f9a", "#e2b457", "#7a9c5c", "#b77aa0"].map((c, i) => <R key={c} x={455 + i * 42} y={H * 0.3 - 60 - (i % 3) * 14} w={30} h={60 + (i % 3) * 14} f={c} r={8} />)}
      <E x={60} y={F - 110} rx={52} ry={70} f="#4c9158" /><E x={95} y={F - 80} rx={40} ry={52} f="#6fb368" /><P d={`M30 ${F - 70}h80l-14 70h-52Z`} f="#c97b52" />
      <E x={560} y={H * 0.2} rx={170} f="#ffe6a8" o={0.22} />{motes}</g>;
  }
  return <g>{sky}{timeOfDay === "night" ? <E x={W * 0.78} y={H * 0.14} rx={52} f="#fff4d0" /> : <E x={W * 0.8} y={H * 0.13} rx={64} f="#fff3b8" />}
    <Cloud x={W * 0.25 + t * 9} y={H * 0.17} s={1.4} c={cloud} /><Cloud x={W * 0.8 + t * 5} y={H * 0.34} s={1} c={cloud} />
    <P d={`M-50 ${H * 0.6} Q200 ${H * 0.45} 430 ${H * 0.58} T${W + 50} ${H * 0.54} V${H} H-50Z`} f="#86b886" />
    {kind === "city" && [40, 150, 270, 470, 590].map((x, i) => <g key={x}><R x={x} y={H * (0.36 + (i % 3) * 0.05)} w={94} h={H * 0.3} f={["#c98d76", "#9fb0c0", "#d8bd8c"][i % 3]} />{[0, 1, 2, 3, 4].map((j) => <R key={j} x={x + 18} y={H * (0.38 + (i % 3) * 0.05) + j * 52} w={58} h={24} f="#fff0b8" o={0.85} />)}</g>)}
    <P d={`M-50 ${H * 0.66} Q240 ${H * 0.57} 460 ${H * 0.66} T${W + 50} ${H * 0.63} V${H} H-50Z`} f="#6aa860" />
    {kind !== "city" && <g transform={`translate(30 ${F - 250})`}><R x={20} y={90} w={220} h={160} f="#f3e3c3" /><P d="M0 100 L130 0 L262 100Z" f="#b85c4c" />{[45, 165].map((x) => <R key={x} x={x} y={125} w={50} h={52} f={timeOfDay === "day" ? "#8cc3d8" : "#ffd77a"} />)}<R x={108} y={170} w={48} h={80} f="#5b7f8a" /><R x={5} y={246} w={250} h={14} f="#a9714a" /></g>}
    <Tree x={W * 0.9} y={F + 10} s={1.3} t={t} />
    <rect x={-50} y={F} width={W + 100} height={H} fill="#5c9a50" /><P d={`M250 ${H + 40} Q420 ${H * 0.82} 330 ${F}`} s="#e6cf9c" w={120} />
    <g transform={`translate(${W * 0.72} ${F + 40})`}><R x={0} y={0} w={14} h={90} f="#7a5238" /><R x={-30} y={-34} w={76} h={46} f="#4f7fa8" r={20} /><R x={38} y={-48} w={8} h={34} f="#d9574a" r={2} /></g>
    {Array.from({ length: 40 }, (_, i) => { const x = (i * 97) % W, y = F + 30 + ((i * 61) % (H - F - 40)); return <g key={i}><P d={`M${x} ${y} q${Math.sin(t * 2 + i) * 6} -20 ${Math.sin(t * 2 + i) * 9} -30`} s="#8cc774" w={5} />{i % 4 === 0 && <E x={x} y={y - 4} rx={6} f={i % 8 ? "#fff6e0" : "#ffd45a"} />}</g>; })}
    {motes}</g>;
}

const SKIN = ["#ffdcc0", "#f1c29a", "#d29a70", "#a8714e", "#7c4f37"], HAIR = ["#3a2a28", "#6b432e", "#b5713f", "#e3b866", "#2b2b3a"];
const CLOTH = { saver: "#6d9c6a", spender: "#d9685a", teller: "#5b8f9a", advisor: "#7d7fa8", boss: "#56607a", landlord: "#9a7450", parent: "#b77aa0", student: "#4f9fb0", shopper: "#e2a03f", kid: "#e8c34a" };
const PROP = { coin: "$", cash: "$", card: "CARD", piggy: "PIG", phone: "APP", calculator: "123", chart: "UP", house: "HOME", receipt: "BILL", wallet: "$$" };

// Same props as the old PixelCharacter so scenes and thumbnails need no other changes.
export function PixelCharacter({ character = {}, t = 0, phase = 0, px = 12 }) {
  const role = character.role || "saver", pose = character.pose || "stand", emo = character.emotion || "neutral";
  const n = [...role].reduce((a, c) => a + c.charCodeAt(0), 0), skin = SKIN[n % 5], hair = HAIR[(n >> 1) % 5], cloth = CLOTH[role] || "#6d9c6a";
  const breathe = Math.sin((t + phase) * 2.2) * 2, sway = Math.sin((t + phase) * 3) * 4, blink = (t + phase) % 3.4 < 0.14;
  const up = ["wave", "point", "search", "climb", "recoil"].includes(pose), hold = ["hold", "type"].includes(pose) || character.prop;
  const sad = ["sad", "worried", "scared"].includes(emo), mad = ["angry", "determined", "suspicious"].includes(emo), big = ["shocked", "scared"].includes(emo);
  const hx = up ? 92 : hold ? 30 : 62, hy = up ? -245 + sway * 2 : hold ? -125 : -95;
  return <g transform={`scale(${(px / 12) * (role === "kid" ? 0.95 : 1.2)})`}>
    <E x={0} y={2} rx={70} ry={13} f="#2a3a30" o={0.25} />
    <P d="M-22 -100 L-26 -12 M22 -100 L26 -12" s="#4a5578" w={30} /><E x={-32} y={-8} rx={24} ry={12} f="#5a3a30" /><E x={32} y={-8} rx={24} ry={12} f="#5a3a30" />
    <g transform={`translate(0 ${breathe})`}>
      <E x={0} y={-242} rx={62} ry={66} f={hair} />
      <P d="M-40 -178 Q0 -196 40 -178 L52 -92 Q0 -78 -52 -92Z" f={cloth} /><P d="M18 -180 L40 -178 L52 -92 L24 -86Z" f="#2a2045" o={0.18} />
      <P d={`M-36 -168 Q-66 -130 ${hold ? "-24 -122" : "-58 -94"}`} s={cloth} w={26} /><E x={hold ? -18 : -58} y={hold ? -120 : -90} rx={13} f={skin} />
      <P d={`M36 -168 Q72 ${up ? -170 : -130} ${hx} ${hy}`} s={cloth} w={26} /><E x={hx} y={hy} rx={13} f={skin} />
      <E x={0} y={-232} rx={50} ry={52} f={skin} />
      <P d="M-54 -238 Q-50 -302 8 -298 Q58 -292 54 -234 Q40 -270 22 -272 Q12 -250 -14 -258 Q-34 -262 -54 -238Z" f={hair} /><P d="M-30 -282 Q0 -296 26 -284" s="#fff" w={7} o={0.25} />
      {[-20, 20].map((x) => <g key={x}>{blink ? <P d={`M${x - 8} -228 q8 6 16 0`} s="#3a2530" w={4} /> : <><E x={x} y={-228} rx={big ? 9 : 7} ry={big ? 12 : 10} f="#3a2530" /><E x={x + 3} y={-232} rx={3} f="#fff" /></>}<P d={`M${x - 11} ${-248 + (mad ? Math.sign(-x) * 4 : sad ? Math.sign(x) * 4 : 0)} L${x + 11} ${-248 - (mad ? Math.sign(-x) * 4 : sad ? Math.sign(x) * 4 : 0)}`} s={hair} w={5} /><E x={x * 1.6} y={-208} rx={11} ry={6} f="#ee8a80" o={0.45} /></g>)}
      {big ? <E x={0} y={-198} rx={8} ry={11} f="#8a3a40" /> : <P d={emo === "happy" || emo === "relieved" ? "M-14 -204 Q0 -186 14 -204Z" : sad || mad ? "M-11 -195 Q0 -205 11 -195" : "M-9 -200 Q0 -195 9 -200"} s="#8a3a40" f={emo === "happy" ? "#b8505a" : "none"} w={4} />}
      {character.prop && <g transform={`translate(${hx} ${hy - 22})`}><R x={-34} y={-22} w={68} h={44} f="#fff6dc" r={10} /><text textAnchor="middle" y={8} fontSize={22} fontWeight="700" fill="#4a3a50">{PROP[character.prop] || "$"}</text></g>}
    </g>
  </g>;
}

// Used by ThumbnailArt.
export const ROLE_STYLES = Object.fromEntries(Object.entries(CLOTH).map(([k, c]) => [k, { torso: c, accent: c }]));
export const ROLE_DEFAULT_PROP = { saver: "piggy", spender: "card", teller: "cash", advisor: "chart", boss: "cash", landlord: "house", parent: "wallet", student: "calculator", shopper: "receipt", kid: "coin" };
