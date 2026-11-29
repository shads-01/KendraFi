import { Hind_Siliguri, IBM_Plex_Mono, Inter, Plus_Jakarta_Sans, Tiro_Bangla } from "next/font/google";

// Crisp institutional FinTech English display & headlines.
export const display = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["500", "600", "700", "800"],
  variable: "--font-display-loaded",
  display: "swap",
});

// Razor-sharp English UI, tables, and tabular financial amounts.
export const body = Inter({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-body-loaded",
  display: "swap",
});

// Bangla editorial reading & display face.
export const bn = Tiro_Bangla({
  subsets: ["bengali", "latin"],
  weight: "400",
  style: ["normal", "italic"],
  variable: "--font-bn-loaded",
  display: "swap",
});

// Bangla UI face for buttons, badges, inputs, and dense table cells (< 14px).
export const bnUi = Hind_Siliguri({
  subsets: ["bengali", "latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-bn-ui-loaded",
  display: "swap",
});

// Monospace for wallet addresses, EIP-712 hashes, and ZK commitments.
export const mono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-mono-loaded",
  display: "swap",
});

export const fontVars = [display, body, bn, bnUi, mono].map((f) => f.variable).join(" ");
