"use client";
import { useLayoutEffect } from "react";
import { MOTION_KEY, readMotion, STAGE_MEDIA, STILL_MEDIA, useMotion } from "./motion";
import { OPENING_MARK } from "./opening/phases";

// readMotion() once more as text, because it has to run before the first paint and before React.
// Then the opening. It plays on every load from the server, at the top of the stage. An address with a #
// part goes to its section instead, without an opening.
// "manual": the browser does not go back to the old place after a reload, so the page starts at the top.
// opening/page-top.ts gives this back after the load.
// The mark says since when somebody sees the page: a tab can be opened in the background.
export const BOOT_SCRIPT = `(function () {
  var saved = null;
  try { saved = localStorage.getItem("${MOTION_KEY}"); } catch (blocked) {}
  var chosen = saved === "on" || saved === "off";
  var page = document.documentElement.dataset;
  page.motion = chosen ? saved : matchMedia("${STILL_MEDIA}").matches ? "off" : "on";
  if (location.hash) return;
  history.scrollRestoration = "manual";
  if (page.motion !== "on" || !matchMedia("${STAGE_MEDIA}").matches) return;
  page.opening = "waiting";
  function seen() {
    performance.mark("${OPENING_MARK}");
    page.openingSafety = page.openingSafety || "on";
  }
  if (document.hidden) document.addEventListener("visibilitychange", seen, { once: true });
  else seen();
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
