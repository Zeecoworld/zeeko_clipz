// Root.jsx — composition registry.
// Composition IDs are kept stable for worker/run.mjs, which selects
// "StickStory" (the video), "Thumbnail" and "ReelCover" by id; the
// video component itself is now ChibiStory, also registered under the
// "ChibiStory" alias for future callers. run.mjs needs no change.
// StickStory/ChibiStory: 720x1280 (short) / 1280x720 (long), 30fps.
// Thumbnail: 1280x720 still. ReelCover: 720x1280 vertical cover still.
import React from "react";
import { Composition } from "remotion";
import { ChibiStory } from "./ChibiStory.jsx";
import { Thumbnail } from "./Thumbnail.jsx";
import { ReelCover } from "./ReelCover.jsx";

const FPS = 30;

const totalSeconds = (shots) =>
  (shots || []).reduce((max, s) => Math.max(max, (s.start ?? 0) + (s.duration || s.durationEst || 3)), 0);

const defaultStoryProps = {
  shots: [
    {
      narration: "You earn 4,000 dollars a month... so why is your account always empty?",
      environment: "kitchen",
      timeOfDay: "night",
      camera: "push",
      mood: "tense",
      characters: [{ role: "spender", emotion: "smug", pose: "hold", x: 0, z: 0, scale: 1, flip: false, prop: "card" }],
      start: 0,
      duration: 4,
    },
    {
      narration: "Small daily buys add up faster than any paycheck.",
      environment: "store",
      timeOfDay: "night",
      camera: "pan",
      mood: "dark",
      characters: [
        { role: "saver", emotion: "worried", pose: "hold", x: -0.9, z: 0, scale: 1, flip: false, prop: "piggy" },
        { role: "advisor", emotion: "worried", pose: "look", x: 0.9, z: 0, scale: 1, flip: true, prop: null },
      ],
      start: 4,
      duration: 4,
    },
  ],
  format: "short",
  seed: 1,
  hookText: "You earn 4,000 dollars a month... so why is your account always empty?",
};

const storyMetadata = ({ props }) => {
  const long = props.format === "long";
  return {
    durationInFrames: Math.max(30, Math.ceil(Math.max(totalSeconds(props.shots), props.durationSec || 0) * FPS)),
    width: long ? 1280 : 720,
    height: long ? 720 : 1280,
    fps: FPS,
  };
};

export const Root = () => (
  <>
    <Composition
      id="StickStory"
      component={ChibiStory}
      width={720}
      height={1280}
      fps={FPS}
      durationInFrames={240}
      defaultProps={defaultStoryProps}
      calculateMetadata={storyMetadata}
    />
    <Composition
      id="ChibiStory"
      component={ChibiStory}
      width={720}
      height={1280}
      fps={FPS}
      durationInFrames={240}
      defaultProps={defaultStoryProps}
      calculateMetadata={storyMetadata}
    />
    <Composition
      id="Thumbnail"
      component={Thumbnail}
      width={1280}
      height={720}
      fps={FPS}
      durationInFrames={30}
      defaultProps={{
        thumbnail: { text: "VANISHED FOREVER", emotion: "shocked", accent: "red" },
        role: "saver",
      }}
    />
    <Composition
      id="ReelCover"
      component={ReelCover}
      width={720}
      height={1280}
      fps={FPS}
      durationInFrames={30}
      defaultProps={{
        thumbnail: { text: "VANISHED FOREVER", emotion: "shocked", accent: "red" },
        role: "saver",
      }}
    />
  </>
);
