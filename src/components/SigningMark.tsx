"use client";

import React from "react";

export type SigningVariant = "seal" | "tip" | "tally" | "chain";

interface SigningMarkProps {
  variant?: SigningVariant;
  signed?: number;
  total?: number;
  size?: number;
  className?: string;
  label?: string;
}

function polar(cx: number, cy: number, r: number, deg: number): [number, number] {
  const rad = (deg * Math.PI) / 180;
  return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
}

/**
 * Non-flower guarantee signing indicator with 4 authentic Dhaka shopkeeper metaphors:
 * - seal:  Rubber-stamp perimeter arcs + centered Taka mark (or verified check at 5/5)
 * - tip:   Tipsahi concentric ink thumbprints inked sequentially
 * - tally: Khata ledger tally strokes with 5th diagonal cross stroke
 * - chain: 5-node pentagon syndicate chain linking neighbouring shops clockwise
 */
export function SigningMark({
  variant = "seal",
  signed = 0,
  total = 5,
  size = 84,
  className = "",
  label,
}: SigningMarkProps) {
  const clamped = Math.max(0, Math.min(total, Math.round(signed)));
  const aria = label ?? `${clamped} of ${total} neighbours signed`;

  if (variant === "tip") {
    const height = Math.round(size * (64 / 240));
    return (
      <svg
        viewBox="0 0 240 64"
        width={size}
        height={height}
        role="img"
        aria-label={aria}
        className={`kf-sign kf-sign--tip ${className}`}
      >
        {[0, 1, 2, 3, 4].map((idx) => {
          const cx = 24 + idx * 48;
          const cy = 32;
          const active = idx < clamped;
          return (
            <g
              key={idx}
              stroke={active ? "var(--kf-accent)" : "var(--kf-line)"}
              strokeOpacity={active ? 1 : 0.42}
              strokeDasharray={active ? undefined : "2.4 2.8"}
              strokeWidth={1.9}
              strokeLinecap="round"
              fill="none"
            >
              {[1, 2, 3, 4, 5].map((k) => {
                const rx = 2.6 * k;
                const ry = 3.5 * k;
                const gap = 42 + ((k * 37) % 44);
                const start = (k * 53) % 360;
                const [x0] = polar(cx, cy, rx, start + gap / 2);
                const [x1] = polar(cx, cy, rx, start + 360 - gap / 2);
                const ey0 = cy + ry * Math.sin(((start + gap / 2) * Math.PI) / 180);
                const ey1 = cy + ry * Math.sin(((start + 360 - gap / 2) * Math.PI) / 180);
                return (
                  <path
                    key={k}
                    d={`M${x0.toFixed(1)} ${ey0.toFixed(1)}A${rx.toFixed(1)} ${ry.toFixed(1)} 0 1 1 ${x1.toFixed(1)} ${ey1.toFixed(1)}`}
                  />
                );
              })}
            </g>
          );
        })}
      </svg>
    );
  }

  if (variant === "tally") {
    const xs = [22, 42, 62, 82];
    const height = Math.round(size * (80 / 120));
    return (
      <svg
        viewBox="0 0 120 80"
        width={size}
        height={height}
        role="img"
        aria-label={aria}
        className={`kf-sign kf-sign--tally ${className}`}
      >
        <path
          d="M10 64h100"
          fill="none"
          stroke="var(--kf-line)"
          strokeOpacity={0.55}
          strokeWidth={1.6}
          strokeLinecap="round"
        />
        {xs.map((x, idx) => {
          const active = idx < clamped;
          return (
            <path
              key={x}
              d={`M${x - 2} 20L${x + 2} 58`}
              fill="none"
              stroke={active ? "var(--kf-accent)" : "var(--kf-line)"}
              strokeOpacity={active ? 1 : 0.6}
              strokeDasharray={active ? undefined : "3 4"}
              strokeWidth={6.5}
              strokeLinecap="round"
            />
          );
        })}
        <path
          d="M14 52L96 26"
          fill="none"
          stroke={clamped >= 5 ? "var(--kf-accent)" : "var(--kf-line)"}
          strokeOpacity={clamped >= 5 ? 1 : 0.6}
          strokeDasharray={clamped >= 5 ? undefined : "3 4"}
          strokeWidth={6}
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (variant === "chain") {
    const pts = [0, 1, 2, 3, 4].map((i) => polar(60, 60, 38, -90 + i * 72));
    return (
      <svg
        viewBox="0 0 120 120"
        width={size}
        height={size}
        role="img"
        aria-label={aria}
        className={`kf-sign kf-sign--chain ${className}`}
      >
        <circle
          cx="60"
          cy="60"
          r="38"
          fill="none"
          stroke="var(--kf-line)"
          strokeOpacity={0.55}
          strokeWidth={1.6}
          strokeDasharray="3 5"
        />
        <circle cx="60" cy="60" r="5" fill="var(--kf-ink)" fillOpacity={0.75} />
        {pts.map(([x0, y0], idx) => {
          const [x1, y1] = pts[(idx + 1) % 5];
          const linkActive = idx + 1 < clamped || (clamped >= 5 && idx === 4);
          if (!linkActive) return null;
          return (
            <path
              key={`edge-${idx}`}
              d={`M${x0.toFixed(1)} ${y0.toFixed(1)}L${x1.toFixed(1)} ${y1.toFixed(1)}`}
              fill="none"
              stroke="var(--kf-accent)"
              strokeWidth={3.2}
              strokeLinecap="round"
            />
          );
        })}
        {pts.map(([x, y], idx) => {
          const active = idx < clamped;
          return active ? (
            <g key={`node-${idx}`}>
              <circle cx={x} cy={y} r={9.5} fill="var(--kf-accent)" stroke="var(--kf-surface)" strokeWidth={2} />
              <path
                d={`M${(x - 3.6).toFixed(1)} ${(y + 0.3).toFixed(1)}l2.5 2.5 4.8-5.2`}
                fill="none"
                stroke="#FFFFFF"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </g>
          ) : (
            <circle
              key={`node-${idx}`}
              cx={x}
              cy={y}
              r={8.5}
              fill="var(--kf-surface)"
              stroke="var(--kf-line)"
              strokeWidth={2}
              strokeDasharray="2.5 3"
            />
          );
        })}
      </svg>
    );
  }

  // Default: SealRing (rubber-stamp arc ring + centered ৳ glyph or check when 5/5)
  const r = 42;
  return (
    <svg
      viewBox="0 0 120 120"
      width={size}
      height={size}
      role="img"
      aria-label={aria}
      className={`kf-sign kf-sign--seal ${className}`}
    >
      <circle
        cx="60"
        cy="60"
        r="54"
        fill="none"
        stroke="currentColor"
        strokeOpacity={0.45}
        strokeWidth={1.5}
        strokeDasharray="2.5 4.5"
        strokeLinecap="round"
      />
      <circle cx="60" cy="60" r="24" fill="none" stroke="currentColor" strokeOpacity={0.55} strokeWidth={1.6} />
      {[0, 1, 2, 3, 4].map((idx) => {
        const [x0, y0] = polar(60, 60, r, -90 + idx * 72 + 7);
        const [x1, y1] = polar(60, 60, r, -90 + (idx + 1) * 72 - 7);
        const active = idx < clamped;
        return (
          <path
            key={idx}
            d={`M${x0.toFixed(1)} ${y0.toFixed(1)} A${r} ${r} 0 0 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`}
            fill="none"
            stroke={active ? "var(--kf-accent)" : "var(--kf-line)"}
            strokeOpacity={active ? 1 : 0.55}
            strokeWidth={6.5}
            strokeLinecap="round"
          />
        );
      })}
      {clamped >= total ? (
        <>
          <circle cx="60" cy="60" r="17" fill="var(--kf-accent)" />
          <path
            d="M52.5 60.5l5 5 10.5-11.5"
            fill="none"
            stroke="#FFFFFF"
            strokeWidth={3.2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      ) : (
        <path
          d="M55 50c1.6 0 2.5 1 2.5 2.7v9.5a4.2 4.2 0 0 0 8.2 1.2M53 56.5h11.5"
          fill="none"
          stroke="currentColor"
          strokeWidth={2.6}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </svg>
  );
}
