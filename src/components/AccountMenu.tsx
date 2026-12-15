"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/Icons";
import { getAuthBrowserClient } from "@/lib/supabase-auth-browser";
import { COMMUNITIES } from "@/lib/shop-onboarding";
import type { UiLang } from "@/data/kendraData";

export type AppNotification = { id: string; text: string; at: number; read: boolean };

type Profile = {
  account: { email: string; name: string | null; role: string; organization: string };
  shop: {
    status: string;
    shopName: string;
    community: string;
    shopAddress: string;
    reviewNote: string | null;
    createdAt: string;
  } | null;
};

const BTN =
  "relative inline-flex items-center justify-center min-h-[40px] min-w-[40px] rounded-full border border-[var(--kf-line)] bg-[var(--kf-surface-2)] text-[var(--kf-ink)] hover:border-[var(--kf-peer)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--kf-peer)]";
const PANEL =
  "absolute right-0 top-[calc(100%+8px)] z-50 w-[320px] max-w-[90vw] rounded-[14px] border border-[var(--kf-line)] bg-[var(--kf-surface)] p-4 text-[var(--kf-ink)] shadow-xl";

/** Open/close a popover; closes on outside click and Escape. */
function usePopover() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return { open, setOpen, ref };
}

const STATUS_TEXT: Record<string, { en: string; bn: string; tone: string }> = {
  PENDING_REVIEW: { en: "Verification pending", bn: "যাচাই চলছে", tone: "var(--kf-warn, #B7791F)" },
  APPROVED: { en: "Verified shop", bn: "যাচাইকৃত দোকান", tone: "var(--kf-good)" },
  REJECTED: { en: "Documents not accepted", bn: "ডকুমেন্ট গ্রহণ করা হয়নি", tone: "var(--kf-accent-ink)" },
  SUSPENDED: { en: "Shop suspended", bn: "দোকান স্থগিত", tone: "var(--kf-accent-ink)" },
};

function initials(name: string | null | undefined, email: string) {
  const source = (name ?? "").trim() || email.split("@")[0];
  const parts = source.split(/[\s._-]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}

export function NotificationBell({
  items,
  lang,
  onOpen,
}: {
  items: AppNotification[];
  lang: UiLang;
  onOpen: () => void;
}) {
  const { open, setOpen, ref } = usePopover();
  const unread = items.filter((n) => !n.read).length;
  const isBn = lang === "bn";
  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        className={BTN}
        aria-label={`Notifications${unread ? ` (${unread} unread)` : ""}`}
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
          if (!open) onOpen();
        }}
      >
        <Icon name="bell" size={18} />
        {unread > 0 && (
          <span className="absolute -right-1 -top-1 min-w-[18px] rounded-full bg-[var(--kf-accent)] px-1 text-center text-[12px] font-bold leading-[18px] text-white">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>
      {open && (
        <div className={PANEL} role="dialog" aria-label="Notifications">
          <p className="mb-2 text-sm font-extrabold">{isBn ? "নোটিফিকেশন" : "Notifications"}</p>
          {items.length === 0 ? (
            <p className="text-xs text-[var(--kf-mute)]">{isBn ? "এখনো কিছু নেই।" : "Nothing yet."}</p>
          ) : (
            <ul className="max-h-[360px] space-y-2 overflow-y-auto" data-lenis-prevent>
              {items.map((n) => (
                <li key={n.id} className="rounded-[10px] border border-[var(--kf-line)] bg-[var(--kf-surface-2)] px-3 py-2">
                  <p className="text-[13px] leading-snug">{n.text}</p>
                  <p className="mt-1 text-[12px] text-[var(--kf-mute)] kf-tabular">
                    {new Date(n.at).toLocaleString(isBn ? "bn-BD" : "en-GB")}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

export function AccountMenu({ lang }: { lang: UiLang }) {
  const { open, setOpen, ref } = usePopover();
  const [email, setEmail] = useState<string | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const isBn = lang === "bn";

  useEffect(() => {
    const supabase = getAuthBrowserClient();
    supabase.auth.getSession().then(({ data }) => setEmail(data.session?.user.email ?? null));
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => setEmail(session?.user.email ?? null));
    return () => sub.subscription.unsubscribe();
  }, []);

  // Re-read on every open so the menu never shows a stale account (e.g. after a re-link or approval).
  useEffect(() => {
    if (!email) return setProfile(null);
    fetch("/api/shop/profile", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => setProfile(body))
      .catch(() => setProfile(null));
  }, [email, open]);

  if (!email) {
    return (
      <div className="flex items-center gap-2 pl-2 border-l border-[var(--kf-line)] shrink-0">
        <a href="/login" className="inline-flex items-center min-h-[40px] px-2 text-[13px] font-medium text-[var(--kf-mute)] hover:text-[var(--kf-ink)]">
          {isBn ? "লগ ইন" : "Log in"}
        </a>
        <a
          href="/signup"
          className="inline-flex items-center min-h-[40px] rounded-[8px] border border-[var(--kf-line)] bg-[var(--kf-surface-2)] px-3 text-[13px] font-semibold text-[var(--kf-ink)] hover:border-[var(--kf-peer)]"
        >
          {isBn ? "নিবন্ধন" : "Sign up"}
        </a>
      </div>
    );
  }

  const account = profile?.account;
  const shop = profile?.shop;
  const status = shop ? STATUS_TEXT[shop.status] : null;
  const community = shop ? COMMUNITIES.find((c) => c.id === shop.community) : null;
  const rows: [string, string][] = [
    [isBn ? "ইমেইল" : "Email", email],
    [isBn ? "প্রতিষ্ঠান" : "Organization", account?.organization ?? "—"],
    [isBn ? "ভূমিকা" : "Role", account?.role ?? "—"],
    ...(shop
      ? ([
          [isBn ? "দোকান" : "Shop", shop.shopName],
          [isBn ? "কমিউনিটি" : "Community", community ? (isBn ? community.bn : community.en) : shop.community],
          [isBn ? "ঠিকানা" : "Address", shop.shopAddress],
          [isBn ? "নিবন্ধন" : "Registered", new Date(shop.createdAt).toLocaleDateString(isBn ? "bn-BD" : "en-GB")],
        ] as [string, string][])
      : []),
  ];

  async function signOut() {
    await fetch("/api/auth/logout", { method: "POST" });
    window.location.href = "/";
  }

  return (
    <div ref={ref} className="relative shrink-0 pl-2 border-l border-[var(--kf-line)]">
      <button
        type="button"
        className={`${BTN} font-extrabold text-[13px]`}
        aria-label="Your profile"
        aria-expanded={open}
        title={email}
        onClick={() => setOpen(!open)}
      >
        {initials(account?.name, email)}
      </button>
      {open && (
        <div className={PANEL} role="dialog" aria-label="Profile">
          <div className="flex items-center gap-3">
            <span className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-[var(--kf-surface-2)] text-sm font-extrabold">
              {initials(account?.name, email)}
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-extrabold">{account?.name || email.split("@")[0]}</p>
              {status ? (
                <p className="text-[12px] font-semibold" style={{ color: status.tone }}>
                  {isBn ? status.bn : status.en}
                </p>
              ) : (
                <p className="text-[12px] text-[var(--kf-mute)]">{isBn ? "দোকানের প্রোফাইল নেই" : "No shop profile"}</p>
              )}
            </div>
          </div>
          <dl className="mt-3 space-y-1.5 text-[13px]">
            {rows.map(([k, v]) => (
              <div key={k} className="flex justify-between gap-3">
                <dt className="text-[var(--kf-mute)]">{k}</dt>
                <dd className="truncate text-right font-semibold" title={v}>{v}</dd>
              </div>
            ))}
          </dl>
          {shop?.reviewNote && (
            <p className="mt-2 rounded-[8px] bg-[var(--kf-surface-2)] px-2 py-1.5 text-[12px]">
              {isBn ? "যাচাইকারীর নোট" : "Reviewer note"}: {shop.reviewNote}
            </p>
          )}
          <a
            href={`/profile?lang=${lang}`}
            className="kf-btn kf-btn--primary mt-4 w-full justify-center text-[13px]"
            data-testid="open-profile"
          >
            {isBn ? "প্রোফাইল ও ওয়ালেট" : "Profile & wallet"}
          </a>
          <div className="mt-2 flex gap-2">
            <a href="/team" className="kf-btn kf-btn--secondary flex-1 justify-center text-[13px]">
              {isBn ? "দল" : "Team"}
            </a>
            <button type="button" onClick={signOut} className="kf-btn kf-btn--secondary flex-1 justify-center text-[13px]">
              {isBn ? "সাইন আউট" : "Sign out"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
