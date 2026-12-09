import localFont from "next/font/local";

// Self-hosted (SIL OFL 1.1, see public/fonts/README.md): builds never fetch Google Fonts.

// Crisp institutional FinTech English display & headlines.
export const display = localFont({
  src: [{ path: "../../public/fonts/plusjakartasans/PlusJakartaSans-Variable.ttf", weight: "500 800", style: "normal" }],
  variable: "--font-display-loaded",
  display: "swap",
});

// Razor-sharp English UI, tables, and tabular financial amounts.
export const body = localFont({
  src: [{ path: "../../public/fonts/inter/Inter-Variable.ttf", weight: "400 700", style: "normal" }],
  variable: "--font-body-loaded",
  display: "swap",
});

// Bangla editorial reading & display face.
export const bn = localFont({
  src: [
    { path: "../../public/fonts/tirobangla/TiroBangla-Regular.ttf", weight: "400", style: "normal" },
    { path: "../../public/fonts/tirobangla/TiroBangla-Italic.ttf", weight: "400", style: "italic" },
  ],
  variable: "--font-bn-loaded",
  display: "swap",
});

// Bangla UI face for buttons, badges, inputs, and dense table cells (< 14px).
export const bnUi = localFont({
  src: [
    { path: "../../public/fonts/hindsiliguri/HindSiliguri-Regular.ttf", weight: "400", style: "normal" },
    { path: "../../public/fonts/hindsiliguri/HindSiliguri-Medium.ttf", weight: "500", style: "normal" },
    { path: "../../public/fonts/hindsiliguri/HindSiliguri-SemiBold.ttf", weight: "600", style: "normal" },
    { path: "../../public/fonts/hindsiliguri/HindSiliguri-Bold.ttf", weight: "700", style: "normal" },
  ],
  variable: "--font-bn-ui-loaded",
  display: "swap",
});

// Monospace for wallet addresses, EIP-712 hashes, and ZK commitments.
export const mono = localFont({
  src: [
    { path: "../../public/fonts/ibmplexmono/IBMPlexMono-Regular.ttf", weight: "400", style: "normal" },
    { path: "../../public/fonts/ibmplexmono/IBMPlexMono-Medium.ttf", weight: "500", style: "normal" },
    { path: "../../public/fonts/ibmplexmono/IBMPlexMono-SemiBold.ttf", weight: "600", style: "normal" },
    { path: "../../public/fonts/ibmplexmono/IBMPlexMono-Bold.ttf", weight: "700", style: "normal" },
  ],
  variable: "--font-mono-loaded",
  display: "swap",
});

export const fontVars = [display, body, bn, bnUi, mono].map((f) => f.variable).join(" ");
