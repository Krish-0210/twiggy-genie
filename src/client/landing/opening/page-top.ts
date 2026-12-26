import { useEffect, useRef } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";

gsap.registerPlugin(ScrollTrigger);

// After a reload the page starts at the top, and the browser does not go back to the old place. For Back
// inside the app, and for the other pages, the browser keeps its normal way. So the setting is "manual"
// only from the moment the page is left (Chrome looks at what the old page had) until the new one has
// loaded: boot-script.tsx sets it before anything is painted, and it is given back here.
export function usePageTop() {
  const fromBootScript = useRef(false);

  useEffect(() => {
    // ScrollTrigger remembers the setting and writes it again at every refresh, so it has to be told too.
    const giveBack = () => ScrollTrigger.clearScrollMemory("auto");

    let timer = 0;
    // Not in the load event itself: the browser is still busy with this load then.
    const afterLoad = () => {
      timer = window.setTimeout(giveBack);
    };
    // Remembered, because in development React runs every effect twice.
    fromBootScript.current ||= history.scrollRestoration === "manual";
    if (fromBootScript.current) {
      ScrollTrigger.clearScrollMemory("manual");
      if (document.readyState === "complete") afterLoad();
      else window.addEventListener("load", afterLoad, { once: true });
    }

    const onLeave = () => {
      if (!location.hash) history.scrollRestoration = "manual";
    };
    // The browser kept the whole page and shows it again, as it was.
    const onReturn = (event: PageTransitionEvent) => {
      if (event.persisted) giveBack();
    };
    window.addEventListener("pagehide", onLeave);
    window.addEventListener("pageshow", onReturn);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("load", afterLoad);
      window.removeEventListener("pagehide", onLeave);
      window.removeEventListener("pageshow", onReturn);
      giveBack();
    };
  }, []);
}
