"use client";

import { useEffect, useRef, useState } from "react";
import { BacktestScreen } from "@/components/BacktestScreen";
import { CommandCenterScreen } from "@/components/CommandCenterScreen";
import { Icon } from "@/components/Icons";
import { OverviewScreen } from "@/components/OverviewScreen";
import {
  type CustomLoanPayload,
  type LiveAppealResult,
  type LiveChainReceipt,
  type LiveLedgerSummary,
  type ScenarioId,
  type UiLang,
  type ViewId,
} from "@/data/kendraData";
import {
  parseExecutionResult,
  toLiveChainReceipt,
  withoutEvidence,
} from "@/lib/execution-result";
import {
  intentFields,
  parseEnvironment,
  parseNetworkState,
  parseQuote,
  type EnvironmentInfo,
  type SignedQuote,
  type NetworkState,
} from "@/lib/receipt-view";
import { chainModeLabel, statusText } from "@/components/ScenarioStatus";
import { DURABLE_STATES, type DurableState, type FacilityLedger } from "@/types";
import AuthNav from "@/components/AuthNav";
import { SigningMark } from "@/components/SigningMark";
import SmoothScroll from "@/components/SmoothScroll";
import { ThemeSwitcher } from "@/components/ThemeSwitcher";

const VIEW_INDEX: Record<ViewId, number> = {
  overview: 0,
  command: 1,
  backtest: 2,
};

// Remembers only the facility id + request mode so a reload can re-read the
// server ledger. No evidence fields are cached client-side.
const LAST_FACILITY_KEY = "kf.lastFacility";

interface LastFacility {
  facilityId: string;
  isCustom: boolean;
  customText?: string;
  borrowerAgentId?: string;
  view?: ViewId;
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
  const [view, setView] = useState<ViewId>("overview");
  const [navDirection, setNavDirection] = useState<"forward" | "backward">("forward");
  const [scenario, setScenario] = useState<ScenarioId>("valid");
  const [lang, setLang] = useState<UiLang>("bn");
  const [langSwitching, setLangSwitching] = useState<boolean>(false);
  const langTimerRef = useRef<number | null>(null);
  const [executionStep, setExecutionStep] = useState<number>(0);
  const [repaidSweep, setRepaidSweep] = useState<boolean>(false);
  const [isSweeping, setIsSweeping] = useState<boolean>(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [toast, setToast] = useState<string>("");
  const [liveReceipts, setLiveReceipts] = useState<Partial<Record<ScenarioId, LiveChainReceipt>>>({});
  const [customReceipt, setCustomReceipt] = useState<LiveChainReceipt | undefined>(undefined);
  const [isCustomActive, setIsCustomActive] = useState<boolean>(false);
  const [appealsByFacility, setAppealsByFacility] = useState<Record<string, LiveAppealResult>>({});
  const [network, setNetwork] = useState<NetworkState>(() => parseNetworkState(null));
  const [environment, setEnvironment] = useState<EnvironmentInfo>(() => parseEnvironment(null));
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
    void fetch("/api/kendra/environment")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data) setEnvironment(parseEnvironment(data));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const handleLanguageChange = (next: UiLang) => {
    if (next === lang) return;
    if (langTimerRef.current !== null) window.clearTimeout(langTimerRef.current);
    setLangSwitching(true);
    setLang(next);
    langTimerRef.current = window.setTimeout(() => {
      setLangSwitching(false);
      langTimerRef.current = null;
    }, 130);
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
      if (saved.view) setView(saved.view);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const persistFacility = (receipt: LiveChainReceipt, isCustom: boolean) => {
    if (!receipt.facilityId) return;
    const payload: LastFacility = {
      facilityId: receipt.facilityId,
      isCustom,
      customText: receipt.customText,
      borrowerAgentId: receipt.borrowerAgentId,
      view: "command",
    };
    try {
      window.localStorage.setItem(LAST_FACILITY_KEY, JSON.stringify(payload));
    } catch {
      // Storage can be unavailable (private mode); the session still works.
    }
  };

  const handleNavigate = (next: ViewId) => {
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
    if (next === "command" && !liveReceipts[scenario] && executionStep === 0) {
      void runChoreographedScenario(scenario);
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
    if (view !== "command") {
      setNavDirection(VIEW_INDEX.command >= VIEW_INDEX[view] ? "forward" : "backward");
      setView("command");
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
        body: JSON.stringify({ custom_text: input.customText, borrower_agent_id: input.borrowerAgentId }),
      });
      ok = res.ok;
      data = await res.json().catch(() => null);
    } catch {
      ok = false;
    }
    setExecutionStep(0);
    const signed = ok ? parseQuote(data) : null;
    if (signed) {
      setPendingQuote({ input, signed });
      if (view !== "command") setView("command");
      return;
    }
    if (!ok) {
      const err = (data as { error?: unknown } | null)?.error;
      setToast(`Quote failed: ${typeof err === "string" ? err : "no response"}`);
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
    if (view !== "command") {
      setNavDirection(VIEW_INDEX.command >= VIEW_INDEX[view] ? "forward" : "backward");
      setView("command");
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

  const handleRunRepaySweep = async () => {
    if (isSweeping || executionStep > 0) return;
    const activeTarget = isCustomActive ? customReceipt : liveReceipts[scenario];
    const facilityId = activeTarget?.facilityId;
    if (!facilityId) {
      setToast("No facility to repay — run an execution first");
      return;
    }
    setIsSweeping(true);
    const amountBdt = activeTarget?.grossRepaymentBdt ?? 0;

    try {
      const res = await fetch("/api/kendra/repay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ facility_id: facilityId, amount_bdt: amountBdt }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) {
        const errMsg =
          data?.error?.message ||
          (typeof data?.error === "string" ? data.error : null) ||
          `Repayment failed (HTTP ${res.status})`;
        setToast(errMsg);
      } else {
        const tx = (data.onchain_tx || {}) as Record<string, unknown>;
        const txErr =
          typeof tx.error === "string"
            ? tx.error
            : tx.status === "FAILED"
              ? "On-chain repayment failed"
              : undefined;
        const yieldTotal =
          typeof data.peer_yield_distribution?.total_yield_distributed_bdtc === "number"
            ? data.peer_yield_distribution.total_yield_distributed_bdtc
            : undefined;
        if (txErr) {
          setToast(`Repayment on-chain error: ${txErr}`);
          return;
        }
        const ledger = await loadLedger(facilityId);
        const durable = ledger ? asDurableState(ledger.status) : null;
        patchReceiptByFacility(facilityId, {
          repayReceipt: {
            txMode: (tx.tx_mode as string) || "OFFLINE_SIMULATION",
            txHash: (tx.tx_hash as string | null) ?? null,
            blockNumber: typeof tx.block_number === "number" ? tx.block_number : 0,
            gasUsed: typeof tx.gas_used === "number" ? tx.gas_used : undefined,
            explorerUrl: (tx.explorer_url as string | null) ?? null,
            badge: typeof tx.badge === "string" ? tx.badge : undefined,
            totalYieldBdt: yieldTotal,
          },
          ...(ledger ? { ledger } : {}),
          ...(durable ? { status: durable } : {}),
        });
        setRepaidSweep(true);
        setToast(
          durable === "REPAID"
            ? `Repayment complete for ${facilityId} — ledger confirmed by the server`
            : `Repayment submitted for ${facilityId} — awaiting ledger confirmation`,
        );
      }
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Network error calling repayment endpoint");
    } finally {
      setIsSweeping(false);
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
  const isLiveChain = activeMode === "LIVE_RPC_BROADCAST" || activeMode === "LIVE_AA_USEROP";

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

            <button type="button" className="kf-brand" onClick={() => handleNavigate("overview")}>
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

            <button
              type="button"
              aria-current={view === "overview" ? "page" : undefined}
              className={`kf-nav-tab ${view === "overview" ? "is-active" : ""}`}
              onClick={() => handleNavigate("overview")}
            >
              <Icon name="grid" size={16} />
              <span>{lang === "bn" ? "সারসংক্ষেপ" : "Overview"}</span>
            </button>

            <button
              type="button"
              aria-current={view === "command" ? "page" : undefined}
              className={`kf-nav-tab ${view === "command" ? "is-active" : ""}`}
              onClick={() => handleNavigate("command")}
            >
              <Icon name="command" size={16} />
              <span>{lang === "bn" ? "ওয়ার্কস্পেস" : "Workspace"}</span>
            </button>

            <button
              type="button"
              aria-current={view === "backtest" ? "page" : undefined}
              className={`kf-nav-tab ${view === "backtest" ? "is-active" : ""}`}
              onClick={() => handleNavigate("backtest")}
            >
              <Icon name="chart" size={16} />
              <span>{lang === "bn" ? "ঝুঁকি সমীক্ষা" : "Risk Study"}</span>
            </button>
          </nav>

          {/* Live Protocol Status Cluster */}
          <div className="kf-header-status">
            <ThemeSwitcher compact />

            <div className="kf-mini-seg" role="group" aria-label="Interface language">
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
              onClick={() => handleNavigate("command")}
              title="Open loan workspace"
            >
              <span className={`kf-dot kf-dot--${activeTone}`} />
              <span className="kf-fsm-single kf-tabular">{headerStatusLabel}</span>
            </button>

            {view !== "command" ? (
              <button
                type="button"
                className="kf-header-cta"
                onClick={() => runChoreographedScenario(scenario)}
              >
                <Icon name="bolt" size={14} />
                <span>
                  {lang === "bn" ? (
                    <>
                      খুলুন <em className="kf-btn-word">ওয়ার্কস্পেস</em>
                    </>
                  ) : (
                    <>
                      Open <em className="kf-btn-word">Workspace</em>
                    </>
                  )}
                </span>
              </button>
            ) : (
              <span className="kf-net-badge">
                <span className={`kf-dot ${isLiveChain ? "kf-dot--valid" : "kf-dot--warn"}`} />
                <span>
                  {activeMode
                    ? chainModeLabel(activeMode)
                    : lang === "bn"
                      ? "চেইন মোড: এখনো চালানো হয়নি"
                      : "Chain mode: not run yet"}
                </span>
              </span>
            )}

            {/* Subtle, aligned account status */}
            <AuthNav />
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
        {view === "overview" && (
          <OverviewScreen
            onNavigate={handleNavigate}
            onLaunchScenario={runChoreographedScenario}
            lang={lang}
          />
        )}

        {view === "command" && (
          <CommandCenterScreen
            scenario={scenario}
            lang={lang}
            executionStep={executionStep}
            repaidSweep={repaidSweep}
            isSweeping={isSweeping}
            liveReceipt={liveReceipts[scenario]}
            customReceipt={customReceipt}
            isCustomActive={isCustomActive}
            appealsByFacility={appealsByFacility}
            network={network}
            environment={environment}
            onFacilityAction={handleFacilityAction}
            onSelectScenario={runChoreographedScenario}
            onReplayScenario={() => runChoreographedScenario(scenario)}
            onRunRepaySweep={handleRunRepaySweep}
            onRunCustomRequest={requestQuote}
            pendingQuote={pendingQuote?.signed ?? null}
            onConsentQuote={consentToQuote}
            onDiscardQuote={() => setPendingQuote(null)}
            onRecordMfsInstallment={handleRecordMfsInstallment}
            onSubmitAppeal={handleSubmitAppeal}
            onEndorseAppeal={handleEndorseAppeal}
          />
        )}

        {view === "backtest" && <BacktestScreen onNavigate={handleNavigate} lang={lang} />}
      </div>

      {/* Minimal Sovereign Footer */}
      <footer className="kf-footer">
        <div className="kf-pat-kantha mb-3" aria-hidden="true" />
        <div className="kf-footer-inner">
          <span className="inline-flex items-center gap-2.5">
            <svg width="24" height="32" className="shrink-0" aria-hidden="true">
              <use href="/sprites/kendrafi-sprite-motifs.svg#m-lantern" />
            </svg>
            <span>
              <strong>KendraFi</strong> · Peer-backed inventory credit &amp; direct supplier payments
            </span>
          </span>
          <span className="kf-tabular">
            {[
              network.aprPct !== null ? `${network.aprPct.toFixed(2)}% APR` : null,
              typeof activeReceipt?.dscr === "number"
                ? `${activeReceipt.dscr.toFixed(2)}× ${lang === "bn" ? "ক্যাশ-ফ্লো অনুপাত" : "cash-flow ratio"}`
                : null,
              activeMode ? chainModeLabel(activeMode) : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </div>
      </footer>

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
