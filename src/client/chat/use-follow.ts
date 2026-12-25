// Keeps the newest words in view while a reply comes in, but only when the user is at the end of
// the chat. Who scrolls up to read is left alone and gets a "Jump to latest" button.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Turn } from "./types";

const NEAR_END_PX = 60;

function scrollToEnd() {
  window.scrollTo(0, document.documentElement.scrollHeight);
}

// below: anything under the chat that can grow, such as a notice.
export function useFollow(turns: Turn[], below: unknown) {
  const isFollowing = useRef(true);
  const [isAway, setIsAway] = useState(false);

  useEffect(() => {
    // New text does not scroll the page by itself, so this only runs when somebody scrolls.
    function onScroll() {
      const { scrollHeight, clientHeight } = document.documentElement;
      isFollowing.current = scrollHeight - clientHeight - window.scrollY < NEAR_END_PX;
      setIsAway(!isFollowing.current);
    }
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useLayoutEffect(() => {
    if (isFollowing.current && turns.length > 0) scrollToEnd();
  }, [turns, below]);

  const jumpToEnd = useCallback(() => {
    isFollowing.current = true;
    scrollToEnd();
  }, []);

  return { isAway, jumpToEnd };
}
