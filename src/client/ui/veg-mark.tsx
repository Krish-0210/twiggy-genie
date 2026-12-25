import type { VegType } from "@/server/domain/constants";
import styles from "./marks.module.css";

const LABELS: Record<VegType, string> = { veg: "Veg", egg: "Contains egg", nonveg: "Non-veg" };

// The usual food label in India: a square with a green dot for veg. The shape inside also
// differs, so it does not depend on seeing colours. showLabel writes the word next to it.
export function VegMark({ type, showLabel = false }: { type: VegType; showLabel?: boolean }) {
  return (
    <span className={styles.group}>
      <svg aria-hidden="true" className={styles[type]} width={14} height={14} viewBox="0 0 14 14">
        <rect x="0.75" y="0.75" width="12.5" height="12.5" rx="2" fill="none" stroke="currentColor" strokeWidth="1.5" />
        {type === "nonveg" ? (
          <path d="M7 3.6 10.6 10H3.4z" fill="currentColor" />
        ) : (
          <circle cx="7" cy="7" r="3.2" fill="currentColor" />
        )}
      </svg>
      <span className={showLabel ? undefined : "visually-hidden"}>{LABELS[type]}</span>
    </span>
  );
}
