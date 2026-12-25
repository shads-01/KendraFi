"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

export interface FooterMeta {
  aprPct?: number | null;
  dscr?: number | null;
  modeLabel?: string | null;
}

const FOOTER_META_EVENT = "kf:footer-meta";
const LANG_SWITCH_EVENT = "kf:lang-switching";

export function emitFooterMeta(meta: FooterMeta) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<FooterMeta>(FOOTER_META_EVENT, { detail: meta }));
}

export function emitLangSwitching(switching: boolean) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<boolean>(LANG_SWITCH_EVENT, { detail: switching }));
}

export function SiteFooter() {
  const [lang, setLang] = useState<"bn" | "en">("bn");
  const [langSwitching, setLangSwitching] = useState(false);
  const [meta, setMeta] = useState<FooterMeta>({});

  useEffect(() => {
    const syncLang = () => {
      setLang(document.documentElement.lang === "en" ? "en" : "bn");
    };
    syncLang();

    const observer = new MutationObserver(syncLang);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["lang"],
    });

    const onFooterMeta = (event: Event) => {
      const custom = event as CustomEvent<FooterMeta>;
      setMeta(custom.detail ?? {});
    };
    const onLangSwitching = (event: Event) => {
      const custom = event as CustomEvent<boolean>;
      setLangSwitching(Boolean(custom.detail));
    };

    window.addEventListener(FOOTER_META_EVENT, onFooterMeta);
    window.addEventListener(LANG_SWITCH_EVENT, onLangSwitching);
    return () => {
      observer.disconnect();
      window.removeEventListener(FOOTER_META_EVENT, onFooterMeta);
      window.removeEventListener(LANG_SWITCH_EVENT, onLangSwitching);
    };
  }, []);

  const isBn = lang === "bn";
  const aprText = meta.aprPct != null ? `${meta.aprPct.toFixed(2)}% APR` : "12.50% APR";

  return (
    <footer className="kf-footer" data-lang-switching={langSwitching ? "true" : "false"}>
      <div className="kf-pat-kantha" aria-hidden="true" />
      <div className="kf-footer-inner">
        <div className="kf-footer-grid">
          <div className="kf-footer-brand">
            <div className="kf-footer-brand-row">
              <svg width="24" height="32" className="shrink-0" aria-hidden="true">
                <use href="/sprites/kendrafi-sprite-motifs.svg#m-lantern" />
              </svg>
              <span className="kf-brand-text">
                <strong>
                  Kendra<span>Fi</span>
                </strong>
                <span className="kf-brand-divider" aria-hidden="true" />
                <small className="kf-bn">কেন্দ্রফাই</small>
              </span>
            </div>
            <p className="kf-footer-desc">
              {isBn
                ? "বাংলাদেশের ক্ষুদ্র ব্যবসায়ীদের জন্য প্রতিবেশী-সমর্থিত মজুত ঋণ ও সরাসরি সরবরাহকারী পেমেন্ট।"
                : "Peer-backed inventory credit & direct supplier settlement for small shopkeepers in Bangladesh."}
            </p>
            <span className="kf-footer-badge">
              {isBn
                ? "টেস্ট লেজার · মূল্যহীন টেস্ট BDTc · জিরো LLM ম্যাথ"
                : "Test ledger · Valueless test BDTc · Zero LLM math"}
            </span>
          </div>

          <div className="kf-footer-col">
            <h2 className="kf-footer-heading">{isBn ? "নেভিগেশন" : "Explore"}</h2>
            <nav aria-label="Footer navigation" className="kf-footer-links">
              <Link href="/">{isBn ? "সংক্ষেপ" : "Overview"}</Link>
              <Link href="/login">{isBn ? "লগ ইন" : "Log in"}</Link>
              <Link href="/signup">{isBn ? "দোকান নিবন্ধন" : "Register shop"}</Link>
              <Link href="/profile">{isBn ? "প্রোফাইল ও ওয়ালেট" : "Profile & wallet"}</Link>
              <Link href="/team">{isBn ? "টিম" : "Team"}</Link>
            </nav>
          </div>

          <div className="kf-footer-col">
            <h2 className="kf-footer-heading">{isBn ? "প্রোটোকল ও মানদণ্ড" : "Protocol"}</h2>
            <div className="kf-footer-pills kf-tabular">
              <span className="kf-footer-pill">{aprText}</span>
              {typeof meta.dscr === "number" && (
                <span className="kf-footer-pill">
                  {meta.dscr.toFixed(2)}× {isBn ? "ক্যাশ-ফ্লো অনুপাত" : "cash-flow ratio"}
                </span>
              )}
              {meta.modeLabel ? (
                <span className="kf-footer-pill">{meta.modeLabel}</span>
              ) : (
                <span className="kf-footer-pill">EN · বাংলা</span>
              )}
            </div>
            <p className="kf-footer-note">
              {isBn
                ? "ইন্টারন্যাশনাল এআই বিল্ডার্স কংগ্রেস ২০২৬ · ফিনস্ফিয়ার এআই · ঢাকা"
                : "International AI Builders Congress 2026 · FinSphere AI · Dhaka"}
            </p>
          </div>
        </div>

        <div className="kf-footer-bottom">
          <span>
            {isBn
              ? "© ২০২৬ কেন্দ্রফাই · সমবায় এসএমই মূলধন প্রোটোকল"
              : "© 2026 KendraFi · Cooperative SME Working Capital Protocol"}
          </span>
          <span>
            {isBn
              ? "বাংলাদেশ ব্যাংক এফই সার্কুলার ২৪/২০২২ অনুযায়ী টেস্ট পরিবেশ"
              : "Test environment · Bangladesh Bank FE Circular 24/2022 compliant"}
          </span>
        </div>
      </div>
    </footer>
  );
}
