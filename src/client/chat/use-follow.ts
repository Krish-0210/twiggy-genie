// Keeps the newest words in view while a reply comes in, but only when the user is at the end of
// the chat. An answer with a long list of dishes is shown from its first line. Who scrolls up to
// read is left alone and gets a "Jump to latest" button.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { shouldFoldDishes } from "./cards/rules";
import type { Turn } from "./types";

const NEAR_END_PX = 60;

function scrollToEnd() {
  window.scrollTo(0, document.documentElement.scrollHeight);
}

// Dishes are read from the top, after the words. Everything else ends with what matters: the newest
// words, or a bill with its buttons.
function startsAtTop(turn: Turn): boolean {
  return turn.status !== "running" && turn.dishes.length > 0 && !shouldFoldDishes(turn);
}

// messages: the element around the list. below: anything under the chat that can grow, such as a notice.
export function useFollow(messages: RefObject<HTMLElement | null>, turns: Turn[], below: unknown) {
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
    const latest = turns.at(-1);
    if (!isFollowing.current || !latest) return;
    // The browser stops at the end of the page, so a short answer is simply shown whole.
    if (startsAtTop(latest)) messages.current?.querySelector("ol > li:last-child")?.scrollIntoView();
    else scrollToEnd();
  }, [messages, turns, below]);

  const jumpToEnd = useCallback(() => {
    isFollowing.current = true;
    scrollToEnd();
  }, []);

  return { isAway, jumpToEnd };
}
