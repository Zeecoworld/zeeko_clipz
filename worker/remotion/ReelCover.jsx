// ReelCover.jsx — Remotion composition, 720x1280 vertical still.
// Facebook Reel / YouTube Shorts cover + poster. Props mirror Thumbnail:
// { thumbnail: {text, emotion, accent}, spec?, title?, role?, seed? }
import React from "react";
import { AbsoluteFill } from "remotion";
import { ReelCoverArt, THUMB_BG } from "./scene/ThumbnailArt.jsx";

export const ReelCover = ({ thumbnail, spec, title = "", role = "saver", seed = 1 }) => {
  const thumb = thumbnail || spec || { text: "WHERE DID IT GO?", emotion: "shocked", accent: "green" };
  return (
    <AbsoluteFill style={{ backgroundColor: THUMB_BG }}>
      <svg width={720} height={1280} viewBox="0 0 720 1280" style={{ display: "block" }}>
        <ReelCoverArt thumbnail={thumb} title={title} role={role} seed={seed} width={720} height={1280} />
      </svg>
    </AbsoluteFill>
  );
};
