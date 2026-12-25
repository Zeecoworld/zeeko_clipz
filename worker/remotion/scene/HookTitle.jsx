// HookTitle.jsx — the big staggered hook title over the first ~3.2s.
// This replaces burned-in captions entirely: narration is voice-only, and
// the only big text in a video is this opening hook (Isaac, 2026-12-20).
// Lines pop in one by one (white / yellow / cyan, last line red, matching
// the approved sample), hold, then fade out together.
import React from "react";
import { FONT, clamp01, easeOut } from "./theme.js";

export const HOOK_SECONDS = 3.2;
const LINE_COLORS = ["#ffffff", "#ffd23d", "#7fd4e8", "#ff5a4e"];

/**
 * SVG group. Props: lines (<=4, from spec hookLines / splitHookLines),
 * t = seconds since video start, width/height = frame size.
 */
export function HookTitle({ lines = [], t = 0, width = 720, height = 1280, accent = "#ff5a4e" }) {
  const safe = (Array.isArray(lines) ? lines : []).filter(Boolean).slice(0, 4);
  if (!safe.length || t >= HOOK_SECONDS) return null;
  const vertical = height > width;
  const longest = Math.max(...safe.map((l) => String(l).length), 1);
  // Fit the longest line inside ~92% of the frame width.
  const byWidth = (width - (height > width ? 54 : 66)) / (longest * 0.8);
  const fontSize = Math.max(30, Math.min(vertical ? 76 : 64, byWidth));
  const lineHeight = fontSize * 1.12;
  const x = vertical ? 36 : 48;
  const y0 = vertical ? height * 0.115 : height * 0.16;
  const fadeOut = t > HOOK_SECONDS - 0.35 ? clamp01((HOOK_SECONDS - t) / 0.35) : 1;

  return (
    <g opacity={fadeOut} transform={`rotate(-1.2 ${x} ${y0})`} style={{ pointerEvents: "none" }}>
      {safe.map((line, i) => {
        const start = 0.12 + i * 0.38; // staggered pop-in
        const p = easeOut((t - start) / 0.28);
        if (p <= 0) return null;
        const scale = 0.55 + 0.53 * p - 0.08 * Math.max(0, p - 0.75) * 4 * 0.25;
        const y = y0 + i * lineHeight;
        const isLast = i === safe.length - 1;
        const color = isLast && safe.length > 1 ? accent : LINE_COLORS[i % LINE_COLORS.length];
        return (
          <g key={i} opacity={p} transform={`translate(${x} ${y}) scale(${scale.toFixed(3)}) translate(${-x} ${-y})`}>
            <text
              x={x}
              y={y}
              fontFamily={FONT}
              fontWeight={900}
              fontSize={fontSize}
              letterSpacing="0.5"
              fill={color}
              stroke="#10142e"
              strokeWidth={fontSize * 0.16}
              paintOrder="stroke"
              strokeLinejoin="round"
              style={{ textTransform: "uppercase" }}
            >
              {String(line).toUpperCase()}
            </text>
          </g>
        );
      })}
    </g>
  );
}
