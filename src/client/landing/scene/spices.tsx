import type { ReactNode } from "react";
import type { Layout, Pose } from "../poses";
import type { Quality } from "./materials";

/** What the spices need to know in a frame. Lengths are in the units of the pot: it is POT_HEIGHT high. */
export type SpiceScene = {
  pose: Pose;
  progress: number; // of the stage, 0..1
  layout: Layout;
  view: { halfWidth: number; halfHeight: number }; // half the screen
};

type Props = {
  quality: Quality;
  readScene: () => SpiceScene | null; // null before the first frame
};

// The spices around the pot. The middle of the pot is 0, 0, 0 and y points up. Still empty.
export const Spices: (props: Props) => ReactNode = () => null;
