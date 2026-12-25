import { useEffect, useState, type RefObject } from "react";

/** True while the element is on the screen and the tab is visible: only then is it worth drawing. */
export function useActive(element: RefObject<HTMLElement | null>): boolean {
  const [active, setActive] = useState(false);

  useEffect(() => {
    if (!element.current) return;
    let onScreen = false;
    const update = () => setActive(onScreen && !document.hidden);
    const observer = new IntersectionObserver((entries) => {
      onScreen = entries[entries.length - 1].isIntersecting;
      update();
    });
    observer.observe(element.current);
    document.addEventListener("visibilitychange", update);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", update);
    };
  }, [element]);

  return active;
}
