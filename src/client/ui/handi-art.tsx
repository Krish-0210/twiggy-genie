// A clay handi with a brass rim, its lid a little open so the steam can leave.
// Drawn for this app; the colours come from the theme.
import styles from "./handi-art.module.css";

const HAMMER_MARKS = [96, 118, 140, 162, 184, 206, 228];

export function HandiArt({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" className={className} viewBox="20 0 284 300" fill="none">
      <ellipse className={styles.shadow} cx="162" cy="278" rx="112" ry="11" />

      {/* Steam: one thread that widens into a slow curl */}
      <g className={styles.steam} strokeLinecap="round">
        <path strokeWidth="2.5" d="M198 118C214 100 222 88 208 70C194 52 160 56 158 36C156 18 182 8 196 20C208 31 197 46 184 40" />
        <path strokeWidth="1.25" d="M210 116C236 96 238 74 224 60" />
      </g>

      {/* Lid, tipped open */}
      <g transform="rotate(-7 100 128)">
        <path className={styles.lid} d="M98 128C104 100 130 90 162 90S220 100 226 128Z" />
        <path className={styles.shine} d="M116 116C126 104 140 100 154 99" />
        <rect className={styles.brass} x="92" y="125" width="140" height="8" rx="4" />
        <path className={styles.lid} d="M150 91C150 85 154 84 154 80H170C170 84 174 85 174 91Z" />
        <circle className={styles.brass} cx="162" cy="74" r="10" />
      </g>

      {/* Ring handles */}
      <circle className={styles.handle} cx="62" cy="190" r="15" />
      <circle className={styles.handle} cx="262" cy="190" r="15" />

      {/* Neck and belly */}
      <path
        className={styles.clay}
        d="M104 146H220C218 156 222 162 234 170C256 184 266 200 266 218C266 254 222 278 162 278S58 254 58 218C58 200 68 184 90 170C102 162 106 156 104 146Z"
      />
      <path className={styles.shade} d="M234 170C256 184 266 200 266 218C266 254 222 278 162 278C214 270 248 248 248 214C248 196 244 182 234 170Z" />
      <path className={styles.shine} d="M82 204C86 192 94 184 106 177" />
      <path className={styles.wheel} d="M77 243C120 258 204 258 247 243M93 256C128 268 196 268 231 256" />

      {/* Rim */}
      <rect className={styles.brass} x="94" y="137" width="136" height="14" rx="7" />

      {/* Hammered band */}
      <path className={styles.band} d="M60 208C110 228 214 228 264 208" />
      {HAMMER_MARKS.map((x) => (
        <circle key={x} className={styles.mark} cx={x} cy={223 - ((x - 162) / 26) ** 2} r="2.5" />
      ))}
    </svg>
  );
}
