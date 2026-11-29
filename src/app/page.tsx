"use client";

import { useEffect, useRef, useState } from "react";
import { BacktestScreen } from "@/components/BacktestScreen";
import { CommandCenterScreen } from "@/components/CommandCenterScreen";
import { Icon } from "@/components/Icons";
import { OverviewScreen } from "@/components/OverviewScreen";
import {
  SCENARIOS,
  type CustomLoanPayload,
  type LiveAppealResult,
  type LiveChainReceipt,
  type LiveLedgerSummary,
  type LivePeerVote,
  type LiveSignerProof,
  type ScenarioId,
  type UiLang,
  type ViewId,
} from "@/data/kendraData";
import AuthNav from "@/components/AuthNav";
import { SigningMark } from "@/components/SigningMark";
import SmoothScroll from "@/components/SmoothScroll";
import { ThemeSwitcher } from "@/components/ThemeSwitcher";

const VIEW_INDEX: Record<ViewId, number> = {
  overview: 0,
  command: 1,
  backtest: 2,
};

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
  const timersRef = useRef<number[]>([]);

  const clearTimers = () => {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
  };

  useEffect(() => {
    return () => clearTimers();
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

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
    clearTimers();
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
      bailout: "SCENARIO_C_SYBIL_WASH",
    };

    // Start stage progression cleanly while waiting for backend + Base Sepolia RPC
    setExecutionStep(1);
    const maxStage = target === "blocked" ? 2 : 4;
    for (let step = 2; step <= maxStage; step += 1) {
      const id = window.setTimeout(
        () => {
          setExecutionStep((prev) => (prev > 0 ? step : prev));
        },
        (step - 1) * 320,
      );
      timersRef.current.push(id);
    }

    const minAnimDelay = new Promise<void>((resolve) => {
      const id = window.setTimeout(resolve, maxStage * 320 + 120);
      timersRef.current.push(id);
    });

    let receipt: LiveChainReceipt | null = null;
    try {
      const res = await fetch("/api/kendra/execute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scenario: scenarioApiMap[target] }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) {
        const errMsg =
          data?.error?.message ||
          (typeof data?.error === "string" ? data.error : null) ||
          `HTTP ${res.status} calling /api/kendra/execute`;
        receipt = {
          facilityId: "",
          txMode: "ONCHAIN_ERROR",
          txHash: null,
          blockNumber: 0,
          explorerUrl: null,
          error: errMsg,
        };
      } else {
        const txRes = (data.tx_result || data.bailout_result || {}) as Record<string, unknown>;
        const facilityId =
          (data.facility_id as string) ||
          (txRes.facility_id as string) ||
          (target === "valid"
            ? "INV-2026-DHAKA-001"
            : target === "blocked"
              ? "INV-REDTEAM-002"
              : "INV-MONSOON-003");
        const txHash = (txRes.tx_hash as string | null) ?? (data.tx_hash as string | null) ?? null;
        const explorerUrl =
          (txRes.explorer_url as string | null) ?? (data.blockscout_url as string | null) ?? null;
        const txMode =
          (txRes.tx_mode as string) || (data.tx_mode as string) || "OFFLINE_SIMULATION";
        const signerProofs = Array.isArray(txRes.signer_proofs)
          ? (txRes.signer_proofs as LiveSignerProof[])
          : undefined;
        const errText =
          (txRes.error as string | undefined) ||
          (txRes.status === "FAILED" ? "On-chain transaction failed" : undefined);

        receipt = {
          facilityId,
          txMode,
          txHash,
          simulationId:
            typeof txRes.simulation_id === "string" ? txRes.simulation_id : undefined,
          blockNumber: typeof txRes.block_number === "number" ? txRes.block_number : 0,
          gasUsed: typeof txRes.gas_used === "number" ? txRes.gas_used : undefined,
          explorerUrl,
          badge: typeof txRes.badge === "string" ? txRes.badge : undefined,
          note: typeof txRes.note === "string" ? txRes.note : undefined,
          error: errText,
          contractAddress:
            typeof txRes.contract_address === "string" ? txRes.contract_address : undefined,
          dscr: typeof data.dscr === "number" ? data.dscr : undefined,
          netSupplierPayoutBdt:
            typeof txRes.net_supplier_payout_bdt === "number"
              ? txRes.net_supplier_payout_bdt
              : typeof data.net_supplier_payout_bdt === "number"
                ? data.net_supplier_payout_bdt
                : undefined,
          mdrFeeBdt: typeof txRes.mdr_fee_bdt === "number" ? txRes.mdr_fee_bdt : undefined,
          grossRepaymentBdt:
            typeof txRes.gross_repayment_bdt === "number"
              ? txRes.gross_repayment_bdt
              : typeof data.gross_repayment_bdt === "number"
                ? data.gross_repayment_bdt
                : undefined,
          signerProofs,
          ledger: (data.ledger as LiveLedgerSummary | undefined) ?? undefined,
        };
      }
    } catch (err) {
      receipt = {
        facilityId: "",
        txMode: "ONCHAIN_ERROR",
        txHash: null,
        blockNumber: 0,
        explorerUrl: null,
        error: err instanceof Error ? err.message : "Network error connecting to KendraFi API",
      };
    }

    await minAnimDelay;
    if (receipt) {
      const finalized = receipt;
      setLiveReceipts((prev) => ({ ...prev, [target]: finalized }));
      setToast(finalized.error ? `Execution failed: ${finalized.error}` : SCENARIOS[target].outcomeHeadline);
    }
    setExecutionStep(0);
  };

  const runCustomLiveRequest = async (input: CustomLoanPayload) => {
    clearTimers();
    setIsCustomActive(true);
    setRepaidSweep(false);
    setIsSweeping(false);
    if (view !== "command") {
      setNavDirection(VIEW_INDEX.command >= VIEW_INDEX[view] ? "forward" : "backward");
      setView("command");
    }
    setMobileMenuOpen(false);

    setExecutionStep(1);
    for (let step = 2; step <= 4; step += 1) {
      const id = window.setTimeout(
        () => {
          setExecutionStep((prev) => (prev > 0 ? step : prev));
        },
        (step - 1) * 280,
      );
      timersRef.current.push(id);
    }

    const minAnimDelay = new Promise<void>((resolve) => {
      const id = window.setTimeout(resolve, 4 * 280 + 100);
      timersRef.current.push(id);
    });

    let receipt: LiveChainReceipt;
    try {
      const res = await fetch("/api/kendra/execute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scenario: "CUSTOM_LIVE",
          custom_text: input.customText,
          borrower_agent_id: input.borrowerAgentId || "AGT-01",
          ...(input.supplierId ? { supplier_id: input.supplierId } : {}),
          ...(typeof input.amountBdt === "number" && input.amountBdt > 0
            ? { amount_bdt: input.amountBdt }
            : {}),
          ...(typeof input.tenorDays === "number" && input.tenorDays > 0
            ? { tenor_days: input.tenorDays }
            : {}),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) {
        const errMsg =
          data?.error?.message ||
          (typeof data?.error === "string" ? data.error : null) ||
          `HTTP ${res.status} calling /api/kendra/execute`;
        receipt = {
          facilityId: "",
          isCustomLive: true,
          customText: input.customText,
          status: "BLOCKED_ADVERSARIAL",
          txMode: "ONCHAIN_ERROR",
          txHash: null,
          blockNumber: 0,
          explorerUrl: null,
          error: errMsg,
        };
      } else {
        const txRes = (data.tx_result || {}) as Record<string, unknown>;
        const intent = (data.extracted_intent || {}) as Record<string, unknown>;
        const intercept = (data.intercept_log || {}) as Record<string, unknown>;
        const zk = (data.zk_proof || {}) as Record<string, unknown>;
        const rawVotes = Array.isArray(data.peer_votes)
          ? (data.peer_votes as LivePeerVote[])
          : undefined;
        const signerProofs = Array.isArray(txRes.signer_proofs)
          ? (txRes.signer_proofs as LiveSignerProof[])
          : undefined;
        const statusStr = typeof data.status === "string" ? data.status : "SUCCESS";
        const reasonStr =
          (typeof intercept.reason === "string" ? intercept.reason : undefined) ||
          (typeof data.error === "string" ? data.error : undefined);

        receipt = {
          facilityId: (data.facility_id as string) || (txRes.facility_id as string) || "INV-CUSTOM",
          isCustomLive: true,
          customText: input.customText,
          status: statusStr,
          perceptionSource:
            typeof data.perception_source === "string" ? data.perception_source : "BANGLA_NLP_SANDBOX",
          rawOcrText: typeof intent.raw_ocr_text === "string" ? intent.raw_ocr_text : input.customText,
          supplierName: typeof intent.supplier_id === "string" ? intent.supplier_id : "MEGHNA-01",
          principalBdt:
            typeof data.principal_bdt === "number"
              ? data.principal_bdt
              : typeof intent.amount_bdt === "number"
                ? intent.amount_bdt
                : 45000,
          tenorDays:
            typeof data.tenor_days === "number"
              ? data.tenor_days
              : typeof intent.tenor_days === "number"
                ? intent.tenor_days
                : 30,
          dscr: typeof data.dscr === "number" ? data.dscr : undefined,
          netSupplierPayoutBdt:
            typeof data.net_supplier_payout_bdt === "number"
              ? data.net_supplier_payout_bdt
              : typeof txRes.net_supplier_payout_bdt === "number"
                ? txRes.net_supplier_payout_bdt
                : undefined,
          mdrFeeBdt:
            typeof txRes.mdr_fee_bdt === "number"
              ? txRes.mdr_fee_bdt
              : typeof data.principal_bdt === "number"
                ? Number((data.principal_bdt * 0.015).toFixed(2))
                : undefined,
          grossRepaymentBdt:
            typeof data.gross_repayment_bdt === "number"
              ? data.gross_repayment_bdt
              : typeof txRes.gross_repayment_bdt === "number"
                ? txRes.gross_repayment_bdt
                : undefined,
          zkCommitmentShort:
            typeof zk.display_short_hex === "string" ? zk.display_short_hex : undefined,
          peerVotes: rawVotes,
          signerProofs,
          interceptReason: reasonStr,
          txMode: (txRes.tx_mode as string) || "OFFLINE_SIMULATION",
          txHash: (txRes.tx_hash as string | null) ?? null,
          simulationId:
            typeof txRes.simulation_id === "string" ? txRes.simulation_id : undefined,
          blockNumber: typeof txRes.block_number === "number" ? txRes.block_number : 0,
          gasUsed: typeof txRes.gas_used === "number" ? txRes.gas_used : undefined,
          explorerUrl: (txRes.explorer_url as string | null) ?? null,
          badge: typeof txRes.badge === "string" ? txRes.badge : undefined,
          error: typeof txRes.error === "string" ? txRes.error : undefined,
          ledger: (data.ledger as LiveLedgerSummary | undefined) ?? undefined,
        };
      }
    } catch (err) {
      receipt = {
        facilityId: "",
        isCustomLive: true,
        customText: input.customText,
        status: "BLOCKED_ADVERSARIAL",
        txMode: "ONCHAIN_ERROR",
        txHash: null,
        blockNumber: 0,
        explorerUrl: null,
        error: err instanceof Error ? err.message : "Network error calling custom scenario endpoint",
      };
    }

    await minAnimDelay;
    setCustomReceipt(receipt);
    setToast(
      receipt.status === "BLOCKED_ADVERSARIAL"
        ? `Live request blocked: ${receipt.interceptReason || receipt.error || "Safety gate triggered"}`
        : receipt.status === "FLASH_BAILOUT_ACTIVE"
          ? "Circular wash anomaly flagged by Tier-2 entropy gate"
          : `Live request verified · ৳${(receipt.principalBdt ?? 0).toLocaleString()} (DSCR ${(receipt.dscr ?? 0).toFixed(2)}×)`,
    );
    setExecutionStep(0);
  };

  const handleRunRepaySweep = async () => {
    if (isSweeping || executionStep > 0) return;
    setIsSweeping(true);

    const activeValid = isCustomActive ? customReceipt : liveReceipts.valid;
    const facilityId = activeValid?.facilityId || "INV-2026-DHAKA-001";
    const amountBdt = activeValid?.grossRepaymentBdt ?? 45462.33;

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
            : 37.37;
        setLiveReceipts((prev) => {
          const existing = prev.valid;
          if (!existing) return prev;
          return {
            ...prev,
            valid: {
              ...existing,
              repayReceipt: {
                txMode: (tx.tx_mode as string) || "OFFLINE_SIMULATION",
                txHash: (tx.tx_hash as string | null) ?? null,
                blockNumber: typeof tx.block_number === "number" ? tx.block_number : 0,
                gasUsed: typeof tx.gas_used === "number" ? tx.gas_used : undefined,
                explorerUrl: (tx.explorer_url as string | null) ?? null,
                badge: typeof tx.badge === "string" ? tx.badge : undefined,
                totalYieldBdt: yieldTotal,
                error: txErr,
              },
            },
          };
        });
        if (txErr) {
          setToast(`Repayment on-chain error: ${txErr}`);
        } else {
          setRepaidSweep(true);
          setToast(
            `30-day repayment complete · ৳${amountBdt.toLocaleString()} collected and ৳${yieldTotal.toFixed(2)} shared with backers`,
          );
        }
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
    setIsSweeping(true);
    const activeTarget = isCustomActive ? customReceipt : liveReceipts[scenario];
    const facilityId = activeTarget?.facilityId || "INV-2026-DHAKA-001";
    const txRef = `${provider}-${Date.now().toString(36).toUpperCase()}`;

    try {
      const res = await fetch("/api/kendra/mfs-simulate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider,
          provider_tx_id: txRef,
          facility_id: facilityId,
          borrower_agent_id: "AGT-01",
          amount_bdt: amountBdt,
          msisdn_masked: "017XX-XXX890",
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
    guarantorAgentId: "AGT-04" | "AGT-02" | "AGT-03";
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

  const currentScenario = SCENARIOS[scenario];
  const headerStatusLabel =
    executionStep === 1
      ? "1 · Reading request"
      : executionStep === 2
        ? "2 · Checking cash flow"
        : executionStep === 3
          ? "3 · Confirming backers"
          : executionStep === 4
            ? "4 · Paying supplier"
            : scenario === "valid"
              ? "Approved · 4 of 5 signed"
              : scenario === "blocked"
                ? "Blocked · Unregistered seller"
                : "Flood relief active";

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
                  signed={scenario === "blocked" ? 0 : 4}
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
              className={`kf-fsm-pill is-${currentScenario.tone} ${executionStep > 0 ? "is-running" : ""
                }`}
              onClick={() => handleNavigate("command")}
              title="Open loan workspace"
            >
              <span className={`kf-dot kf-dot--${currentScenario.tone}`} />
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
            ) : (() => {
              const activeMode = isCustomActive
                ? customReceipt?.txMode
                : liveReceipts[scenario]?.txMode;
              const isLiveRpc = activeMode === "LIVE_RPC_BROADCAST";
              return (
                <span className="kf-net-badge">
                  <span className={`kf-dot ${isLiveRpc ? "kf-dot--valid" : "kf-dot--bailout"}`} />
                  <span>
                    {isLiveRpc
                      ? "LIVE TESTNET"
                      : lang === "bn"
                        ? "অফলাইন সিমুলেশন"
                        : "Offline Simulation"}
                  </span>
                </span>
              );
            })()}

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
            onSelectScenario={runChoreographedScenario}
            onReplayScenario={() => runChoreographedScenario(scenario)}
            onRunRepaySweep={handleRunRepaySweep}
            onRunCustomRequest={runCustomLiveRequest}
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
            {(isCustomActive ? customReceipt?.txMode : liveReceipts[scenario]?.txMode) ===
              "LIVE_RPC_BROADCAST"
              ? "12.50% APR · 1.68× cash-flow ratio · Base Sepolia Live"
              : lang === "bn"
                ? "১২.৫০% APR · ১.৬৮× ক্যাশ-ফ্লো অনুপাত · PyEVM সিমুলেশন"
                : "12.50% APR · 1.68× cash-flow ratio · PyEVM Offline Simulation"}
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
