import type { Metadata } from "next";
import { Bricolage_Grotesque, Instrument_Serif } from "next/font/google";
import { BootScript } from "@/client/landing/boot-script";
import { CursorGlow } from "@/client/landing/cursor-glow";
import { LandingHeader } from "@/client/landing/landing-header";
import { Opening } from "@/client/landing/opening/opening";
import { MovingRows } from "@/client/landing/rows/moving-rows";
import { Apps } from "@/client/landing/sections/apps";
import { Closing } from "@/client/landing/sections/closing";
import { Footer } from "@/client/landing/sections/footer";
import { Stage } from "@/client/landing/stage";
import { SplitWords } from "@/client/landing/text/split-words";
import styles from "./landing.module.css";

// The heading font once more, with its cut for very large text (opsz) and its narrow letters (wdth).
const display = Bricolage_Grotesque({ subsets: ["latin"], axes: ["opsz", "wdth"], variable: "--font-display" });
const accent = Instrument_Serif({ subsets: ["latin"], weight: "400", style: "italic", variable: "--font-accent" });

export const metadata: Metadata = {
  title: { absolute: "Twiggy Genie: dinner, granted" },
  description:
    "Order food by asking for it. Genie finds the dish, checks your diet, allergens and budget, and orders nothing until you say yes.",
};

// The start page. It is static and reads no cookie, so it is the same for everybody.
export default function HomePage() {
  return (
    <div className={`${styles.page} ${display.variable} ${accent.variable}`} data-landing>
      <BootScript />
      <Opening />
      <a href="#how" className={styles.skipLink}>
        Skip to how it works
      </a>
      <LandingHeader />
      <main>
        <Stage
          headline={
            <h1 className={styles.headline}>
              <SplitWords text="Dinner, granted." accent="granted." />
            </h1>
          }
        />
        <MovingRows />
        <Apps />
        <Closing />
      </main>
      <Footer />
      <CursorGlow />
    </div>
  );
}
