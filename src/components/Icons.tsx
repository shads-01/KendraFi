import React from "react";

export type IconName =
  | "grid"
  | "command"
  | "chart"
  | "shield"
  | "shieldAlert"
  | "users"
  | "store"
  | "arrowRight"
  | "arrowUpRight"
  | "check"
  | "bolt"
  | "lock"
  | "play"
  | "stop"
  | "volume"
  | "chevronDown"
  | "fileText"
  | "cloudRain"
  | "fingerprint"
  | "refresh"
  | "sliders"
  | "menu"
  | "close"
  | "mic"
  // Direct v2 two-tone sprite names
  | "home"
  | "shop"
  | "box"
  | "truck"
  | "taka"
  | "hub"
  | "rings"
  | "calendar"
  | "ledger"
  | "gauge"
  | "alert"
  | "bell"
  | "search"
  | "user"
  | "qr"
  | "clock"
  | "receipt"
  | "pin"
  | "gear"
  | "link"
  | "leaf"
  | "rice"
  | "pharmacy"
  | "hanger"
  | "wheat"
  | "chip"
  | "scan"
  | "blocked"
  | "umbrella"
  | "wave"
  | "signature"
  | "stamp"
  | "key"
  | "vault"
  | "agent"
  | "wallet"
  | "phone"
  | "message"
  | "percent"
  | "trend-down"
  | "globe"
  | "arrow"
  | "chevron"
  | "plus"
  | "external"
  | "sun"
  | "moon";

const SPRITE_ALIAS: Partial<Record<IconName, string>> = {
  grid: "hub",
  command: "ledger",
  shieldAlert: "blocked",
  users: "agent",
  store: "shop",
  arrowRight: "arrow",
  arrowUpRight: "external",
  chevronDown: "chevron",
  cloudRain: "umbrella",
  fingerprint: "signature",
  sliders: "gear",
  fileText: "receipt",
  bolt: "taka",
  volume: "wave",
};

const INLINE_PRIMITIVES: Partial<Record<IconName, React.ReactNode>> = {
  play: <path d="m8.5 6.5 9 5.5-9 5.5V6.5Z" fill="currentColor" stroke="none" />,
  stop: <rect x="7.5" y="7.5" width="9" height="9" rx="1.5" fill="currentColor" stroke="none" />,
  refresh: (
    <>
      <path d="M20 11a8 8 0 0 0-14.4-4.7L4 8" />
      <path d="M4 4v4h4" style={{ stroke: "var(--kf-accent,#E63946)" }} />
      <path d="M4 13a8 8 0 0 0 14.4 4.7L20 16" />
      <path d="M20 20v-4h-4" style={{ stroke: "var(--kf-accent,#E63946)" }} />
    </>
  ),
  mic: (
    <>
      <rect x="9.5" y="3.5" width="5" height="9.5" rx="2.5" />
      <path d="M6.5 10.5a5.5 5.5 0 0 0 11 0M12 16v4.5M9 20.5h6" style={{ stroke: "var(--kf-accent,#E63946)" }} />
    </>
  ),
};

/**
 * Unified two-tone icon system backed by Update Ui-UX /public/sprite.svg.
 * Accent strokes follow --kf-accent across all 5 themes.
 */
export function Icon({
  name,
  size = 18,
  className = "",
}: {
  name: IconName;
  size?: number;
  className?: string;
}) {
  const inline = INLINE_PRIMITIVES[name];
  if (inline) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.85}
        strokeLinecap="round"
        strokeLinejoin="round"
        className={`kf-icon ${className}`}
        aria-hidden="true"
      >
        {inline}
      </svg>
    );
  }

  const spriteId = SPRITE_ALIAS[name] ?? name;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.85}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`kf-icon ${className}`}
      aria-hidden="true"
    >
      <use href={`/sprite.svg#${spriteId}`} />
    </svg>
  );
}
