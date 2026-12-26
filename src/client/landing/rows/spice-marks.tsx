// Our two small shapes between the requests, drawn here: a star anise and a cardamom pod.

const PETALS = [0, 45, 90, 135, 180, 225, 270, 315];

export function StarAnise({ className }: { className: string }) {
  return (
    <svg className={className} viewBox="-13 -13 26 26" fill="currentColor">
      {PETALS.map((angle) => (
        <path key={angle} d="M0 -2C4 -5 3 -9 0 -13C-3 -9 -4 -5 0 -2Z" transform={`rotate(${angle})`} />
      ))}
      <circle r="3" />
    </svg>
  );
}

export function CardamomPod({ className }: { className: string }) {
  return (
    <svg className={className} viewBox="-13 -13 26 26" fill="currentColor">
      <g transform="rotate(40)">
        <path d="M0 -13C8 -8 9 6 0 13C-9 6 -8 -8 0 -13Z" />
        {/* the ridges of the pod, in the tone behind it */}
        <path d="M0 -10C4 -4 4 4 0 10M0 -10C-4 -4 -4 4 0 10" fill="none" stroke="var(--scene-4)" strokeWidth="1.2" />
      </g>
    </svg>
  );
}
