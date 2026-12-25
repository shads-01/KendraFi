import type { Metadata } from "next";
import { SiteFooter } from "@/components/SiteFooter";
import { fontVars } from "./fonts";
import "./globals.css";

export const metadata: Metadata = {
  title: "KendraFi | Peer-Backed Working Capital Protocol",
  description:
    "Zero-Trust Multi-Agent Cooperative Risk and Programmable B2B Escrow Protocol for Bangladesh SME working capital — International AI Builders Congress 2026",
  icons: {
    icon: [
      { url: "/brand/favicon.svg", type: "image/svg+xml" },
      { url: "/favicon.png", type: "image/png" },
    ],
  },
};

const THEME_INIT_SCRIPT = `(() => {
  try {
    var t = localStorage.getItem('kf-theme');
    var valid = ['flag', 'paper'];
    if (t && valid.indexOf(t) !== -1) {
      document.documentElement.setAttribute('data-theme', t);
    } else {
      document.documentElement.setAttribute('data-theme', 'flag');
    }
  } catch (e) {
    document.documentElement.setAttribute('data-theme', 'flag');
  }
})();`;

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="bn" data-theme="flag" className={fontVars} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body
        className="min-h-screen flex flex-col bg-[var(--kf-bg)] text-[var(--kf-ink)] font-sans antialiased selection:bg-[var(--kf-act)] selection:text-[var(--kf-on-accent)]"
        suppressHydrationWarning
      >
        <div className="flex-1 flex flex-col">{children}</div>
        <SiteFooter />
      </body>
    </html>
  );
}
