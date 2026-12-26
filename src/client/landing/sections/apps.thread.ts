"use client";
import type { RefObject } from "react";
import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useMotion } from "../motion";
import { drawn, pointAt, routeThrough, type Node, type Route } from "./apps.route";

gsap.registerPlugin(useGSAP, ScrollTrigger);

const TAIL_STEP = 9; // px between the head and the dots that follow it

/**
 * Draws the brass thread through the [data-node] points of the list, as far as the list is scrolled,
 * and marks the tools that it has reached with data-reached. With motion off the whole thread is there.
 * Inside the list: [data-thread] holds the pieces, [data-spark] are the head and its tail.
 */
export function useThread(list: RefObject<HTMLElement | null>) {
  const motion = useMotion();

  useGSAP(
    () => {
      const box = list.current!;
      const thread = box.querySelector<HTMLElement>("[data-thread]")!;
      const sparks = [...box.querySelectorAll<HTMLElement>("[data-spark]")];
      const tools = [...box.querySelectorAll<HTMLElement>("[data-tool]")];
      const scrolled = { share: motion === "on" ? 0 : 1 };
      let route: Route = routeThrough([]);

      function draw() {
        const way = scrolled.share * route.length;
        const running = scrolled.share > 0 && scrolled.share < 1;
        route.pieces.forEach((piece, index) => {
          const bar = thread.children[index] as HTMLElement;
          bar.style.transform = `translate(${piece.x}px, ${piece.y}px) rotate(${piece.angle}deg) scaleX(${drawn(piece, way)})`;
        });
        sparks.forEach((spark, index) => {
          const { x, y } = pointAt(route, Math.max(way - index * TAIL_STEP, 0));
          spark.style.transform = `translate(${x}px, ${y}px) scale(${1 - index / (sparks.length + 1)})`;
          spark.style.opacity = running ? String(1 - index / sparks.length) : "0";
        });
        tools.forEach((tool, index) => {
          tool.toggleAttribute("data-reached", scrolled.share > 0 && way >= route.nodes[index] - 0.5);
        });
      }

      // Again after every change of size, because the list may have one or two columns.
      function layOut() {
        route = routeThrough(tools.map((tool) => nodeOf(tool, box)));
        thread.replaceChildren(
          ...route.pieces.map((piece) => {
            const bar = document.createElement("span");
            bar.style.width = `${piece.length}px`;
            return bar;
          }),
        );
        draw();
      }

      const sizes = new ResizeObserver(layOut);
      sizes.observe(box);
      layOut();
      if (motion === "on") {
        gsap.to(scrolled, {
          share: 1,
          ease: "none", // the thread follows the hand
          onUpdate: draw,
          scrollTrigger: { trigger: box, start: "top 68%", end: "bottom 62%", scrub: 0.6 },
        });
      }

      return () => {
        sizes.disconnect();
        thread.replaceChildren();
        sparks.forEach((spark) => spark.removeAttribute("style"));
      };
    },
    { scope: list, dependencies: [motion], revertOnUpdate: true },
  );
}

// Places are read from the layout, not from the screen, so a moving list does not disturb them.
function nodeOf(tool: HTMLElement, list: HTMLElement): Node {
  const node = tool.querySelector<HTMLElement>("[data-node]")!;
  const row = tool.parentElement!;
  const place = (part: HTMLElement) => {
    let x = 0;
    let y = 0;
    for (let one: HTMLElement | null = part; one && one !== list; one = one.offsetParent as HTMLElement | null) {
      x += one.offsetLeft;
      y += one.offsetTop;
    }
    return { x, y };
  };
  const { x, y } = place(node);
  return { x: x + node.offsetWidth / 2, y: y + node.offsetHeight / 2, lane: place(row).y + row.offsetHeight };
}
