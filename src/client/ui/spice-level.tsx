import styles from "./marks.module.css";

const MAX_SPICE = 5;

// Five chillies, filled up to the level (0 to 5).
export function SpiceLevel({ level }: { level: number }) {
  if (level <= 0) return <span className={styles.mild}>Not spicy</span>;
  return (
    <span className={styles.group}>
      <span className={styles.chillies} aria-hidden="true">
        {Array.from({ length: MAX_SPICE }, (_, index) => (
          <Chilli key={index} filled={index < level} />
        ))}
      </span>
      <span className="visually-hidden">
        Spice level {level} of {MAX_SPICE}
      </span>
    </span>
  );
}

function Chilli({ filled }: { filled: boolean }) {
  return (
    <svg className={filled ? styles.hot : styles.cold} width={11} height={16} viewBox="0 0 11 16">
      <path d="M6.5 4.2C6.5 3 7 2 8.2 1.3" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      <path
        d="M3.2 5.6c1.8-1.3 4.4-1.3 6 .1.5 4.3-1.9 7.9-7.5 9.1 1.9-2.7 1.4-6 1.5-9.2z"
        fill={filled ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
    </svg>
  );
}
