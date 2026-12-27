// The empty chat: a hello, what Genie already knows about the user, and a few ways to begin.
import Link from "next/link";
import { formatRupees } from "@/client/format";
import { HandiArt } from "@/client/ui/handi-art";
import { ArrowRightIcon } from "@/client/ui/icons";
import type { Allergen, City, Diet } from "@/server/domain/constants";
import type { UsualDish } from "@/server/services/usual";
import styles from "./starters.module.css";

export type ChatProfile = { name: string; city: City; diet: Diet; allergens: Allergen[]; default_budget: number };

// Any diet, any city and any allergy must be able to use these.
const STARTERS = [
  "Something quick under ₹250",
  "What is good near me tonight?",
  "Something light for dinner",
  "Show me something very spicy",
];

const DIET_WORDS: Record<Diet, string> = {
  veg: "vegetarian dishes",
  jain: "Jain dishes",
  eggetarian: "vegetarian and egg dishes",
  nonveg: "any dish",
};

const ALLERGEN_WORDS: Record<Allergen, string> = {
  dairy: "dairy",
  gluten: "gluten",
  soy: "soy",
  peanut: "peanut",
  tree_nut: "tree nuts",
  egg: "egg",
  shellfish: "shellfish",
};

// "peanut", "peanut or soy", "peanut, soy or egg"
function joinWithOr(words: string[]): string {
  if (words.length < 2) return words.join("");
  return `${words.slice(0, -1).join(", ")} or ${words.at(-1)}`;
}

type StartersProps = {
  profile: ChatProfile;
  // From past orders. Null when none can be ordered now.
  usual: UsualDish | null;
  onPick: (text: string) => void;
};

export function Starters({ profile, usual, onPick }: StartersProps) {
  const { name, city, diet, allergens, default_budget } = profile;
  return (
    <div className={styles.starters}>
      <div className={styles.hello}>
        <HandiArt className={styles.pot} />
        <div>
          <h2>What are you hungry for, {name.trim().split(/\s+/)[0]}?</h2>
          <p className={styles.known}>
            Genie looks for <strong>{DIET_WORDS[diet]}</strong>
            {allergens.length > 0 && (
              <>
                {" "}
                without <strong>{joinWithOr(allergens.map((allergen) => ALLERGEN_WORDS[allergen]))}</strong>
              </>
            )}{" "}
            in <strong>{city}</strong>, and tells you when an order goes above{" "}
            <strong className="numbers">{formatRupees(default_budget)}</strong>.{" "}
            <Link href="/profile">Change this</Link>
          </p>
        </div>
      </div>

      <div>
        <p id="starters" className={styles.label}>
          Not sure yet? Begin with one of these
        </p>
        {/* They only fill the box, so the user can change the words before sending. */}
        <ul aria-labelledby="starters" className={styles.list}>
          {usual && (
            <li>
              <button type="button" onClick={() => onPick(`I want 1 ${usual.dish} from ${usual.restaurant}`)}>
                {usual.times > 1 ? "Your usual" : "Order again"}: {usual.dish} from {usual.restaurant}
                <ArrowRightIcon />
              </button>
            </li>
          )}
          {STARTERS.map((text) => (
            <li key={text}>
              <button type="button" onClick={() => onPick(text)}>
                {text}
                <ArrowRightIcon />
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
