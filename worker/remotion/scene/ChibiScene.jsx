// ChibiScene.jsx — one shot: pixel-art environment + pixel characters + 2D camera
// move + overlays (hook title on the first shot, brand pill, progress
// bar, end-card stamp on the last shot). NO subtitles anywhere: narration
// is voice-only (Isaac, 2026-12-20).
// Pure function of its props so Remotion and proof harnesses agree.
import React from "react";
import { Img } from "remotion";
import { Environment } from "./Paint.jsx";
import { PixelCharacter } from "./Paint.jsx";
import { HookTitle, HOOK_SECONDS } from "./HookTitle.jsx";
import { OUTLINE, FONT, BRAND, clamp01, easeInOut, lerp } from "./theme.js";

const isCloseup = () => false;

/**
 * 2D camera transform for a shot at progress p (0..1): { scale, x, y, skew }
 * applied around the frame centre. Exported for tests/proofs.
 */
export function cameraFor(shot, progress, format = "short") {
  const p = easeInOut(clamp01(progress));
  const yf = format === "long" ? 0.56 : 1; // vertical offsets tuned for 1280-tall frames
  const first = (shot.characters && shot.characters[0]) || { x: 0 };
  switch (shot.camera) {
    case "push": return { scale: lerp(1.02, 1.16, p), x: 0, y: lerp(0, 26, p) * yf, skew: 0 };
    case "pan": return { scale: 1.12, x: lerp(46, -46, p), y: 8, skew: 0 };
    case "aerial": return { scale: lerp(1.3, 0.94, p), x: 0, y: lerp(70, -16, p) * yf, skew: 0 };
    case "orbit": return { scale: 1.1, x: lerp(-38, 38, p), y: 6, skew: lerp(-2.2, 2.2, p) };
    case "closeup": return { scale: lerp(1.3, 1.42, p), x: -(first.x || 0) * 70, y: format === "long" ? -215 : -350, skew: 0 };
    case "cutaway": return { scale: 0.95, x: 0, y: -8, skew: 0 };
    case "static":
    default: return { scale: 1.03 + Math.sin(p * Math.PI) * 0.015, x: 0, y: 4, skew: 0 };
  }
}

function BrandPill({ width, height }) {
  const u = height / 1280;
  const fs = 21 * u + 9;
  const w = fs * 8.6, h = fs * 1.9, px = Math.max(3, Math.round(fs / 5));
  return (
    <g transform={`translate(${24} ${22})`} shapeRendering="crispEdges" style={{ pointerEvents: "none" }}>
      <rect x={-px} y={-px} width={w + px * 2} height={h + px * 2} fill="#14142b" />
      <rect x={0} y={0} width={w} height={h} fill="#2fa356" />
      <rect x={0} y={0} width={w} height={px} fill="#4fd47a" />
      <rect x={px} y={px * 1.4} width={h - px * 2.8} height={h - px * 2.8} fill="#ffd23d" />
      <rect x={px * 1.8} y={px * 2.2} width={h - px * 4.6} height={h - px * 4.6} fill="#c8921a" />
      <text x={h * 1.02} y={h / 2 + fs * 0.34} fontFamily={FONT} fontWeight={900} fontSize={fs} fill="#ffffff" letterSpacing="1">{BRAND}</text>
    </g>
  );
}

function ProgressBar({ width, height, progress }) {
  const h = Math.max(7, height * 0.007);
  return (
    <g style={{ pointerEvents: "none" }}>
      <rect x={0} y={height - h} width={width} height={h} fill="#10142e" opacity={0.55} />
      <rect x={0} y={height - h} width={width * clamp01(progress)} height={h} fill="#3fe08a" />
    </g>
  );
}

function EndStamp({ width, height, p }) {
  // p: 0..1 pop-in progress over the final ~0.9s of the last shot.
  if (p <= 0) return null;
  const scale = 1.5 - 0.5 * Math.min(1, p * 1.6);
  const fs = (height > width ? 52 : 42) * (height / 1280) + 16;
  const w = fs * 6.6, h = fs * 1.9, b = Math.max(4, fs * 0.14);
  return (
    <g opacity={Math.min(1, p * 2.2)} transform={`translate(${width / 2} ${height * 0.3}) rotate(-4) scale(${scale})`}
      shapeRendering="crispEdges" style={{ pointerEvents: "none" }}>
      <rect x={-w / 2 - b} y={-h / 2 - b} width={w + b * 2} height={h + b * 2} fill="#14142b" />
      <rect x={-w / 2} y={-h / 2} width={w} height={h} fill="#2fa356" />
      <rect x={-w / 2} y={-h / 2} width={w} height={b} fill="#4fd47a" />
      <text x={0} y={fs * 0.36} textAnchor="middle" fontFamily={FONT} fontWeight={900} fontSize={fs} fill="#ffffff" letterSpacing="2">LEVEL UP</text>
    </g>
  );
}

/**
 * Full-frame SVG for one shot.
 * shot: validated shot (+ start/duration), localT: seconds into the shot,
 * totalT: seconds into the video, progress: 0..1 through the video,
 * isFirst/isLast, hookLines/hookAccent for the opening title,
 * overlays: false renders backdrop+characters only (crossfades/proofs).
 */
export function ChibiScene({
  shot = {}, localT = 0, totalT = 0, seed = 1, shotIndex = 0, format = "short",
  width = 720, height = 1280, progress = 0, isFirst = false, isLast = false,
  hookLines = [], hookAccent = "#ff5a4e", overlays = true, opacity = 1,
}) {
  const duration = Math.max(0.5, shot.duration || shot.durationEst || 3);
  const p = clamp01(localT / duration);
  const cam = cameraFor(shot, p, format);
  const cx = width / 2, cy = height * 0.56;
  const vertical = height > width;
  const night = shot.timeOfDay === "night";
  const hookActive = isFirst && totalT < HOOK_SECONDS && hookLines.length > 0;
  // Entrance settle (skipped on the hook shot so frame 1 already sells it).
  const enter = isFirst ? 1 : easeInOut(clamp01(localT / 0.24));
  const characters = [...(shot.characters || [])]
    .map((character, i) => ({ character, i }))
    .sort((a, b) => (a.character.z ?? 0) - (b.character.z ?? 0));
  const feetBase = height * (vertical ? 0.885 : 0.9);
  const endP = isLast ? clamp01((localT - (duration - 0.95)) / 0.45) : 0;

  const frame = (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} opacity={opacity}
      style={{ display: "block", backgroundColor: shot.image ? "transparent" : "#101736", position: "relative" }}>
      <defs>
        <radialGradient id={`vig-${shotIndex}-${width}x${height}`} cx="50%" cy="42%" r="78%">
          <stop offset="58%" stopColor="#000000" stopOpacity="0" />
          <stop offset="100%" stopColor="#000000" stopOpacity={hookActive ? 0.62 : 0.38} />
        </radialGradient>
        <linearGradient id={`hookshade-${shotIndex}-${width}x${height}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#0a0f2a" stopOpacity="0.88" />
          <stop offset="62%" stopColor="#0a0f2a" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#0a0f2a" stopOpacity="0" />
        </linearGradient>
      </defs>

      <g transform={`translate(${cx + cam.x} ${cy + cam.y}) scale(${cam.scale}) skewX(${cam.skew}) translate(${-cx} ${-cy})`}>
        {!shot.image && (<>
        <Environment closeup={isCloseup(shot)} kind={shot.environment} timeOfDay={shot.timeOfDay} seed={seed}
          shotIndex={shotIndex} t={localT + shotIndex * 7.3} width={width} height={height} mood={shot.mood} />
        <g opacity={enter} transform={`translate(0 ${(1 - enter) * 26})`}>
          {!isCloseup(shot) && characters.map(({ character, i }) => {
            const z = character.z ?? 0;
            const px = Math.min(width - 84, Math.max(84, cx + (character.x || 0) * width * 0.185));
            const feetY = feetBase + z * height * 0.028;
            const scale = (character.scale || 1) * (height / 1280) * (vertical ? 1 : 1.18) * (1 + z * 0.09);
            const cpx = Math.max(6, Math.round(scale * 12 / 2) * 2); // whole-pixel sprite scale (even)
            return (
              <g key={i}>
                <rect x={px - cpx * 6} y={feetY - cpx * 0.5} width={cpx * 12} height={cpx} fill="#000000" opacity={0.3} />
                <g transform={`translate(${px} ${feetY})`}>
                  <PixelCharacter character={character} t={localT} phase={shotIndex * 1.37 + i * 2.11}
                    seed={seed} night={night} px={cpx} />
                </g>
              </g>
            );
          })}
        </g>
        </>)}
        {shot.camera === "cutaway" && (
          <rect x={width * 0.035} y={height * 0.045} width={width * 0.93} height={height * 0.91}
            fill="none" stroke={OUTLINE} strokeWidth={16} opacity={0.9} />
        )}
      </g>

      {shot.mood === "dark" && <rect x={0} y={0} width={width} height={height} fill="#0a0f2a" opacity={0.18} pointerEvents="none" />}

      {overlays && hookActive && (
        <g pointerEvents="none">
          <rect x={0} y={0} width={width} height={height * 0.62} fill={`url(#hookshade-${shotIndex}-${width}x${height})`} />
          <HookTitle lines={hookLines} t={totalT} width={width} height={height} accent={hookAccent} />
        </g>
      )}
      {overlays && endP > 0 && (
        <g pointerEvents="none">
          <rect x={0} y={0} width={width} height={height} fill="#0a0f2a" opacity={0.25 * endP} />
          <EndStamp width={width} height={height} p={endP} />
        </g>
      )}
      {overlays && <BrandPill width={width} height={height} />}
      {overlays && <ProgressBar width={width} height={height} progress={progress} />}
    </svg>
  );
  if (!shot.image) return frame;
  // PixAI artwork with a slow zoom and drift, overlays on top.
  return (
    <div style={{ position: "relative", width, height, overflow: "hidden", opacity }}>
      <Img src={shot.image} style={{ position: "absolute", width: "100%", height: "100%", objectFit: "cover",
        transform: `scale(${1.04 + p * 0.08}) translateX(${(shotIndex % 2 ? 1 : -1) * (p - 0.5) * 2}%)` }} />
      {frame}
    </div>
  );
}
