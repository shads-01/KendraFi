"use client";

import { NOT_PRODUCED, type LiveChainReceipt } from "../lib/execution-result";
import type { UiLang } from "../data/kendraData";

type Tone = "valid" | "danger" | "warn" | "neutral";

interface ScenarioStatusProps {
  receipt?: LiveChainReceipt;
  lang?: UiLang;
  /** Shown when no execution has run yet (e.g. the scenario preview label). */
  previewLabel: string;
}

const LABELS: Record<string, { en: string; bn: string; tone: Tone }> = {
  ACTIVE: { en: "Active facility", bn: "সক্রিয় সুবিধা", tone: "valid" },
  REPAID: { en: "Repaid", bn: "পরিশোধিত", tone: "valid" },
  OFFCHAIN_PAID: { en: "Paid off-chain", bn: "অফ-চেইনে পরিশোধ", tone: "valid" },
  GRACE_EXTENDED: { en: "Grace extended (+14 days)", bn: "গ্রেস বাড়ানো হয়েছে (+১৪ দিন)", tone: "warn" },
  BLOCKED_ADVERSARIAL: { en: "Blocked · adversarial input", bn: "বাতিল · প্রতারক ইনপুট", tone: "danger" },
  SYBIL_WASH_COLLUSION_HOLD: { en: "Held · wash/collusion", bn: "হোল্ড · ওয়াশ/কারচুপি", tone: "danger" },
  INSUFFICIENT_EVIDENCE: { en: "No execution evidence", bn: "কোনো প্রমাণ নেই", tone: "danger" },
  CHAIN_SETTLEMENT_PENDING: { en: "Chain settlement pending", bn: "চেইন নিষ্পত্তি অপেক্ষমাণ", tone: "warn" },
  CHAIN_SETTLEMENT_FAILED: { en: "Chain settlement failed", bn: "চেইন নিষ্পত্তি ব্যর্থ", tone: "danger" },
  NO_DEAL: { en: "No deal · coverage failed", bn: "চুক্তি হয়নি · কভারেজ ব্যর্থ", tone: "warn" },
  DEFAULTED: { en: "Defaulted", bn: "খেলাপি", tone: "danger" },
  DRAFT: { en: "Draft", bn: "খসড়া", tone: "neutral" },
  NEGOTIATING: { en: "Negotiating", bn: "আলোচনা চলছে", tone: "warn" },
  READY_FOR_CHAIN: { en: "Ready for chain", bn: "চেইনের জন্য প্রস্তুত", tone: "warn" },
};

/**
 * Status derived from the active execution's durable state only.
 * A failed or unreadable run can never render an approved label.
 */
export function ScenarioStatus({ receipt, lang = "en", previewLabel }: ScenarioStatusProps) {
  const isBn = lang === "bn";
  if (!receipt) {
    return (
      <span className="kf-badge kf-badge--neutral" data-testid="scenario-status">
        {previewLabel}
      </span>
    );
  }

  // INSUFFICIENT_EVIDENCE with a risk report is Lead 3's evidence hold; without one, nothing was produced.
  const known =
    receipt.status === "INSUFFICIENT_EVIDENCE" && receipt.riskReport
      ? { en: "Held · insufficient risk evidence", bn: "হোল্ড · ঝুঁকির প্রমাণ অপর্যাপ্ত", tone: "danger" as Tone }
      : LABELS[receipt.status];
  const concentrated =
    receipt.status === "CHAIN_SETTLEMENT_FAILED" || receipt.txMode === "ONCHAIN_ERROR";

  const label = known
    ? isBn
      ? known.bn
      : known.en
    : `${isBn ? "অবস্থা" : "Status"}: ${receipt.status}`;
  const tone: Tone = concentrated ? "danger" : (known?.tone ?? "neutral");

  return (
    <span className={`kf-badge kf-badge--${tone}`} data-testid="scenario-status" data-state={receipt.status}>
      {label}
      <code className="kf-meta-label" style={{ marginLeft: 6 }}>
        {receipt.status}
      </code>
    </span>
  );
}

/** Plain status text for a receipt (header pill, toasts). */
export function statusText(receipt: LiveChainReceipt, lang: UiLang = "en"): string {
  const known = LABELS[receipt.status];
  if (!known) return receipt.status;
  return lang === "bn" ? known.bn : known.en;
}

/** Chain-mode badge text; NOT_PRODUCED when the run produced no transaction result. */
export function chainModeLabel(txMode: LiveChainReceipt["txMode"]): string {
  switch (txMode) {
    case "LIVE_AA_USEROP":
      return "[LIVE AA USEROP]";
    case "LIVE_RPC_BROADCAST":
      return "[LIVE RPC BROADCAST]";
    case "REPLAY_OF_VERIFIED_TESTNET_TX":
      return "[REPLAY OF VERIFIED TESTNET TX]";
    case "OFFLINE_SIMULATION":
      return "[OFFLINE SIMULATION]";
    case "ONCHAIN_ERROR":
      return "[ON-CHAIN ERROR]";
    default:
      return `[${NOT_PRODUCED}]`;
  }
}
