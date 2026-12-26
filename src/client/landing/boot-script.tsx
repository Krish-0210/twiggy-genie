"use client";
import { useLayoutEffect } from "react";
import { MOTION_KEY, readMotion, STAGE_MEDIA, STILL_MEDIA, useMotion } from "./motion";
import { OPENING_KEY, OPENING_MARK } from "./opening/phases";

// readMotion() once more as text, because it has to run before the first paint and before React.
// Then the opening: only the first load of a session can play it, at the top of the stage. When the
// browser refuses to remember it, it does not play.
export const BOOT_SCRIPT = `(function () {
  var saved = null;
  try { saved = localStorage.getItem("${MOTION_KEY}"); } catch (blocked) {}
  var chosen = saved === "on" || saved === "off";
  var page = document.documentElement.dataset;
  page.motion = chosen ? saved : matchMedia("${STILL_MEDIA}").matches ? "off" : "on";
  try {
    var first = !sessionStorage.getItem("${OPENING_KEY}");
    sessionStorage.setItem("${OPENING_KEY}", "seen");
    if (first && page.motion === "on" && matchMedia("${STAGE_MEDIA}").matches && !location.hash) {
      page.opening = "waiting";
      performance.mark("${OPENING_MARK}");
    }
  } catch (blocked) {}
})();`;

// Must be the first element of the page: what stands below it is painted with the right motion.
export function BootScript() {
  const motion = useMotion();

  // The inline script runs only when the page is loaded from the server, not when somebody comes from
  // another page of the app. So the attribute is also set here, and it goes when the page is left.
  // On the first run `motion` is not known yet, so the effect asks again.
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.motion = readMotion();
    return () => {
      delete root.dataset.motion;
    };
  }, [motion]);

  // React never runs a script that it makes in the browser, and warns about it. As plain text there is
  // nothing to warn about.
  return (
    <script
      type={typeof window === "undefined" ? "text/javascript" : "text/plain"}
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: BOOT_SCRIPT }}
    />
  );
}
