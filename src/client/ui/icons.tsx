// All icons, drawn for this app: 24 x 24, 1.75px lines, in the colour of the text around them.
// They are decoration (aria-hidden), so the text or aria-label beside them must say the same.
import type { ReactNode } from "react";

export type IconProps = { size?: number; className?: string };

function Icon({ size = 20, className, children }: IconProps & { children: ReactNode }) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  );
}

// The Twiggy mark: a handi (rice pot) with a curl of steam.
export function HandiIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12.2 4.8c-1.9-1.1 1.5-2-.3-3.7" />
      <path d="M7.3 9.7c.9-1.6 2.6-2.4 4.7-2.4s3.8.8 4.7 2.4" />
      <path d="M5.3 9.7h13.4" />
      <path d="M7 9.7c0 1.3-.6 1.8-1.5 2.7-.9.9-1.4 1.9-1.4 3.1 0 3.3 3.4 5.7 7.9 5.7s7.9-2.4 7.9-5.7c0-1.2-.5-2.2-1.4-3.1-.9-.9-1.5-1.4-1.5-2.7" />
      <path d="M8.7 15v.1M12 15.7v.1M15.3 15v.1" />
    </Icon>
  );
}

export function CheckIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="m5 12.5 4.5 4.5L19 7.5" />
    </Icon>
  );
}

export function CrossIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="m6.5 6.5 11 11m0-11-11 11" />
    </Icon>
  );
}

// Points down. Turn it with CSS for an open section.
export function ChevronIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="m6.5 9.5 5.5 5.5 5.5-5.5" />
    </Icon>
  );
}

export function ArrowRightIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M5 12h14m-5.5-5.5L19 12l-5.5 5.5" />
    </Icon>
  );
}

export function ArrowDownIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 5v14m-5.5-5.5L12 19l5.5-5.5" />
    </Icon>
  );
}

// Send, in the chat box.
export function ArrowUpIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 19V5m-5.5 5.5L12 5l5.5 5.5" />
    </Icon>
  );
}

export function CartIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M3 4.5h2.2l2.3 10.7h10.3l2-7.7H6" />
      <circle cx="9" cy="19" r="1.3" />
      <circle cx="16.5" cy="19" r="1.3" />
    </Icon>
  );
}

export function ReceiptIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M6 3.5h12v17l-2.4-1.7-2.4 1.7-2.4-1.7-2.4 1.7L6 18.8z" />
      <path d="M9.2 8.5h5.6M9.2 12.5h5.6" />
    </Icon>
  );
}

export function ClockIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="8.3" />
      <path d="M12 7.5V12l3 2" />
    </Icon>
  );
}

export function StarIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path
        fill="currentColor"
        d="m12 4 2.4 5.1 5.6.7-4.1 3.8 1.1 5.5L12 16.4l-5 2.7 1.1-5.5L4 9.8l5.6-.7z"
      />
    </Icon>
  );
}

export function PinIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 21c4.3-4.2 6.5-7.7 6.5-10.5a6.5 6.5 0 0 0-13 0c0 2.8 2.2 6.3 6.5 10.5z" />
      <circle cx="12" cy="10.5" r="2.2" />
    </Icon>
  );
}

// "Use my location"
export function LocateIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="5.8" />
      <circle cx="12" cy="12" r="1.2" fill="currentColor" />
      <path d="M12 3v3.2M12 17.8V21M3 12h3.2M17.8 12H21" />
    </Icon>
  );
}

// The sound switch: two notes under one beam, struck through while it is off.
export function SoundOnIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M9 17.5V6.2l10-2v11.3M9 9.4l10-2" />
      <ellipse cx="6.6" cy="17.6" rx="2.4" ry="2" />
      <ellipse cx="16.6" cy="15.6" rx="2.4" ry="2" />
    </Icon>
  );
}

export function SoundOffIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M9 17.5V9m0-2.8 10-2v11.3" />
      <ellipse cx="6.6" cy="17.6" rx="2.4" ry="2" />
      <ellipse cx="16.6" cy="15.6" rx="2.4" ry="2" />
      <path d="m3.5 3.5 17 17" />
    </Icon>
  );
}

// Speak a message, in the chat box.
export function MicIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.8 11.2a6.2 6.2 0 0 0 12.4 0M12 17.4V21M9 21h6" />
    </Icon>
  );
}

export function StopIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="7" y="7" width="10" height="10" rx="1.5" fill="currentColor" />
    </Icon>
  );
}

// Replies read aloud. Off: struck through, like the sound switch.
export function SpeakerOnIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4 9.5v5h3.2l4.8 4v-13l-4.8 4z" />
      <path d="M15.2 9.3a3.8 3.8 0 0 1 0 5.4M17.8 6.7a7.5 7.5 0 0 1 0 10.6" />
    </Icon>
  );
}

export function SpeakerOffIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M8.2 8.7 7.2 9.5H4v5h3.2l4.8 4v-6M12 9.2V5.5l-1.6 1.3" />
      <path d="m3.5 3.5 17 17" />
    </Icon>
  );
}

export function AlertIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 4 3.3 19.2h17.4z" />
      <path d="M12 10v4.2M12 16.9v.1" />
    </Icon>
  );
}

export function InfoIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="8.3" />
      <path d="M12 11.2v4.6M12 8.2v.1" />
    </Icon>
  );
}

export function RefreshIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3L19.5 9" />
      <path d="M19.5 4.5V9H15" />
    </Icon>
  );
}

export function TrashIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l.8 12.5h9.4L17.5 7M10.3 10.8v5M13.7 10.8v5" />
    </Icon>
  );
}

export function LogOutIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M10 4.5H5v15h5M9.5 12H20m-4.2-4.2L20 12l-4.2 4.2" />
    </Icon>
  );
}

export function SpinnerIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 3.7a8.3 8.3 0 1 1-8.3 8.3" />
    </Icon>
  );
}
