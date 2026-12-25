// ChibiStory.jsx — Remotion composition for pixel-art money stories (file name kept for pipeline compatibility).
// Props (pipeline contract, worker/run.mjs): { shots: [{...shot, start,
// duration}], format: 'short'|'long', seed, durationSec, audio/hasVoice,
// title, hookText, hookLines?, hookAccent, thumbnail, channel }.
// 720x1280 short / 1280x720 long at 30fps (Root calculateMetadata).
//
// NO burned-in subtitles/captions, ever: a legacy `captions` prop is
// accepted and ignored. The only big text is the staggered hook title
// over the first ~3.2s (Isaac, 2026-12-20).
import React from "react";
import { AbsoluteFill, Audio, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { ChibiScene } from "./scene/ChibiScene.jsx";
import { splitHookLines } from "../engine/spec.mjs";

export function shotAtTime(shots, t) {
  let idx = shots.findIndex(
    (s, i) => t >= (s.start ?? 0) && (i === shots.length - 1 || t < (shots[i + 1].start ?? Infinity)),
  );
  if (idx < 0) idx = t < (shots[0]?.start ?? 0) ? 0 : shots.length - 1;
  return idx;
}

export const ChibiStory = ({
  shots = [], format = "short", seed = 1, durationSec = 0,
  voiceSrc, musicSrc, audio, hasVoice,
  title = "", hookText = "", hookLines = null, hookAccent = "#ff5a4e",
  captions, // legacy prop: intentionally ignored, subtitles are never burned in
}) => {
  const voice = voiceSrc || (audio && hasVoice !== false ? staticFile(audio) : null);
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const t = frame / fps;
  const safeShots = shots.length
    ? shots
    : [{ narration: title, environment: "street", timeOfDay: "night", camera: "push", mood: "tense", characters: [], start: 0, duration: 3 }];
  const idx = shotAtTime(safeShots, t);
  const shot = safeShots[idx];
  const localT = Math.max(0, t - (shot.start ?? 0));
  const total = durationSec > 0
    ? durationSec
    : safeShots.reduce((max, s) => Math.max(max, (s.start ?? 0) + (s.duration || s.durationEst || 3)), 0);
  const lines = Array.isArray(hookLines) && hookLines.length
    ? hookLines.slice(0, 4)
    : splitHookLines(hookText || safeShots[0]?.narration || title);
  // Short crossfade from the previous shot (never over the hook frame).
  const prev = idx > 0 && localT < 0.18 ? safeShots[idx - 1] : null;

  const sceneProps = { seed, format, width, height, hookLines: lines, hookAccent };
  return (
    <AbsoluteFill style={{ backgroundColor: "#101736" }}>
      {prev && (
        <div style={{ position: "absolute", inset: 0 }}>
          <ChibiScene {...sceneProps} shot={prev} shotIndex={idx - 1}
            localT={Math.max(0, (prev.duration || prev.durationEst || 3) - 0.01)}
            totalT={t} progress={total ? t / total : 0} overlays={false}
            opacity={1 - localT / 0.18} />
        </div>
      )}
      <ChibiScene {...sceneProps} shot={shot} shotIndex={idx} localT={localT} totalT={t}
        progress={total ? t / total : 0}
        isFirst={idx === 0} isLast={idx === safeShots.length - 1} />
      {voice ? <Audio src={voice} /> : null}
      {musicSrc ? <Audio src={musicSrc} volume={0.55} /> : null}
    </AbsoluteFill>
  );
};
