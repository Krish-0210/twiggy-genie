import type { Metadata } from "next";
import { Bricolage_Grotesque, Instrument_Serif } from "next/font/google";
import Link from "next/link";
import { LandingHeader } from "@/client/landing/landing-header";
import { Magnetic } from "@/client/landing/magnetic";
import { Stage } from "@/client/landing/stage";
import { LinkButton } from "@/client/ui/button";
import styles from "./landing.module.css";

// The heading font once more, with its cut for very large text (opsz) and its narrow letters (wdth).
const display = Bricolage_Grotesque({ subsets: ["latin"], axes: ["opsz", "wdth"], variable: "--font-display" });
const accent = Instrument_Serif({ subsets: ["latin"], weight: "400", style: "italic", variable: "--font-accent" });

export const metadata: Metadata = {
  title: { absolute: "Twiggy Genie: dinner, granted" },
  description:
    "Order food by asking for it. Genie finds the dish, checks your diet, allergens and budget, and orders nothing until you say yes.",
};

// The 8 tools at /mcp, in the order in which an order happens.
const TOOLS = [
  { step: "Find", names: ["search_restaurants", "get_menu"] },
  { step: "Choose", names: ["add_to_cart", "view_cart"] },
  { step: "Order", names: ["preview_order", "place_order"] },
  { step: "After", names: ["track_order", "cancel_order"] },
];

// The start page. It is static and reads no cookie, so it is the same for everybody.
export default function HomePage() {
  return (
    <div className={`${styles.page} ${display.variable} ${accent.variable}`} data-landing>
      <a href="#how" className={styles.skipLink}>
        Skip to how it works
      </a>
      <LandingHeader />
      <main>
        <Stage
          headline={
            <h1 className={styles.headline}>
              Dinner, <em>granted.</em>
            </h1>
          }
        />
        <Apps />
        <Closing />
      </main>
    </div>
  );
}

function Apps() {
  return (
    <section id="apps" className={styles.apps}>
      <div className={styles.appsText}>
        <h2>Already talk to another assistant?</h2>
        <p>
          Order from Claude, Cursor or any MCP app. Connect it to Twiggy with your own token, and it gets the same 8 tools
          that Genie uses.
        </p>
        <p>
          The same rules come with them. Your diet and allergens are enforced, going over budget is a warning, and no order
          goes through without a preview first.
        </p>
      </div>
      <div className={styles.toolsArea}>
        <dl className={styles.tools}>
          {TOOLS.map(({ step, names }) => (
            <div key={step}>
              <dt>{step}</dt>
              {names.map((name) => (
                <dd key={name}>{name}</dd>
              ))}
            </div>
          ))}
        </dl>
        <p className={styles.address}>
          MCP server at <code>/mcp</code>, with the header <code>Authorization: Bearer &lt;your token&gt;</code>
        </p>
      </div>
    </section>
  );
}

function Closing() {
  return (
    <section className={styles.closing}>
      <h2>Hungry?</h2>
      <div className={styles.closingText}>
        <p>Tell Genie what you feel like. You can still change your mind until you say yes.</p>
        <Magnetic>
          <LinkButton href="/chat">Ask Genie</LinkButton>
        </Magnetic>
        <p>
          New here? <Link href="/signup">Create your account</Link>
        </p>
      </div>
    </section>
  );
}
