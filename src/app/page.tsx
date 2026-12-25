"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { emitFooterMeta, emitLangSwitching } from "@/components/SiteFooter";
import { CommandCenterScreen } from "@/components/CommandCenterScreen";
import { Icon, type IconName } from "@/components/Icons";
import { HistoryScreen } from "@/components/HistoryScreen";
import { GuaranteesScreen } from "@/components/GuaranteesScreen";
import { DefaultsScreen } from "@/components/DefaultsScreen";
import { KendraScreen } from "@/components/KendraScreen";
import { BiddingHistoryScreen } from "@/components/BiddingHistoryScreen";
import { OverviewScreen } from "@/components/OverviewScreen";
import { BacktestScreen } from "@/components/BacktestScreen";
import { AccountMenu, NotificationBell, type AppNotification } from "@/components/AccountMenu";
import {
  type CustomLoanPayload,
  type LiveAppealResult,
  type LiveChainReceipt,
  type LiveLedgerSummary,
  type ScenarioId,
  type UiLang,
  type ViewId,
  type WorkspacePage,
  WORKSPACE_PAGES,
} from "@/data/kendraData";
import {
  parseExecutionResult,
  toLiveChainReceipt,
  withoutEvidence,
} from "@/lib/execution-result";
import {
  intentFields,
  parseNetworkState,
  parseQuote,
  type SignedQuote,
  type NetworkState,
} from "@/lib/receipt-view";
import { chainModeLabel, statusText } from "@/components/ScenarioStatus";
import { DURABLE_STATES, type DurableState, type FacilityLedger } from "@/types";
import { getAuthBrowserClient } from "@/lib/supabase-auth-browser";
import { SigningMark } from "@/components/SigningMark";
import SmoothScroll from "@/components/SmoothScroll";
import { ThemeSwitcher } from "@/components/ThemeSwitcher";

const VIEW_INDEX: Record<ViewId, number> = {
  dashboard: 0,
  workspace: 1,
  request: 1,
  backing: 2,
  safety: 3,
  repayment: 4,
  guarantees: 5,
  kendra: 6,
  defaults: 7,
  bids: 8,
  history: 9,
  risk: 10,
};

type NavPage = { id: ViewId; icon: IconName; en: string; bn: string };

/** Signed-out navigation, as before sign-in existed: overview, the whole workspace on one page, the risk study. */
const GUEST_PAGES: NavPage[] = [
  { id: "dashboard", icon: "grid", en: "Overview", bn: "সংক্ষেপ" },
  { id: "workspace", icon: "bolt", en: "Workspace", bn: "ওয়ার্কস্পেস" },
  { id: "risk", icon: "chart", en: "Risk Study", bn: "ঝুঁকি সমীক্ষা" },
];

/** Signed-in navigation: one page per loan-journey step, plus history. */
const PAGES: NavPage[] = [
  { id: "dashboard", icon: "grid", en: "Dashboard", bn: "ড্যাশবোর্ড" },
  { id: "request", icon: "taka", en: "Request money", bn: "টাকা চাই" },
  { id: "backing", icon: "users", en: "Peer backing", bn: "জামিন" },
  { id: "safety", icon: "shield", en: "Safety & payment", bn: "নিরাপত্তা ও পেমেন্ট" },
  { id: "repayment", icon: "calendar", en: "Repayment", bn: "কিস্তি" },
  { id: "guarantees", icon: "rings", en: "Guarantees", bn: "জামিনের অনুরোধ" },
  { id: "kendra", icon: "hub", en: "Kendra", bn: "কেন্দ্র" },
  { id: "defaults", icon: "alert", en: "Defaults", bn: "খেলাপি" },
  { id: "bids", icon: "receipt", en: "Bidding history", bn: "দর কষাকষি" },
  { id: "history", icon: "ledger", en: "History", bn: "ইতিহাস" },
];
const HISTORY_KEY = "kendrafi:facility-history";
const isWorkspacePage = (v: ViewId): v is WorkspacePage | "workspace" =>
  v === "workspace" || (WORKSPACE_PAGES as readonly string[]).includes(v);
const NOTIFICATIONS_KEY = "kendrafi:notifications";

// Remembers only the facility id + request mode so a reload can re-read the
// server ledger. No evidence fields are cached client-side.
const LAST_FACILITY_KEY = "kf.lastFacility";

interface LastFacility {
  facilityId: string;
  isCustom: boolean;
  customText?: string;
  borrowerAgentId?: string;
}

/**
 * Receipt for a request that produced no execution evidence at all
 * (network failure or an unparsable payload). It records the error and claims
 * no chain, proof, or approval state.
 */
const asDurableState = (value: unknown): DurableState | null =>
  typeof value === "string" && (DURABLE_STATES as readonly string[]).includes(value)
    ? (value as DurableState)
    : null;

/** Receipt rehydrated from the server ledger after a reload; no cached evidence. */
const fromLedger = (facilityId: string, ledger: FacilityLedger): LiveChainReceipt => ({
  ...withoutEvidence(""),
  facilityId,
  status: asDurableState(ledger.status) ?? "INSUFFICIENT_EVIDENCE",
  principalBdt: ledger.principal_bdt ?? 0,
  grossRepaymentBdt: ledger.gross_repayment_bdt ?? 0,
  ledger,
  error: undefined,
  chainError: null,
});

export default function HomePage() {
  const [view, setView] = useState<ViewId>("dashboard");
  const [signedIn, setSignedIn] = useState(false);
  // Guarantee requests waiting for this shop's answer; re-read on every page change so the nav count stays current.
  const [guaranteesWaiting, setGuaranteesWaiting] = useState(0);
  // ADR-0008: the neighbour-bid request open on Peer backing, and how many need this shop's bid or signature.
  const [activeLoanRequestId, setActiveLoanRequestId] = useState<string | null>(null);
  const [biddingWaiting, setBiddingWaiting] = useState(0);
  // Signed out, every journey step lives on the one Workspace page.
  const stepView = (v: ViewId): ViewId => (!signedIn && isWorkspacePage(v) ? "workspace" : v);
  const [navDirection, setNavDirection] = useState<"forward" | "backward">("forward");
  const [scenario, setScenario] = useState<ScenarioId>("valid");
  const [lang, setLang] = useState<UiLang>("bn");
  const [langSwitching, setLangSwitching] = useState<boolean>(false);
  const langTimerRef = useRef<number | null>(null);
  const langSwapTimerRef = useRef<number | null>(null);
  const navRef = useRef<HTMLElement | null>(null);
  const [navIndicator, setNavIndicator] = useState<{ left: number; width: number; ready: boolean }>({
    left: 0,
    width: 0,
    ready: false,
  });
  const [executionStep, setExecutionStep] = useState<number>(0);
  const [repaidSweep, setRepaidSweep] = useState<boolean>(false);
  const [isSweeping, setIsSweeping] = useState<boolean>(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [toast, setToast] = useState<string>("");
  const [liveReceipts, setLiveReceipts] = useState<Partial<Record<ScenarioId, LiveChainReceipt>>>({});
  const [customReceipt, setCustomReceipt] = useState<LiveChainReceipt | undefined>(undefined);
  const [isCustomActive, setIsCustomActive] = useState<boolean>(false);
  const [appealsByFacility, setAppealsByFacility] = useState<Record<string, LiveAppealResult>>({});
  const [shopStatus, setShopStatus] = useState<string | null>(null);
  const [ownShop, setOwnShop] = useState<{ shopName: string; community: string; shopAddress: string } | null>(null);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [network, setNetwork] = useState<NetworkState>(() => parseNetworkState(null));
  const [pendingQuote, setPendingQuote] = useState<{ input: CustomLoanPayload; signed: SignedQuote } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  // Network parameters (APR, MDR, agent mandates) come from the server, never from constants.
  useEffect(() => {
    let cancelled = false;
    void fetch("/api/kendra/state")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data) setNetwork(parseNetworkState(data));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (langSwapTimerRef.current !== null) window.clearTimeout(langSwapTimerRef.current);
      if (langTimerRef.current !== null) window.clearTimeout(langTimerRef.current);
      emitLangSwitching(false);
    };
  }, []);

  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav) return;

    const measure = () => {
      const active = nav.querySelector<HTMLButtonElement>('[aria-current="page"]');
      if (!active || active.offsetWidth === 0) {
        setNavIndicator((prev) => (prev.ready ? { ...prev, ready: false } : prev));
        return;
      }
      const next = { left: active.offsetLeft, width: active.offsetWidth, ready: true };
      setNavIndicator((prev) =>
        prev.left === next.left && prev.width === next.width && prev.ready === next.ready
          ? prev
          : next,
      );
    };

    measure();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    ro?.observe(nav);
    window.addEventListener("resize", measure);
    let cancelled = false;
    void document.fonts?.ready.then(() => {
      if (!cancelled) measure();
    });

    return () => {
      cancelled = true;
      ro?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [view, lang, signedIn, biddingWaiting, guaranteesWaiting]);

  const handleLanguageChange = (next: UiLang) => {
    if (next === lang) return;
    if (langSwapTimerRef.current !== null) {
      window.clearTimeout(langSwapTimerRef.current);
      langSwapTimerRef.current = null;
    }
    if (langTimerRef.current !== null) {
      window.clearTimeout(langTimerRef.current);
      langTimerRef.current = null;
    }
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setLangSwitching(false);
      emitLangSwitching(false);
      setLang(next);
      return;
    }
    setLangSwitching(true);
    emitLangSwitching(true);
    langSwapTimerRef.current = window.setTimeout(() => {
      setLang(next);
      langSwapTimerRef.current = null;
    }, 85);
    langTimerRef.current = window.setTimeout(() => {
      setLangSwitching(false);
      emitLangSwitching(false);
      langTimerRef.current = null;
    }, 125);
  };

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(""), 3800);
    return () => window.clearTimeout(id);
  }, [toast]);

  // Reload rehydration: re-read the server ledger for the remembered facility.
  // Nothing is trusted from storage except the facility id + request mode.
  useEffect(() => {
    let raw: string | null = null;
    try {
      raw = window.localStorage.getItem(LAST_FACILITY_KEY);
    } catch {
      return;
    }
    if (!raw) return;
    let saved: LastFacility;
    try {
      saved = JSON.parse(raw) as LastFacility;
    } catch {
      return;
    }
    if (!saved?.facilityId) return;
    let cancelled = false;
    void (async () => {
      const [ledger, appeal] = await Promise.all([
        loadLedger(saved.facilityId),
        (async () => {
          try {
            const res = await fetch(
              `/api/kendra/appeal?facility_id=${encodeURIComponent(saved.facilityId)}`,
            );
            if (!res.ok) return null;
            const data = (await res.json()) as { appeals?: LiveAppealResult[] };
            return data.appeals?.[0] ?? null;
          } catch {
            return null;
          }
        })(),
      ]);
      if (cancelled || !ledger) return;
      if (saved.isCustom) {
        setIsCustomActive(true);
        setCustomReceipt({
          ...fromLedger(saved.facilityId, ledger),
          isCustomLive: true,
          customText: saved.customText,
          borrowerAgentId: saved.borrowerAgentId,
        });
      } else {
        setLiveReceipts((prev) => ({ ...prev, valid: fromLedger(saved.facilityId, ledger) }));
      }
      if (appeal) {
        setAppealsByFacility((prev) => ({ ...prev, [saved.facilityId]: appeal }));
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Every toast is also kept in the notification inbox (this browser), newest first.
  // shortcut: notifications are client-side; move to a server inbox when guarantors need cross-device alerts.
  useEffect(() => {
    try {
      setNotifications(JSON.parse(window.localStorage.getItem(NOTIFICATIONS_KEY) ?? "[]") as AppNotification[]);
    } catch {
      // Corrupt or unavailable storage: start with an empty inbox.
    }
  }, []);
  const pushNotification = (text: string) =>
    setNotifications((prev) => {
      const next = [{ id: `${Date.now()}-${prev.length}`, text, at: Date.now(), read: false }, ...prev].slice(0, 50);
      try {
        window.localStorage.setItem(NOTIFICATIONS_KEY, JSON.stringify(next));
      } catch {
        // Storage can be unavailable (private mode); the inbox still works for this visit.
      }
      return next;
    });
  // Server inbox (e.g. "your guarantee was called"): read for a signed-in shop, polled, merged with the local toasts.
  const [serverNotes, setServerNotes] = useState<{ id: string; titleEn: string; titleBn: string; bodyEn: string; bodyBn: string; read: boolean; at: string }[]>([]);
  useEffect(() => {
    if (!ownShop) return setServerNotes([]);
    const pull = () =>
      fetch("/api/notifications", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null))
        .then((j) => { if (j?.items) setServerNotes(j.items); }).catch(() => undefined);
    void pull();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void pull(); }, 30_000);
    return () => window.clearInterval(timer);
  }, [ownShop]);
  const inbox: AppNotification[] = [
    ...serverNotes.map((n) => ({
      id: `srv-${n.id}`,
      text: lang === "bn" ? `${n.titleBn} — ${n.bodyBn}` : `${n.titleEn} — ${n.bodyEn}`,
      at: Date.parse(n.at),
      read: n.read,
    })),
    ...notifications,
  ].sort((a, b) => b.at - a.at);
  const markNotificationsRead = () => {
    if (serverNotes.some((n) => !n.read)) {
      setServerNotes((prev) => prev.map((n) => ({ ...n, read: true })));
      void fetch("/api/notifications", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "read_all" }) }).catch(() => undefined);
    }
    setNotifications((prev) => {
      const next = prev.map((n) => ({ ...n, read: true }));
      try {
        window.localStorage.setItem(NOTIFICATIONS_KEY, JSON.stringify(next));
      } catch {
        // see pushNotification
      }
      return next;
    });
  };
  useEffect(() => {
    if (toast) pushNotification(toast);
  }, [toast]);

  // A signed-in shop owner's verification status gates borrowing (see src/lib/shop-gate.ts).
  useEffect(() => {
    getAuthBrowserClient()
      .auth.getSession()
      .then(({ data }) => {
        if (!data.session) return;
        setSignedIn(true);
        setView((v) => (v === "workspace" ? "request" : v));
        fetch("/api/shop/profile")
          .then((r) => (r.ok ? r.json() : null))
          .then((body) => {
            const status = body?.shop?.status ?? null;
            setShopStatus(status);
            if (body?.shop?.shopName) setOwnShop({ shopName: body.shop.shopName, community: body.shop.community, shopAddress: body.shop.shopAddress ?? "" });
            if (status === "PENDING_REVIEW") pushNotification("Your shop documents are under review · দোকান যাচাই চলছে");
            if (status === "REJECTED") pushNotification("Your shop documents were not accepted · ডকুমেন্ট গ্রহণ করা হয়নি");
          })
          .catch(() => setShopStatus(null));
      });
  }, []);

  useEffect(() => {
    if (!signedIn) return;
    let cancelled = false;
    fetch("/api/guarantees", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((b: { received?: { status: string }[] } | null) => {
        if (!cancelled) setGuaranteesWaiting(b?.received?.filter((g) => g.status === "PENDING").length ?? 0);
      })
      .catch(() => undefined);
    // Requests where this shop's bid or signature is needed (also re-read every minute while bidding runs).
    const readBidding = () =>
      fetch("/api/loan-requests", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((b: { requests?: { needsMyBid: boolean; needsMyConsent: boolean }[] } | null) => {
          if (!cancelled) setBiddingWaiting(b?.requests?.filter((x) => x.needsMyBid || x.needsMyConsent).length ?? 0);
        })
        .catch(() => undefined);
    void readBidding();
    const timer = window.setInterval(readBidding, 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [signedIn, view]);

  const persistFacility = (receipt: LiveChainReceipt, isCustom: boolean) => {
    if (!receipt.facilityId) return;
    const payload: LastFacility = {
      facilityId: receipt.facilityId,
      isCustom,
      customText: receipt.customText,
      borrowerAgentId: receipt.borrowerAgentId,
    };
    try {
      window.localStorage.setItem(LAST_FACILITY_KEY, JSON.stringify(payload));
      // shortcut: history is the facilities run from this browser; list them per org server-side once facilities carry an org id.
      const past = JSON.parse(window.localStorage.getItem(HISTORY_KEY) ?? "[]") as string[];
      const next = [receipt.facilityId, ...past.filter((id) => id !== receipt.facilityId)].slice(0, 30);
      window.localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
    } catch {
      // Storage can be unavailable (private mode); the session still works.
    }
  };

  const handleNavigate = (target: ViewId) => {
    const next = stepView(target);
    if (next !== view) {
      const dir = VIEW_INDEX[next] >= VIEW_INDEX[view] ? "forward" : "backward";
      setNavDirection(dir);
      setView(next);
    }
    setMobileMenuOpen(false);
    if (typeof window !== "undefined") {
      const lenis = (window as unknown as { __lenis?: { scrollTo: (target: number, opts?: { immediate?: boolean }) => void; resize: () => void } }).__lenis;
      if (lenis) {
        lenis.scrollTo(0, { immediate: true });
        lenis.resize();
      } else {
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    }
  };

  const runChoreographedScenario = async (target: ScenarioId) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++requestSeqRef.current;
    setPendingQuote(null);
    setIsCustomActive(false);
    setScenario(target);
    if (target !== "valid") {
      setRepaidSweep(false);
    } else {
      setRepaidSweep(false);
    }
    setIsSweeping(false);
    if (!isWorkspacePage(view)) {
      setNavDirection("forward");
      setView(stepView("request"));
    }
    setMobileMenuOpen(false);

    const scenarioApiMap: Record<ScenarioId, string> = {
      valid: "SCENARIO_A_VALID",
      blocked: "SCENARIO_B_REDTEAM",
      wash: "SCENARIO_C_SYBIL_WASH",
    };

    // Busy flag only: the rail shows real stages once the server's evidence lands.
    setExecutionStep(1);

    let receipt: LiveChainReceipt | null = null;
    try {
      const res = await fetch("/api/kendra/execute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scenario: scenarioApiMap[target] }),
        signal: controller.signal,
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) {
        const errMsg =
          data?.error?.message ||
          (typeof data?.error === "string" ? data.error : null) ||
          `HTTP ${res.status} calling /api/kendra/execute`;
        receipt = withoutEvidence(errMsg);
      } else {
        try {
          receipt = { ...toLiveChainReceipt(parseExecutionResult(data)), ...intentFields(data) };
        } catch (error) {
          receipt = withoutEvidence(
            error instanceof Error ? error.message : "Unreadable execution result",
          );
        }
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      receipt = withoutEvidence(
        err instanceof Error ? err.message : "Network error connecting to KendraFi API",
      );
    }

    if (seq !== requestSeqRef.current) return;
    if (receipt) {
      const finalized = receipt;
      setLiveReceipts((prev) => ({ ...prev, [target]: finalized }));
      persistFacility(finalized, false);
      setToast(
        finalized.status === "INSUFFICIENT_EVIDENCE"
          ? `No execution evidence: ${finalized.error ?? "unreadable response"}`
          : finalized.error
            ? `Execution failed: ${finalized.error}`
            : `${finalized.facilityId}: ${statusText(finalized, lang)}`,
      );
    }
    setExecutionStep(0);
  };

  /**
   * Step 1: ask for a quote. A clean quote waits for the owner's hold-to-sign; a held request is
   * recorded through /execute (it stops before negotiation and commits no money) so it can be appealed.
   */
  const requestQuote = async (input: CustomLoanPayload) => {
    if (executionStep > 0) return;
    setPendingQuote(null);
    setExecutionStep(1);
    let data: unknown = null;
    let ok = false;
    try {
      const res = await fetch("/api/kendra/quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          input.invoiceId
            ? { invoice_id: input.invoiceId, supplier_id: input.supplierId, amount_bdt: input.amountBdt,
                tenor_days: input.tenorDays, ...(input.note ? { note: input.note } : {}),
                ...(input.documentIds?.length ? { document_ids: input.documentIds } : {}) }
            : { custom_text: input.customText, borrower_agent_id: input.borrowerAgentId },
        ),
      });
      ok = res.ok;
      data = await res.json().catch(() => null);
      // A shop's request text is composed on the server from its invoice; a held request is recorded with it.
      const composed = (data as { request_text?: unknown } | null)?.request_text;
      if (typeof composed === "string") input = { ...input, customText: composed };
    } catch {
      ok = false;
    }
    setExecutionStep(0);
    const signed = ok ? parseQuote(data) : null;
    if (signed) {
      setPendingQuote({ input, signed });
      setView(stepView("request")); // the quote card lives with the request
      return;
    }
    if (!ok) {
      const err = (data as { error?: unknown } | null)?.error;
      setToast(
        err === "SHOP_VERIFICATION_PENDING"
          ? "Your shop is still under review · দোকান যাচাই চলছে"
          : err === "SHOP_VERIFICATION_REJECTED"
            ? "Your shop documents were not accepted · ডকুমেন্ট গ্রহণ করা হয়নি"
            : err === "SALES_HISTORY_REQUIRED"
              ? "Add your sales history first · আগে বিক্রির হিসাব দিন"
              : err === "INVOICE_NOT_FOUND"
                ? "Upload the invoice again · রসিদ আবার দিন"
                : err === "DOCUMENT_NOT_FOUND"
                  ? "Upload your documents again · ডকুমেন্ট আবার দিন"
                  : `Quote failed: ${typeof err === "string" ? err : "no response"}`,
      );
      return;
    }
    await runCustomLiveRequest(input);
  };

  /** Step 2: the owner held to sign — execute exactly the quoted terms. */
  const consentToQuote = async () => {
    const pending = pendingQuote;
    if (!pending) return;
    setPendingQuote(null);
    await runCustomLiveRequest(pending.input, {
      quote: pending.signed.quote,
      quote_hash: pending.signed.quoteHash,
    });
  };

  const runCustomLiveRequest = async (
    input: CustomLoanPayload,
    consent?: { quote: Record<string, unknown>; quote_hash: string },
  ) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++requestSeqRef.current;
    setIsCustomActive(true);
    setRepaidSweep(false);
    setIsSweeping(false);
    if (!isWorkspacePage(view)) {
      setNavDirection("forward");
      setView(stepView("request"));
    }
    setMobileMenuOpen(false);

    setExecutionStep(1);

    let receipt: LiveChainReceipt;
    try {
      const res = await fetch("/api/kendra/execute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(consent ? { scenario: "CUSTOM_LIVE", ...consent } : {
          scenario: "CUSTOM_LIVE",
          custom_text: input.customText,
          borrower_agent_id: input.borrowerAgentId,
          ...(input.supplierId ? { supplier_id: input.supplierId } : {}),
          ...(typeof input.amountBdt === "number" && input.amountBdt > 0
            ? { amount_bdt: input.amountBdt }
            : {}),
          ...(typeof input.tenorDays === "number" && input.tenorDays > 0
            ? { tenor_days: input.tenorDays }
            : {}),
        }),
        signal: controller.signal,
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) {
        const errMsg =
          data?.error?.message ||
          (typeof data?.error === "string" ? data.error : null) ||
          `HTTP ${res.status} calling /api/kendra/execute`;
        receipt = { ...withoutEvidence(errMsg), isCustomLive: true, customText: input.customText };
      } else {
        try {
          const fields = intentFields(data);
          receipt = {
            ...toLiveChainReceipt(parseExecutionResult(data)),
            ...fields,
            isCustomLive: true,
            customText: input.customText,
            borrowerAgentId: fields.borrowerAgentId ?? input.borrowerAgentId,
          };
        } catch (error) {
          receipt = {
            ...withoutEvidence(
              error instanceof Error ? error.message : "Unreadable execution result",
            ),
            isCustomLive: true,
            customText: input.customText,
          };
        }
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      receipt = {
        ...withoutEvidence(
          err instanceof Error ? err.message : "Network error calling custom scenario endpoint",
        ),
        isCustomLive: true,
        customText: input.customText,
      };
    }

    if (seq !== requestSeqRef.current) return;
    setCustomReceipt(receipt);
    persistFacility(receipt, true);
    setToast(
      receipt.status === "BLOCKED_ADVERSARIAL" || receipt.status === "SYBIL_WASH_COLLUSION_HOLD"
        ? `Live request stopped: ${receipt.interceptReason || receipt.error || "Safety gate triggered"}`
        : receipt.status === "INSUFFICIENT_EVIDENCE"
          ? `No execution evidence: ${receipt.error ?? "unreadable response"}`
          : `Live request verified · ৳${(receipt.principalBdt ?? 0).toLocaleString()} (DSCR ${(receipt.dscr ?? 0).toFixed(2)}×)`,
    );
    setExecutionStep(0);
  };

  const patchReceiptByFacility = (facilityId: string, patch: Partial<LiveChainReceipt>) => {
    setCustomReceipt((prev) =>
      prev && prev.facilityId === facilityId ? { ...prev, ...patch } : prev,
    );
    setLiveReceipts((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const key of Object.keys(next) as ScenarioId[]) {
        const current = next[key];
        if (current && current.facilityId === facilityId) {
          next[key] = { ...current, ...patch };
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  };

  const loadLedger = async (facilityId: string): Promise<FacilityLedger | null> => {
    try {
      const res = await fetch(`/api/kendra/ledger?facility_id=${encodeURIComponent(facilityId)}`);
      if (!res.ok) return null;
      const data = (await res.json()) as {
        facility?: FacilityLedger;
        ledger?: FacilityLedger;
        facilities?: FacilityLedger[];
      };
      return data.facility ?? data.ledger ?? data.facilities?.[0] ?? null;
    } catch {
      return null;
    }
  };

  const handleRecordMfsInstallment = async (
    provider: "BKASH" | "NAGAD" | "ROCKET",
    amountBdt: number,
  ) => {
    if (isSweeping || executionStep > 0) return;
    const activeTarget = isCustomActive ? customReceipt : liveReceipts[scenario];
    const facilityId = activeTarget?.facilityId;
    const borrowerAgentId =
      activeTarget?.borrowerAgentId ??
      activeTarget?.ledger?.borrower_agent_id ??
      activeTarget?.riskReport?.borrower_id;
    if (!facilityId || !borrowerAgentId) {
      setToast("No facility to service — run an execution first");
      return;
    }
    setIsSweeping(true);
    const txRef = `${provider}-${Date.now().toString(36).toUpperCase()}`;

    try {
      const res = await fetch("/api/kendra/mfs-simulate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider,
          provider_tx_id: txRef,
          facility_id: facilityId,
          borrower_agent_id: borrowerAgentId,
          amount_bdt: amountBdt,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) {
        setToast(data?.error || `MFS sweep error (HTTP ${res.status})`);
      } else {
        const ledger = data.ledger as LiveLedgerSummary | undefined;
        if (ledger) {
          if (isCustomActive) {
            setCustomReceipt((prev) => (prev ? { ...prev, ledger } : prev));
          } else {
            setLiveReceipts((prev) => {
              const cur = prev[scenario];
              return cur ? { ...prev, [scenario]: { ...cur, ledger } } : prev;
            });
          }
          if (ledger.status === "REPAID") {
            setRepaidSweep(true);
          }
          setToast(
            `${provider} receipt (${txRef}) verified · Paid ৳${ledger.paid_bdt.toLocaleString()} / ৳${ledger.gross_repayment_bdt.toLocaleString()}`,
          );
        }
      }
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Network error sending MFS installment");
    } finally {
      setIsSweeping(false);
    }
  };

  /** Reconcile ("check again"), monsoon grace or default sweep on the active facility. */
  const handleFacilityAction = async (action: "reconcile" | "grace" | "default") => {
    if (isSweeping || executionStep > 0) return;
    const facilityId = (isCustomActive ? customReceipt : liveReceipts[scenario])?.facilityId;
    if (!facilityId) {
      setToast("No facility yet — run a request first");
      return;
    }
    setIsSweeping(true);
    try {
      const res = await fetch(`/api/kendra/${action}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ facility_id: facilityId }),
      });
      const data = (await res.json().catch(() => null)) as { error?: unknown } | null;
      if (!res.ok) {
        const msg = typeof data?.error === "string" ? data.error : `HTTP ${res.status}`;
        setToast(
          res.status === 401
            ? "Sign in to act on a facility"
            : `${action === "grace" ? "Monsoon grace" : action === "default" ? "Default sweep" : "Check"} refused: ${msg}`,
        );
        return;
      }
      const ledger = await loadLedger(facilityId);
      const durable = ledger ? asDurableState(ledger.status) : null;
      if (ledger) patchReceiptByFacility(facilityId, { ledger, ...(durable ? { status: durable } : {}) });
      setToast(`${facilityId}: ${ledger?.status ?? "updated"}`);
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Network error");
    } finally {
      setIsSweeping(false);
    }
  };

  const handleSubmitAppeal = async (payload: {
    facilityId: string;
    borrowerAgentId: string;
    blockReason: string;
    appealReason: string;
    evidenceNote: string;
    simulatePeerVote: boolean;
  }) => {
    try {
      let res = await fetch("/api/kendra/appeal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          facility_id: payload.facilityId,
          borrower_agent_id: payload.borrowerAgentId,
          block_reason: payload.blockReason,
          appeal_reason: payload.appealReason,
          evidence_note: payload.evidenceNote,
          simulate_peer_vote: payload.simulatePeerVote,
        }),
      });
      if (res.status === 403 && payload.simulatePeerVote) {
        res = await fetch("/api/kendra/appeal", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            facility_id: payload.facilityId,
            borrower_agent_id: payload.borrowerAgentId,
            block_reason: payload.blockReason,
            appeal_reason: payload.appealReason,
            evidence_note: payload.evidenceNote,
            simulate_peer_vote: false,
          }),
        });
      }
      const data = (await res.json().catch(() => null)) as LiveAppealResult | null;
      if (!res.ok || !data) {
        setToast(`Appeal error (HTTP ${res.status})`);
        return;
      }
      setAppealsByFacility((prev) => ({ ...prev, [payload.facilityId]: data }));
      setToast(
        data.overridable
          ? `Appeal ${data.appeal_id}: ${data.status}`
          : `Appeal ${data.appeal_id}: Security rule cannot be overridden`,
      );
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Network error submitting appeal");
    }
  };

  const handleEndorseAppeal = async (payload: {
    appealId: string;
    facilityId: string;
    guarantorAgentId: string;
    decision?: "ENDORSE" | "REJECT";
  }) => {
    try {
      const res = await fetch("/api/kendra/appeal/endorse", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          appeal_id: payload.appealId,
          guarantor_agent_id: payload.guarantorAgentId,
          decision: payload.decision ?? "ENDORSE",
        }),
      });
      const data = (await res.json().catch(() => null)) as
        | (LiveAppealResult & { error?: { message?: string } | string })
        | null;
      if (!res.ok || !data) {
        const msg =
          (typeof data?.error === "object" ? data.error?.message : data?.error) ||
          `Endorsement error (HTTP ${res.status})`;
        setToast(msg);
        return;
      }
      setAppealsByFacility((prev) => ({
        ...prev,
        [payload.facilityId]: {
          ...prev[payload.facilityId],
          ...data,
          appeal_reason: prev[payload.facilityId]?.appeal_reason ?? "",
          evidence_note: prev[payload.facilityId]?.evidence_note ?? "",
        },
      }));
      setToast(
        `${payload.guarantorAgentId} voted (${data.peer_guarantor_endorsements ?? data.endorsements}/2): ${data.status}`,
      );
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Network error recording peer endorsement");
    }
  };

  const activeReceipt = isCustomActive ? customReceipt : liveReceipts[scenario];
  const activeTone = !activeReceipt
    ? "neutral"
    : ["ACTIVE", "REPAID", "OFFCHAIN_PAID"].includes(activeReceipt.status) &&
        activeReceipt.txMode !== "ONCHAIN_ERROR"
      ? "valid"
      : "danger";
  const headerStatusLabel =
    executionStep > 0
      ? lang === "bn"
        ? "যাচাই চলছে…"
        : "Running checks…"
      : activeReceipt
        ? statusText(activeReceipt, lang)
        : lang === "bn"
          ? "কোনো অনুরোধ চালানো হয়নি"
          : "No request run yet";
  const activeMode = activeReceipt?.txMode;
  const activeDscr = typeof activeReceipt?.dscr === "number" ? activeReceipt.dscr : null;
  const activeModeLabel = activeMode ? chainModeLabel(activeMode) : null;

  useEffect(() => {
    emitFooterMeta({
      aprPct: network.aprPct,
      dscr: activeDscr,
      modeLabel: activeModeLabel,
    });
  }, [network.aprPct, activeDscr, activeModeLabel]);

  useEffect(() => {
    return () => {
      emitFooterMeta({});
    };
  }, []);

  return (
    <div className="kf-shell" data-lang-switching={langSwitching ? "true" : "false"}>
      <SmoothScroll />
      {/* Sovereign Persistent Header */}
      <header className="kf-header">
        <div className="kf-header-inner">
          <div className="kf-brand-cluster">
            <button
              type="button"
              className="kf-mobile-trigger"
              aria-label="Open navigation menu"
              onClick={() => setMobileMenuOpen(true)}
            >
              <Icon name="menu" size={18} />
            </button>

            <button type="button" className="kf-brand" onClick={() => handleNavigate("dashboard")}>
              <span className="kf-brand-mark" aria-hidden="true">
                <SigningMark
                  variant="seal"
                  signed={activeReceipt?.signers.length ?? 0}
                  size={28}
                  label="KendraFi Seal Mark"
                />
              </span>
              <span className="kf-brand-text">
                <strong>
                  Kendra<span>Fi</span>
                </strong>
                <span className="kf-brand-divider" aria-hidden="true" />
                <small className="kf-bn">কেন্দ্রফাই</small>
              </span>
            </button>
          </div>

          {/* Primary 3-View Navigation */}
          <nav
            ref={navRef}
            data-indicator-ready={navIndicator.ready ? "true" : "false"}
            className={`kf-nav ${mobileMenuOpen ? "is-open" : ""}`}
            aria-label="Primary views"
            data-lenis-prevent
          >
            <div className="kf-mobile-nav-head">
              <span>Navigation</span>
              <button
                type="button"
                aria-label="Close navigation menu"
                onClick={() => setMobileMenuOpen(false)}
              >
                <Icon name="close" size={18} />
              </button>
            </div>

            <span
              className="kf-nav-indicator"
              aria-hidden="true"
              style={{
                transform: `translateX(${navIndicator.left}px)`,
                width: `${navIndicator.width}px`,
              }}
            />

            {(signedIn ? PAGES : GUEST_PAGES).map((p) => (
              <button
                key={p.id}
                type="button"
                aria-current={view === p.id ? "page" : undefined}
                className={`kf-nav-tab ${view === p.id ? "is-active" : ""}`}
                onClick={() => handleNavigate(p.id)}
              >
                <Icon name={p.icon} size={16} />
                <span>{lang === "bn" ? p.bn : p.en}</span>
                {p.id === "backing" && biddingWaiting > 0 && (
                  <span className="kf-nav-count kf-tabular" aria-label={`${biddingWaiting} need your bid or signature`}>
                    {biddingWaiting}
                  </span>
                )}
                {p.id === "guarantees" && guaranteesWaiting > 0 && (
                  <span className="kf-nav-count kf-tabular" aria-label={`${guaranteesWaiting} waiting for your answer`}>
                    {guaranteesWaiting}
                  </span>
                )}
              </button>
            ))}
          </nav>

          {/* Live Protocol Status Cluster */}
          <div className="kf-header-status">
            <ThemeSwitcher compact />

            <div
              className="kf-mini-seg kf-lang-seg"
              data-lang={lang}
              role="group"
              aria-label="Interface language"
            >
              <span className="kf-lang-thumb" aria-hidden="true" />
              <button
                type="button"
                aria-pressed={lang === "en"}
                className={lang === "en" ? "is-active" : ""}
                onClick={() => handleLanguageChange("en")}
              >
                EN
              </button>
              <button
                type="button"
                aria-pressed={lang === "bn"}
                className={lang === "bn" ? "is-active" : ""}
                onClick={() => handleLanguageChange("bn")}
              >
                বাং
              </button>
            </div>

            <button
              type="button"
              className={`kf-fsm-pill is-${activeTone} ${executionStep > 0 ? "is-running" : ""
                }`}
              onClick={() => handleNavigate("safety")}
              title="Open safety & payment"
            >
              <span className={`kf-dot kf-dot--${activeTone}`} />
              <span className="kf-fsm-single kf-tabular">{headerStatusLabel}</span>
            </button>

            {/* Subtle, aligned account status */}
            <NotificationBell items={inbox} lang={lang} onOpen={markNotificationsRead} />
            <AccountMenu lang={lang} />
          </div>
        </div>
      </header>

      {mobileMenuOpen && (
        <button
          type="button"
          className="kf-scrim"
          aria-label="Close navigation backdrop"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Active View with Directional Slide & Fade */}
      <div key={view} className={`kf-view-container kf-view-slide-${navDirection}`}>
        {view === "dashboard" && (
          <OverviewScreen
            onNavigate={handleNavigate}
            onLaunchScenario={runChoreographedScenario}
            lang={lang}
            signedIn={!!ownShop}
            onOpenLoan={(id, page) => {
              setActiveLoanRequestId(id);
              handleNavigate(page);
            }}
          />
        )}

        {view === "risk" && <BacktestScreen onNavigate={handleNavigate} lang={lang} />}

        {view === "history" && (
          <HistoryScreen
            lang={lang}
            onOpenLoan={(id, page) => {
              setActiveLoanRequestId(id);
              handleNavigate(page);
            }}
          />
        )}
        {view === "guarantees" && (
          <GuaranteesScreen
            lang={lang}
            onRequestMoney={() => handleNavigate("request")}
            onOpenBidding={(id) => {
              setActiveLoanRequestId(id);
              handleNavigate("backing");
            }}
          />
        )}
        {view === "kendra" && <KendraScreen lang={lang} />}
        {view === "defaults" && (
          <DefaultsScreen
            lang={lang}
            onOpenLoan={(id) => {
              setActiveLoanRequestId(id);
              handleNavigate("repayment");
            }}
          />
        )}
        {view === "bids" && (
          <BiddingHistoryScreen
            lang={lang}
            onRequestMoney={() => handleNavigate("request")}
            onOpenBidding={(id) => {
              setActiveLoanRequestId(id);
              handleNavigate("backing");
            }}
            onOpenSettlement={(id, page) => {
              setActiveLoanRequestId(id);
              handleNavigate(page);
            }}
          />
        )}

        {isWorkspacePage(view) && (
          <CommandCenterScreen
            page={view}
            onNavigatePage={handleNavigate}
            activeLoanRequestId={activeLoanRequestId}
            onSelectLoanRequest={setActiveLoanRequestId}
            onLoanRequestCreated={(id) => {
              setActiveLoanRequestId(id);
              handleNavigate("backing");
            }}
            scenario={scenario}
            lang={lang}
            executionStep={executionStep}
            repaidSweep={repaidSweep}
            isSweeping={isSweeping}
            // A signed-in shop sees only its own requests, never the guided demo scenarios.
            liveReceipt={ownShop ? undefined : liveReceipts[scenario]}
            customReceipt={customReceipt}
            isCustomActive={ownShop ? true : isCustomActive}
            ownShop={ownShop}
            signedIn={signedIn}
            appealsByFacility={appealsByFacility}
            network={network}
            shopStatus={shopStatus}
            onFacilityAction={handleFacilityAction}
            onReplayScenario={() => runChoreographedScenario(scenario)}
            onRunCustomRequest={requestQuote}
            pendingQuote={pendingQuote?.signed ?? null}
            onConsentQuote={consentToQuote}
            onDiscardQuote={() => setPendingQuote(null)}
            onRecordMfsInstallment={handleRecordMfsInstallment}
            onSubmitAppeal={handleSubmitAppeal}
            onEndorseAppeal={handleEndorseAppeal}
          />
        )}

      </div>

      {/* Live Execution Toast */}
      {toast && (
        <div className="kf-toast" role="status" aria-live="polite">
          <span className="kf-toast-icon">
            <Icon name="check" size={14} />
          </span>
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
}
