/**
 * types/index.ts
 * Shared TypeScript mirror of contract pack v1.1
 * (`docs/superpowers/contracts/interface-v1.json`).
 *
 * Every evidence field is nullable or empty when the active execution did not
 * produce it. Nothing here may be pre-filled with a demo value.
 */

export const DURABLE_STATES = [
  "DRAFT",
  "NEGOTIATING",
  "READY_FOR_CHAIN",
  "CHAIN_SETTLEMENT_PENDING",
  "CHAIN_SETTLEMENT_FAILED",
  "ACTIVE",
  "OFFCHAIN_PAID",
  "REPAID",
  "DEFAULTED",
  "GRACE_EXTENDED",
  "BLOCKED_ADVERSARIAL",
  "SYBIL_WASH_COLLUSION_HOLD",
  "INSUFFICIENT_EVIDENCE",
  "NO_DEAL",
] as const;

/** `BAILED_OUT` is legacy-row only; it is deliberately not in DURABLE_STATES. */
export type DurableState = (typeof DURABLE_STATES)[number];

export const FSM_STAGES = [
  "IDLE_MONITORING",
  "INTENT_PERCEPTION",
  "DETERMINISTIC_AUDIT",
  "SYNDICATE_P2P_NEGOTIATION",
  "ESCROW_COSIGN_AND_SETTLE",
  "BLOCKED_ADVERSARIAL",
] as const;
export type FsmStage = (typeof FSM_STAGES)[number];

export const TRANSACTION_MODES = [
  "LIVE_AA_USEROP",
  "LIVE_RPC_BROADCAST",
  "REPLAY_OF_VERIFIED_TESTNET_TX",
  "OFFLINE_SIMULATION",
  "ONCHAIN_ERROR",
] as const;
export type TransactionMode = (typeof TRANSACTION_MODES)[number];

export const TRANSACTION_STATUSES = [
  "CHAIN_SETTLEMENT_PENDING",
  "CHAIN_SETTLEMENT_FAILED",
  "CHAIN_SETTLED",
  "OFFLINE_SIMULATED",
] as const;
export type TransactionStatus = (typeof TRANSACTION_STATUSES)[number];

export type CnpMessageType =
  | "CFP_BROADCAST"
  | "PROVISIONAL_BID"
  | "DEFICIT_REALLOCATION"
  | "REPRICE_OFFER"
  | "QUORUM_LOCKED"
  | "NO_DEAL";

export type PeerVoteDecision =
  | "SIGNED_EIP712"
  | "ABSTAINED_CV_EXCEEDED"
  | "ABSTAINED_LOW_P"
  | "ABSTAINED_INSUFFICIENT_EVIDENCE"
  | "REJECTED_YIELD";

export type RiskReportStatus = "VERIFIED" | "INSUFFICIENT_EVIDENCE" | "SYBIL_WASH_COLLUSION_HOLD";

export interface UtilityBreakdown {
  cash_yield_bdt: number;
  expected_loss_bdt: number;
  volatility_cost_bdt: number;
  enforceable_benefit_bdt: number;
  expected_cash_utility_bdt: number;
}

export interface CNPWallMessage {
  round_num: number;
  sender_agent: string;
  message_type: CnpMessageType;
  proposed_alpha: number;
  proposed_yield_apr_bps: number;
  expected_cash_utility_bdt: number;
  detail: string;
}

export interface PeerAgentVote {
  agent_id: string;
  alpha_star: number;
  stake_bdt: number;
  decision: PeerVoteDecision;
  abstention_reason: string | null;
  utility: UtilityBreakdown | null;
  authorized_subsidy_bdt: number;
}

export interface BitRangeProof {
  bit_index: number;
  commitment_point_hex: string;
  e0_hex: string;
  z0_hex: string;
  e1_hex: string;
  z1_hex: string;
}

export interface ZKCommitmentProof {
  commitment_hex: string;
  display_short_hex: string;
  excess_commitment_hex: string;
  bit_range_proofs: BitRangeProof[];
  psi_supplier_hmac_hex: string;
  dscr_verified_ge_125: boolean;
  supplier_kyb_verified: boolean;
  collusion_entropy_pass: boolean;
  fate_survival_prob_p: number;
}

export interface RiskReport {
  borrower_id: string;
  status: RiskReportStatus;
  dscr: number | null;
  gross_repayment_bdt: number | null;
  projected_net_cashflow_bdt: number | null;
  entropy_metrics: Record<string, number>;
  data_root_hex: string;
  model_version: string;
  evidence_timestamp: number;
}

export interface SignerProof {
  agent_id: string;
  name: string;
  role: string;
  address: string;
  signature: string;
  stake?: string;
}

export interface TransactionResult {
  tx_mode: TransactionMode;
  status: TransactionStatus;
  userOpHash: string | null;
  tx_hash: string | null;
  explorer_url: string | null;
  simulation_id: string | null;
  error: string | null;
  signer_proofs?: SignerProof[];
}

export interface FacilityLedger {
  facility_id: string;
  status: string;
  tenor_days?: number;
  gross_repayment_bdt?: number;
  paid_bdt?: number;
  remaining_bdt?: number;
  installments_count?: number;
  collateral_unlocked?: boolean;
  borrower_agent_id?: string;
  principal_bdt?: number;
  repayment_progress_pct?: number;
  yield_distributed_bdt?: number;
  /** Epoch seconds after which an unpaid facility may be liquidated (server-computed, GET /ledger). */
  matures_at?: number | null;
  /** Next installment from the server schedule (risk_engine.installment_schedule); absent on older payloads. */
  schedule?: { next_due_bdt: number; next_due_at: number | null };
}

export interface ZeroTrustInterceptLog {
  incident_id: string;
  timestamp: string;
  threat_tier: string;
  reason: string;
  payload_digest: string;
  action_taken?: string;
}

export interface EscrowExecutionResult {
  facility_id: string;
  status: DurableState;
  fsm_trace: string[];
  cnp_negotiation_log: CNPWallMessage[];
  peer_votes: PeerAgentVote[];
  zk_proof: ZKCommitmentProof | null;
  risk_report: RiskReport | null;
  principal_bdt: number;
  gross_repayment_bdt: number;
  net_supplier_payout_bdt: number;
  capital_stack_bdt: number;
  tx_result: TransactionResult | null;
  ledger: FacilityLedger | null;
  intercept_logs: ZeroTrustInterceptLog[];
}

// --- Tier-0 intent and sandbox domain entities (unchanged by v1.1) ---

export interface ExtractedInvoiceIntent {
  borrower_agent_id: string; // "AGT-01" to "AGT-05"
  supplier_wallet: string; // EIP-55 checksummed 0x... address
  supplier_id: string; // e.g. "MEGHNA-01"
  amount_bdt: number; // Principal in BDT
  tenor_days: number; // Loan tenor
  raw_ocr_text: string; // Raw OCR transcription
  item_summary: string; // Restock item summary
}

export type ScenarioType = "SCENARIO_A_VALID" | "SCENARIO_B_REDTEAM" | "SCENARIO_C_SYBIL_WASH";

export interface ExecuteScenarioRequest {
  scenario: ScenarioType;
}

export interface RepaymentSweepRequest {
  facility_id: string;
  amount_bdt?: number;
}

export interface KendraAgent {
  agent_id: string;
  name: string;
  cluster: string;
  kyb_wallet_address: string;
  verified_kyb: boolean;
  credit_score_syndicate: number;
  buffer_capital_bdt: number;
  base_daily_inflow: number;
  cv_inflow: number;
}

export interface KYBSupplier {
  supplier_id: string;
  name: string;
  category: string;
  wallet_address: string;
  registration_number: string;
  whitelisted: boolean;
}
