/**
 * Pure view-model helpers for the loan workspace. Everything here is derived from
 * the server's execution receipt only: no fixture fallback, no financial math.
 */
import type { LiveChainReceipt } from "./execution-result";

export type GateStatus = "pass" | "blocked" | "pending" | "not_run";
export type GateKey = "invoice" | "supplier" | "cashflow" | "wash" | "cosign";

export interface SafetyGate {
  key: GateKey;
  tier: string;
  en: string;
  bn: string;
  status: GateStatus;
  /** Evidence behind the status: a reason code or a server value. */
  detail: string;
}

/** Tier 2 pass threshold, as enforced by the risk engine (CONTEXT §5). */
export const DSCR_PASS = 1.25;

const INJECTION = "TIER0_PROMPT_INJECTION_DETECTED";
const UNVERIFIED_SUPPLIER = "X402_UNVERIFIED_SUPPLIER_ADDRESS";
const WASH = "SYBIL_WASH_COLLUSION_HOLD";

function reasons(r: LiveChainReceipt): Set<string> {
  return new Set(r.interceptLogs.map((log) => log.reason));
}

/** Guarantors whose final stake is above zero. */
export function backers(r: LiveChainReceipt | undefined) {
  return (r?.peerVotes ?? []).filter((vote) => vote.stakeBdt > 0);
}

/** Signatures the quorum needs: the borrower plus every guarantor with a stake. */
export function requiredSigners(r: LiveChainReceipt | undefined): number {
  const n = backers(r).length;
  return n > 0 ? n + 1 : 0;
}

export function buildSafetyGates(r: LiveChainReceipt | undefined): SafetyGate[] {
  const gate = (
    key: GateKey,
    tier: string,
    en: string,
    bn: string,
    status: GateStatus,
    detail: string,
  ): SafetyGate => ({ key, tier, en, bn, status, detail });

  if (!r) {
    return [
      gate("invoice", "Tier 0", "Receipt text check", "রসিদের লেখা যাচাই", "pending", "Not run yet"),
      gate("supplier", "Tier 0", "Supplier registry", "পাইকার নিবন্ধন", "pending", "Not run yet"),
      gate("cashflow", "Tier 2", "Cash-flow coverage", "নগদ আয় সুরক্ষা", "pending", "Not run yet"),
      gate("wash", "Tier 2", "Circular-transfer check", "চক্রাকার লেনদেন যাচাই", "pending", "Not run yet"),
      gate("cosign", "Tier 3", "Co-signatures", "সহ-স্বাক্ষর", "pending", "Not run yet"),
    ];
  }

  const hit = reasons(r);
  // The firewall ran if it left a trace: an intercept, a risk report or any vote.
  const firewallRan = hit.size > 0 || r.riskReport !== null || r.peerVotes.length > 0;
  const firewallBlocked = hit.has(INJECTION) || hit.has(UNVERIFIED_SUPPLIER);

  const invoice = gate(
    "invoice", "Tier 0", "Receipt text check", "রসিদের লেখা যাচাই",
    !firewallRan ? "not_run" : hit.has(INJECTION) ? "blocked" : "pass",
    hit.has(INJECTION) ? INJECTION : firewallRan ? "No injection found" : "No evidence produced",
  );
  const supplier = gate(
    "supplier", "Tier 0", "Supplier registry", "পাইকার নিবন্ধন",
    !firewallRan ? "not_run" : hit.has(UNVERIFIED_SUPPLIER) ? "blocked" : "pass",
    hit.has(UNVERIFIED_SUPPLIER) ? UNVERIFIED_SUPPLIER : firewallRan ? "Wallet is KYB-registered" : "No evidence produced",
  );

  const report = r.riskReport;
  const dscr = typeof r.dscr === "number" ? r.dscr : (report?.dscr ?? null);
  const tier2Ran = !firewallBlocked && report !== null;
  const cashflow = gate(
    "cashflow", "Tier 2", "Cash-flow coverage", "নগদ আয় সুরক্ষা",
    !tier2Ran
      ? "not_run"
      : typeof dscr === "number"
        ? dscr >= DSCR_PASS ? "pass" : "blocked"
        : report.status === "INSUFFICIENT_EVIDENCE" ? "blocked" : "not_run",
    typeof dscr === "number" && tier2Ran ? `DSCR ${dscr.toFixed(4)}×` : tier2Ran ? report.status : "Not reached",
  );
  const washHeld = r.status === WASH || hit.has(WASH);
  const wash = gate(
    "wash", "Tier 2", "Circular-transfer check", "চক্রাকার লেনদেন যাচাই",
    !tier2Ran ? "not_run" : washHeld ? "blocked" : "pass",
    washHeld ? WASH : tier2Ran ? "No circular transfers found" : "Not reached",
  );

  const earlierBlocked = [invoice, supplier, cashflow, wash].some((g) => g.status === "blocked");
  const need = requiredSigners(r);
  const cosign = gate(
    "cosign", "Tier 3", "Co-signatures", "সহ-স্বাক্ষর",
    earlierBlocked || r.peerVotes.length === 0
      ? r.status === "NO_DEAL" ? "blocked" : "not_run"
      : need > 0 && r.signers.length >= need ? "pass" : "blocked",
    r.status === "NO_DEAL"
      ? "NO_DEAL"
      : need > 0 ? `${r.signers.length} of ${need} signatures` : "Not reached",
  );

  return [invoice, supplier, cashflow, wash, cosign];
}

const SETTLED = new Set(["ACTIVE", "OFFCHAIN_PAID", "REPAID", "GRACE_EXTENDED", "DEFAULTED"]);

/** Rail stage status from the receipt only (1 request · 2 checks · 3 backing · 4 payment). */
export function railStatus(
  r: LiveChainReceipt | undefined,
  stage: 1 | 2 | 3 | 4,
): "pending" | "complete" | "blocked" {
  if (!r) return "pending";
  if (stage === 1) return r.status === "INSUFFICIENT_EVIDENCE" && !r.riskReport && r.interceptLogs.length === 0 ? "blocked" : "complete";
  const gates = buildSafetyGates(r);
  const by = (k: GateKey) => gates.find((g) => g.key === k)!.status;
  if (stage === 2) {
    const checks = (["invoice", "supplier", "cashflow", "wash"] as GateKey[]).map(by);
    if (checks.includes("blocked")) return "blocked";
    return checks.every((s) => s === "pass") ? "complete" : "pending";
  }
  if (stage === 3) {
    const s = by("cosign");
    return s === "pass" ? "complete" : s === "blocked" ? "blocked" : "pending";
  }
  if (r.status === "CHAIN_SETTLEMENT_FAILED" || r.txMode === "ONCHAIN_ERROR") return "blocked";
  return SETTLED.has(r.status) && r.netSupplierPayoutBdt > 0 ? "complete" : "pending";
}

export interface Stamp {
  en: string;
  bn: string;
  tone: "good" | "bad" | "warn" | "neutral";
}

/** Shopkeeper-receipt stamp: follows the durable state and the settlement mode. */
export function receiptStamp(r: LiveChainReceipt | undefined): Stamp {
  if (!r) return { en: "Not run", bn: "চালু হয়নি", tone: "neutral" };
  if (r.status === "CHAIN_SETTLEMENT_FAILED" || r.txMode === "ONCHAIN_ERROR") {
    return { en: "Failed", bn: "ব্যর্থ", tone: "bad" };
  }
  switch (r.status) {
    case "BLOCKED_ADVERSARIAL":
      return { en: "Blocked", bn: "বাতিল", tone: "bad" };
    case "SYBIL_WASH_COLLUSION_HOLD":
    case "INSUFFICIENT_EVIDENCE":
      return { en: "Held", bn: "হোল্ড", tone: "bad" };
    case "NO_DEAL":
      return { en: "No deal", bn: "চুক্তি হয়নি", tone: "warn" };
    case "CHAIN_SETTLEMENT_PENDING":
    case "READY_FOR_CHAIN":
      return { en: "Pending", bn: "অপেক্ষমাণ", tone: "warn" };
    case "REPAID":
      return { en: "Repaid", bn: "পরিশোধিত", tone: "good" };
    case "DEFAULTED":
      return { en: "Defaulted", bn: "খেলাপি", tone: "bad" };
    case "GRACE_EXTENDED":
      return { en: "Grace", bn: "গ্রেস", tone: "warn" };
    case "ACTIVE":
    case "OFFCHAIN_PAID":
      return r.txMode === "OFFLINE_SIMULATION"
        ? { en: "Simulated", bn: "সিমুলেশন", tone: "warn" }
        : { en: "Active", bn: "সক্রিয়", tone: "good" };
    default:
      return { en: r.status, bn: r.status, tone: "neutral" };
  }
}

export interface AgentMandate {
  max_alpha_bps: number;
  min_yield_apr_bps: number;
  max_cv: number;
  /** The seat's smart-account wallet (EIP-55, as the backend checksums it); absent from older servers. */
  account_address?: string;
  /** The seat's own latest inflow volatility, compared against max_cv. */
  observed_cv?: number;
}

/** Network parameters published by GET /api/kendra/state. */
export interface NetworkState {
  aprPct: number | null;
  mdrPct: number | null;
  mandates: Record<string, AgentMandate>;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function parseNetworkState(data: unknown): NetworkState {
  const d = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  const macro = (d.macro_parameters && typeof d.macro_parameters === "object" ? d.macro_parameters : {}) as Record<string, unknown>;
  const mandates: Record<string, AgentMandate> = {};
  for (const m of Array.isArray(d.agent_mandates) ? d.agent_mandates : []) {
    const row = m as Record<string, unknown>;
    const a = num(row.max_alpha_bps), y = num(row.min_yield_apr_bps), cv = num(row.max_cv);
    if (typeof row.agent_id === "string" && a !== null && y !== null && cv !== null) {
      mandates[row.agent_id] = {
        max_alpha_bps: a,
        min_yield_apr_bps: y,
        max_cv: cv,
        ...(typeof row.account_address === "string" ? { account_address: row.account_address } : {}),
        ...(num(row.observed_cv) !== null ? { observed_cv: num(row.observed_cv)! } : {}),
      };
    }
  }
  return { aprPct: num(macro.apr), mdrPct: num(macro.wholesaler_mdr_fee), mandates };
}

/** Display fields from the response's own extracted intent (preset or custom run alike). */
export function intentFields(data: Record<string, unknown>): Partial<LiveChainReceipt> {
  const intent = (data.extracted_intent && typeof data.extracted_intent === "object"
    ? data.extracted_intent
    : {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
  return {
    borrowerAgentId: str(intent.borrower_agent_id),
    supplierName: str(intent.supplier_id),
    rawOcrText: str(intent.raw_ocr_text),
    perceptionSource: str(data.perception_source),
    blockReason: str(data.error),
  };
}

/** Deployment modes from GET /api/kendra/environment; null fields mean "not reported". */
export interface EnvironmentInfo {
  production: boolean | null;
  chainMode: string | null;
  mfsMode: string | null;
  weatherAttestor: string | null;
  perception: string | null;
}

export function parseEnvironment(data: unknown): EnvironmentInfo {
  const d = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" && v ? v : null);
  return {
    production: typeof d.production === "boolean" ? d.production : null,
    chainMode: str(d.chain_mode),
    mfsMode: str(d.mfs_mode),
    weatherAttestor: str(d.weather_attestor),
    perception: str(d.perception),
  };
}

export interface QuoteTerms {
  borrower_agent_id: string;
  supplier_id: string;
  supplier_wallet: string;
  principal_bdt: number;
  tenor_days: number;
  gross_repayment_bdt: number;
  net_supplier_payout_bdt: number;
  dscr: number;
}

/** A server-signed quote the owner can consent to (POST /api/kendra/quote, status QUOTED). */
export interface SignedQuote {
  quote: Record<string, unknown>;
  quoteHash: string;
  terms: QuoteTerms;
  expiresAt: number;
  perceptionSource: string | null;
  modelVersion: string | null;
}

/** The signed quote, or null when the request was held (or the payload is not a well-formed quote). */
export function parseQuote(data: unknown): SignedQuote | null {
  const d = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  const quote = d.quote as Record<string, unknown> | undefined;
  const terms = quote?.terms as Record<string, unknown> | undefined;
  if (d.status !== "QUOTED" || typeof d.quote_hash !== "string" || !quote || !terms) return null;
  const numKeys = ["principal_bdt", "tenor_days", "gross_repayment_bdt", "net_supplier_payout_bdt", "dscr"] as const;
  const strKeys = ["borrower_agent_id", "supplier_id", "supplier_wallet"] as const;
  if (numKeys.some((k) => num(terms[k]) === null) || strKeys.some((k) => typeof terms[k] !== "string")) return null;
  const expiresAt = num(quote.expires_at);
  if (expiresAt === null) return null;
  const report = d.risk_report as Record<string, unknown> | null | undefined;
  return {
    quote,
    quoteHash: d.quote_hash,
    terms: terms as unknown as QuoteTerms,
    expiresAt,
    perceptionSource: typeof d.perception_source === "string" ? d.perception_source : null,
    modelVersion: typeof report?.model_version === "string" ? report.model_version : null,
  };
}
