import type { Config } from "tailwindcss";

const v = (name: string) => `var(--kf-${name})`;

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        kf: {
          bg: v("bg"),
          surface: v("surface"),
          surface2: v("surface-2"),
          ink: v("ink"),
          mute: v("mute"),
          line: v("line"),
          act: v("act"),
          accent: v("accent"),
          accentInk: v("accent-ink"),
          onAccent: v("on-accent"),
          deep: v("deep"),
          good: v("good"),
          gold: v("gold"),
          peer: v("peer"),
          warn: v("warn"),
        },
        canvas: v("bg"),
        "card-white": v("surface"),
        charcoal: v("ink"),
        "body-text": "var(--ink-secondary)",
        "muted-text": v("mute"),
        "border-subtle": v("line"),
        primary: {
          DEFAULT: v("act"),
          hover: "var(--accent-hover)",
          tint: "var(--accent-soft)",
          "tint-border": "var(--accent-border)",
        },
        success: {
          DEFAULT: v("good"),
          tint: "var(--status-valid-bg)",
        },
        attention: {
          DEFAULT: v("accent"),
          tint: "var(--status-danger-bg)",
        },
        info: {
          DEFAULT: v("peer"),
          tint: "var(--status-info-bg)",
        },
      },
      fontFamily: {
        display: ["var(--kf-font-display)"],
        sans: ["var(--kf-font-body)"],
        bn: ["var(--kf-font-bn)"],
        mono: ["var(--kf-font-mono)"],
      },
      borderRadius: {
        hero: v("r-hero"),
        card: v("r-card"),
        stamp: v("r-stamp"),
        pill: v("r-chip"),
      },
      boxShadow: {
        paper: v("shadow-paper"),
        card: "var(--shadow-card)",
        "card-elevated": "var(--shadow-elevated)",
      },
      fontSize: {
        hero: ["var(--kf-t-hero)", { lineHeight: "1.08" }],
      },
    },
  },
  plugins: [],
};

export default config;
