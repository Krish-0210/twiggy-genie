"use client";
import { useRef } from "react";
import { Brighten } from "../text/brighten";
import { SplitWords } from "../text/split-words";
import { useReveal } from "../text/use-reveal";
import styles from "./apps.module.css";
import { useThread } from "./apps.thread";

// The 8 tools at /mcp, in the order in which an order happens.
const TOOLS = [
  { step: "Find", names: ["search_restaurants", "get_menu"] },
  { step: "Choose", names: ["add_to_cart", "view_cart"] },
  { step: "Order", names: ["preview_order", "place_order"] },
  { step: "After", names: ["track_order", "cancel_order"] },
];

const SPARKS = [0, 1, 2, 3, 4, 5]; // the head of the thread and its tail

// The same rules for other assistants: the MCP server and its tools.
export function Apps() {
  const section = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useReveal(section);
  useThread(list);

  return (
    <section ref={section} id="apps" className={styles.apps}>
      <div className={styles.appsText}>
        <h2>
          <SplitWords text="Already talk to another assistant?" />
        </h2>
        <p>
          <Brighten text="Order from Claude, Cursor or any MCP app. Connect it to Twiggy with your own token, and it gets the same 8 tools that Genie uses." />
        </p>
        <p>
          <Brighten text="The same rules come with them. Your diet and allergens are enforced, going over budget is a warning, and no order goes through without a preview first." />
        </p>
      </div>
      <div>
        <div ref={list} className={styles.route} data-lift>
          <dl className={styles.tools}>
            {TOOLS.map(({ step, names }) => (
              <div key={step}>
                <dt>{step}</dt>
                {names.map((name) => (
                  <dd key={name} data-tool>
                    <span className={styles.node} data-node aria-hidden="true" />
                    <span className={styles.name}>{name}</span>
                  </dd>
                ))}
              </div>
            ))}
          </dl>
          <div className={styles.thread} data-thread aria-hidden="true" />
          {SPARKS.map((spark) => (
            <span key={spark} className={styles.spark} data-spark aria-hidden="true" />
          ))}
        </div>
        <p className={styles.address} data-lift>
          MCP server at <code>/mcp</code>, with the header <code>Authorization: Bearer &lt;your token&gt;</code>
        </p>
      </div>
    </section>
  );
}
