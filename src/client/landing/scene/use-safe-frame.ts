import { useFrame, type RenderCallback } from "@react-three/fiber";
import { useState } from "react";

/**
 * useFrame, but an error reaches React. Frames run outside of React, so an error in them would only
 * land in the console. Thrown again inside a state update, the FailGuard around the canvas catches it.
 */
export function useSafeFrame(draw: RenderCallback) {
  const [, update] = useState(0);
  useFrame((state, delta) => {
    try {
      draw(state, delta);
    } catch (error) {
      update(() => {
        throw error;
      });
    }
  });
}
