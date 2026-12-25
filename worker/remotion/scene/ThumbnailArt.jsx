// ThumbnailArt.jsx — pixel-art thumbnail / Reel-cover art: a big pixel
// character, bold hook words, retro coin-burst backdrop and brand pill.
import React from "react";
import { PixelCharacter, ROLE_STYLES, ROLE_DEFAULT_PROP } from "./Paint.jsx";
import { OUTLINE, FONT, BRAND } from "./theme.js";

export const ACCENT_HEX = {
  red: "#ff4d4d", yellow: "#ffd23d", blue: "#4d8dff", green: "#3fe08a",
  orange: "#ff9a3d", purple: "#a06bff", pink: "#ff6bb5", cyan: "#3fd9e8",
};
export const accentHex = (accent) =>
  ACCENT_HEX[accent] || (/^#[0-9a-fA-F]{6}$/.test(accent || "") ? accent : ACCENT_HEX.green);
export const THUMB_BG = "#1a1240";
export { ROLE_STYLES };

function Backdrop({ width, height, accent }) {
  const U = 16;
  const bands = Array.from({ length: Math.ceil(height / U) }, (_, i) => i);
  const coins = [[0.08, 0.1], [0.34, 0.06], [0.1, 0.74], [0.9, 0.1], [0.58, 0.9], [0.92, 0.78], [0.04, 0.45]];
  return (
    <g shapeRendering="crispEdges">
      <rect x={0} y={0} width={width} height={height} fill={THUMB_BG} />
      {bands.map((i) => <rect key={i} x={0} y={i * U} width={width} height={U} fill={i % 2 ? "#221752" : "#1a1240"} />)}
      {coins.map(([x, y], i) => {
        const cx = Math.round((width * x) / U) * U, cy = Math.round((height * y) / U) * U;
        return (
          <g key={i}>
            <rect x={cx - U} y={cy - U * 2} width={U * 2} height={U * 4} fill={OUTLINE} />
            <rect x={cx - U * 2} y={cy - U} width={U * 4} height={U * 2} fill={OUTLINE} />
            <rect x={cx - U + 4} y={cy - U * 2 + 4} width={U * 2 - 8} height={U * 4 - 8} fill="#ffd23d" />
            <rect x={cx - U * 2 + 4} y={cy - U + 4} width={U * 4 - 8} height={U * 2 - 8} fill="#ffd23d" />
            <rect x={cx - 4} y={cy - U} width={8} height={U * 2} fill="#c8921a" />
          </g>
        );
      })}
      <rect x={0} y={height - U} width={width} height={U} fill={accent} />
    </g>
  );
}

function BrandPill({ x, y, scale = 1 }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`} shapeRendering="crispEdges">
      <rect x={-5} y={-5} width={286} height={60} fill={OUTLINE} />
      <rect x={0} y={0} width={276} height={50} fill="#2fa356" />
      <rect x={0} y={0} width={276} height={6} fill="#4fd47a" />
      <rect x={10} y={10} width={30} height={30} fill="#ffd23d" />
      <rect x={16} y={16} width={18} height={18} fill="#c8921a" />
      <text x={158} y={34} textAnchor="middle" fontFamily={FONT} fontWeight={900} fontSize={23} fill="#ffffff" letterSpacing="1">{BRAND}</text>
    </g>
  );
}

function HookWords({ words, x, y, maxWidth, accent, align = "start", baseSize }) {
  const longest = Math.max(...words.map((w) => w.length), 1);
  const fontSize = Math.min(baseSize, maxWidth / (longest * 0.66));
  return (
    <g>
      {words.map((w, i) => (
        <text key={i} x={x} y={y + i * fontSize * 1.06} textAnchor={align}
          fontFamily={FONT} fontWeight={900} fontSize={fontSize} letterSpacing="1"
          fill={i === words.length - 1 ? accent : "#ffffff"}
          stroke={OUTLINE} strokeWidth={fontSize * 0.2} paintOrder="stroke" strokeLinejoin="miter">
          {w}
        </text>
      ))}
    </g>
  );
}

const wordsOf = (thumbnail, title) =>
  String(thumbnail?.text || title || "WHERE DID IT GO?").toUpperCase().split(/\s+/).filter(Boolean).slice(0, 4);

/** 1280x720 thumbnail art (SVG group; wrap in an <svg> or use Thumbnail). */
export function ThumbnailArt({ thumbnail = {}, title = "", role = "saver", seed = 1, width = 1280, height = 720 }) {
  const accent = accentHex(thumbnail.accent);
  const safeRole = ROLE_STYLES[role] ? role : "saver";
  const words = wordsOf(thumbnail, title);
  return (
    <g>
      <Backdrop width={width} height={height} accent={accent} />
      <rect x={width * 0.56} y={height * 0.12} width={width * 0.4} height={height * 0.8} fill="#2b1f66" stroke={OUTLINE} strokeWidth={10} shapeRendering="crispEdges" />
      <g transform={`translate(${width * 0.76} ${height * 0.93})`}>
        <PixelCharacter seed={seed} t={0.4} phase={0.7} px={Math.round((height / 720) * 24 / 2) * 2}
          character={{ role: safeRole, emotion: thumbnail.emotion || "shocked", pose: "point", prop: ROLE_DEFAULT_PROP[safeRole] || null }} />
      </g>
      <HookWords words={words} x={width * 0.045} y={height * (words.length >= 4 ? 0.3 : 0.38)}
        maxWidth={width * 0.5} accent={accent} baseSize={height * 0.21} />
      <BrandPill x={width * 0.04} y={height * 0.05} scale={height / 720} />
    </g>
  );
}

/** 720x1280 Reel/Shorts cover art: character up top, hook words lower. */
export function ReelCoverArt({ thumbnail = {}, title = "", role = "saver", seed = 1, width = 720, height = 1280 }) {
  const accent = accentHex(thumbnail.accent);
  const safeRole = ROLE_STYLES[role] ? role : "saver";
  const words = wordsOf(thumbnail, title);
  return (
    <g>
      <Backdrop width={width} height={height} accent={accent} />
      <rect x={width * 0.14} y={height * 0.08} width={width * 0.72} height={height * 0.5} fill="#2b1f66" stroke={OUTLINE} strokeWidth={10} shapeRendering="crispEdges" />
      <g transform={`translate(${width / 2} ${height * 0.57})`}>
        <PixelCharacter seed={seed} t={0.4} phase={0.7} px={Math.round((width / 720) * 22 / 2) * 2}
          character={{ role: safeRole, emotion: thumbnail.emotion || "shocked", pose: "point", prop: ROLE_DEFAULT_PROP[safeRole] || null }} />
      </g>
      <HookWords words={words} x={width / 2} y={height * (words.length >= 4 ? 0.7 : 0.74)}
        maxWidth={width * 0.9} accent={accent} align="middle" baseSize={width * 0.17} />
      <BrandPill x={width * 0.05} y={height * 0.025} scale={width / 720} />
    </g>
  );
}
