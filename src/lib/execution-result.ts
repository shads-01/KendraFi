/**
 * Runtime parsing and evidence mapping for the versioned execution result
 * (`docs/superpowers/contracts/interface-v1.json` v1.1).
 *
 * Hand-written on purpose: no schema dependency is approved for this branch.
 * The parser never fills an evidence field. Missing or unusable evidence stays
 * absent (`null` / `[]`) and the UI renders NOT_PRODUCED for it.
 */
import {
  DURABLE_STATES,
  FSM_STAGES,
  TRANSACTION_MODES,
  TRANSACTION_STATUSES,
  type CNPWallMessage,
  type CnpMessageType,
  type DurableState,
  type EscrowExecutionResult,
  type FacilityLedger,
  type PeerAgentVote,
  type PeerVoteDecision,
  type RiskReport,
  type RiskReportStatus,
  type SignerProof,
  type TransactionMode,
  type TransactionResult,
  type TransactionStatus,
  type UtilityBreakdown,
  type ZKCommitmentProof,
  type ZeroTrustInterceptLog,
} from "../../types";

export const NOT_PRODUCED = "NOT_PRODUCED" as const;

export class ExecutionResultError extends Error {
  constructor(
    readonly field: string,
    message: string,
  ) {
    super(`Invalid execution result at "${field}": ${message}`);
    this.name = "ExecutionResultError";
  }
}

const ADDRESS_HEX = /^0x[a-fA-F0-9]{40}$/;
const BYTES32_HEX = /^0x[a-fA-F0-9]{64}$/;
const COMPRESSED_POINT_HEX = /^0[23][a-fA-F0-9]{64}$/;
const SHA256_HEX = /^[a-fA-F0-9]{64}$/;

const CNP_MESSAGE_TYPES: readonly CnpMessageType[] = [
  "CFP_BROADCAST",
  "PROVISIONAL_BID",
  "DEFICIT_REALLOCATION",
  "REPRICE_OFFER",
  "QUORUM_LOCKED",
  "NO_DEAL",
];

const PEER_VOTE_DECISIONS: readonly PeerVoteDecision[] = [
  "SIGNED_EIP712",
  "ABSTAINED_CV_EXCEEDED",
  "ABSTAINED_LOW_P",
  "ABSTAINED_INSUFFICIENT_EVIDENCE",
  "REJECTED_YIELD",
];

const RISK_REPORT_STATUSES: readonly RiskReportStatus[] = [
  "VERIFIED",
  "INSUFFICIENT_EVIDENCE",
  "SYBIL_WASH_COLLUSION_HOLD",
];

const AGENT_IDS = ["AGT-01", "AGT-02", "AGT-03", "AGT-04", "AGT-05"] as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// Annotated so TypeScript treats a call as a control-flow terminator.
const fail: (field: string, message: string) => never = (field, message) => {
  throw new ExecutionResultError(field, message);
};

const requireString = (field: string, value: unknown): string =>
  typeof value === "string" && value.length > 0 ? value : fail(field, "expected a non-empty string");

const requireNumber = (field: string, value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fail(field, "expected a finite number");

const requireBoundedNumber = (field: string, value: unknown, min: number, max: number): number => {
  const num = requireNumber(field, value);
  return num >= min && num <= max ? num : fail(field, `expected a number in [${min}, ${max}]`);
};

const requireNonNegative = (field: string, value: unknown): number => {
  const num = requireNumber(field, value);
  return num >= 0 ? num : fail(field, "expected a number >= 0");
};

const requireIntegerInRange = (field: string, value: unknown, min: number, max: number): number => {
  const num = requireNumber(field, value);
  return Number.isInteger(num) && num >= min && num <= max
    ? num
    : fail(field, `expected an integer in [${min}, ${max}]`);
};

const requireAddress = (field: string, value: unknown): string => {
  const str = requireString(field, value);
  return ADDRESS_HEX.test(str) ? str : fail(field, "expected a 0x-prefixed 20-byte address");
};

const optionalString = (value: unknown): string | null =>
  typeof value === "string" && value.length > 0 ? value : null;

const requireEnum = <T extends string>(field: string, value: unknown, allowed: readonly T[]): T => {
  const str = requireString(field, value);
  return allowed.includes(str as T)
    ? (str as T)
    : fail(field, `expected one of ${allowed.join(" | ")}`);
};

const asArray = (field: string, value: unknown): unknown[] => {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : fail(field, "expected an array");
};

function parseUtility(field: string, value: unknown): UtilityBreakdown | null {
  if (value === undefined || value === null) return null;
  if (!isRecord(value)) return fail(field, "expected an object");
  return {
    cash_yield_bdt: requireNumber(`${field}.cash_yield_bdt`, value.cash_yield_bdt),
    expected_loss_bdt: requireNumber(`${field}.expected_loss_bdt`, value.expected_loss_bdt),
    volatility_cost_bdt: requireNumber(`${field}.volatility_cost_bdt`, value.volatility_cost_bdt),
    enforceable_benefit_bdt: requireNumber(
      `${field}.enforceable_benefit_bdt`,
      value.enforceable_benefit_bdt ?? 0,
    ),
    expected_cash_utility_bdt: requireNumber(
      `${field}.expected_cash_utility_bdt`,
      value.expected_cash_utility_bdt ?? value.expected_utility_bdt,
    ),
  };
}

function parseCnpMessage(field: string, value: unknown): CNPWallMessage {
  if (!isRecord(value)) return fail(field, "expected an object");
  return {
    round_num: requireIntegerInRange(`${field}.round_num`, value.round_num, 1, 3),
    sender_agent: requireEnum(`${field}.sender_agent`, value.sender_agent, AGENT_IDS),
    message_type: requireEnum(`${field}.message_type`, value.message_type, CNP_MESSAGE_TYPES),
    proposed_alpha: requireBoundedNumber(`${field}.proposed_alpha`, value.proposed_alpha, 0, 1),
    proposed_yield_apr_bps: requireNonNegative(
      `${field}.proposed_yield_apr_bps`,
      value.proposed_yield_apr_bps,
    ),
    expected_cash_utility_bdt: requireNumber(
      `${field}.expected_cash_utility_bdt`,
      value.expected_cash_utility_bdt ?? value.expected_utility_bdt,
    ),
    detail: requireString(`${field}.detail`, value.detail),
  };
}

function parsePeerVote(field: string, value: unknown): PeerAgentVote {
  if (!isRecord(value)) return fail(field, "expected an object");
  return {
    agent_id: requireEnum(`${field}.agent_id`, value.agent_id, AGENT_IDS),
    alpha_star: requireBoundedNumber(`${field}.alpha_star`, value.alpha_star, 0, 1),
    stake_bdt: requireNonNegative(`${field}.stake_bdt`, value.stake_bdt),
    decision: requireEnum(`${field}.decision`, value.decision, PEER_VOTE_DECISIONS),
    abstention_reason: optionalString(value.abstention_reason),
    utility: parseUtility(`${field}.utility`, value.utility),
    authorized_subsidy_bdt: requireNonNegative(
      `${field}.authorized_subsidy_bdt`,
      value.authorized_subsidy_bdt ?? 0,
    ),
  };
}

function parseZkProof(field: string, value: unknown): ZKCommitmentProof {
  if (!isRecord(value)) return fail(field, "expected an object");
  const commitment = requireString(`${field}.commitment_hex`, value.commitment_hex).replace(/^0x/, "");
  if (!COMPRESSED_POINT_HEX.test(commitment)) {
    fail(`${field}.commitment_hex`, "expected a compressed secp256k1 point");
  }
  const excess = requireString(
    `${field}.excess_commitment_hex`,
    value.excess_commitment_hex,
  ).replace(/^0x/, "");
  if (!COMPRESSED_POINT_HEX.test(excess)) {
    fail(`${field}.excess_commitment_hex`, "expected a compressed secp256k1 point");
  }
  const hmac = requireString(`${field}.psi_supplier_hmac_hex`, value.psi_supplier_hmac_hex).replace(
    /^0x/,
    "",
  );
  if (!SHA256_HEX.test(hmac)) fail(`${field}.psi_supplier_hmac_hex`, "expected 32 bytes of hex");

  return {
    commitment_hex: commitment,
    display_short_hex: requireString(`${field}.display_short_hex`, value.display_short_hex),
    excess_commitment_hex: excess,
    bit_range_proofs: asArray(`${field}.bit_range_proofs`, value.bit_range_proofs).map((bit, i) => {
      const path = `${field}.bit_range_proofs[${i}]`;
      if (!isRecord(bit)) return fail(path, "expected an object");
      return {
        bit_index: requireIntegerInRange(`${path}.bit_index`, bit.bit_index, 0, 15),
        commitment_point_hex: requireString(
          `${path}.commitment_point_hex`,
          bit.commitment_point_hex,
        ),
        e0_hex: requireString(`${path}.e0_hex`, bit.e0_hex),
        z0_hex: requireString(`${path}.z0_hex`, bit.z0_hex),
        e1_hex: requireString(`${path}.e1_hex`, bit.e1_hex),
        z1_hex: requireString(`${path}.z1_hex`, bit.z1_hex),
      };
    }),
    psi_supplier_hmac_hex: hmac,
    dscr_verified_ge_125: value.dscr_verified_ge_125 === true,
    supplier_kyb_verified: value.supplier_kyb_verified === true,
    collusion_entropy_pass: value.collusion_entropy_pass === true,
    fate_survival_prob_p: requireBoundedNumber(
      `${field}.fate_survival_prob_p`,
      value.fate_survival_prob_p,
      0,
      1,
    ),
  };
}

function parseRiskReport(field: string, value: unknown): RiskReport {
  if (!isRecord(value)) return fail(field, "expected an object");
  const nullableNumber = (key: string, raw: unknown): number | null =>
    raw === null || raw === undefined ? null : requireNumber(`${field}.${key}`, raw);
  const entropy = value.entropy_metrics ?? {};
  if (!isRecord(entropy)) fail(`${field}.entropy_metrics`, "expected an object");

  return {
    borrower_id: requireEnum(`${field}.borrower_id`, value.borrower_id, AGENT_IDS),
    status: requireEnum(`${field}.status`, value.status, RISK_REPORT_STATUSES),
    dscr: nullableNumber("dscr", value.dscr),
    gross_repayment_bdt: nullableNumber("gross_repayment_bdt", value.gross_repayment_bdt),
    projected_net_cashflow_bdt: nullableNumber(
      "projected_net_cashflow_bdt",
      value.projected_net_cashflow_bdt,
    ),
    entropy_metrics: Object.fromEntries(
      Object.entries(entropy).map(([key, raw]) => [
        key,
        requireNumber(`${field}.entropy_metrics.${key}`, raw),
      ]),
    ),
    data_root_hex: requireString(`${field}.data_root_hex`, value.data_root_hex),
    model_version: requireString(`${field}.model_version`, value.model_version),
    evidence_timestamp: requireNumber(`${field}.evidence_timestamp`, value.evidence_timestamp),
  };
}

function parseSignerProof(field: string, value: unknown): SignerProof {
  if (!isRecord(value)) return fail(field, "expected an object");
  return {
    agent_id: requireEnum(`${field}.agent_id`, value.agent_id, AGENT_IDS),
    name: requireString(`${field}.name`, value.name),
    role: requireString(`${field}.role`, value.role),
    address: requireAddress(`${field}.address`, value.address),
    signature: requireString(`${field}.signature`, value.signature),
    stake: optionalString(value.stake) ?? undefined,
  };
}

function parseTransactionResult(field: string, value: unknown): TransactionResult {
  if (!isRecord(value)) return fail(field, "expected an object");
  const txHash =
    value.tx_hash === null || value.tx_hash === undefined
      ? null
      : (() => {
          const hash = requireString(`${field}.tx_hash`, value.tx_hash);
          return BYTES32_HEX.test(hash)
            ? hash
            : fail(`${field}.tx_hash`, "expected a 0x-prefixed 32-byte hash");
        })();
  return {
    tx_mode: requireEnum(`${field}.tx_mode`, value.tx_mode, TRANSACTION_MODES) as TransactionMode,
    status: requireEnum(`${field}.status`, value.status, TRANSACTION_STATUSES) as TransactionStatus,
    userOpHash: optionalString(value.userOpHash),
    tx_hash: txHash,
    explorer_url: optionalString(value.explorer_url),
    simulation_id: optionalString(value.simulation_id),
    error: optionalString(value.error),
    signer_proofs:
      value.signer_proofs === undefined
        ? undefined
        : asArray(`${field}.signer_proofs`, value.signer_proofs).map((proof, i) =>
            parseSignerProof(`${field}.signer_proofs[${i}]`, proof),
          ),
  };
}

function parseLedger(field: string, value: unknown): FacilityLedger {
  if (!isRecord(value)) return fail(field, "expected an object");
  const optionalNumber = (key: string) =>
    value[key] === undefined || value[key] === null
      ? undefined
      : requireNumber(`${field}.${key}`, value[key]);
  return {
    facility_id: requireString(`${field}.facility_id`, value.facility_id),
    status: requireString(`${field}.status`, value.status),
    tenor_days: optionalNumber("tenor_days"),
    gross_repayment_bdt: optionalNumber("gross_repayment_bdt"),
    paid_bdt: optionalNumber("paid_bdt"),
    remaining_bdt: optionalNumber("remaining_bdt"),
    installments_count: optionalNumber("installments_count"),
    collateral_unlocked:
      value.collateral_unlocked === undefined ? undefined : value.collateral_unlocked === true,
    borrower_agent_id: optionalString(value.borrower_agent_id) ?? undefined,
    principal_bdt: optionalNumber("principal_bdt"),
    repayment_progress_pct: optionalNumber("repayment_progress_pct"),
    yield_distributed_bdt: optionalNumber("yield_distributed_bdt"),
    schedule: isRecord(value.schedule)
      ? {
          next_due_bdt: requireNumber(`${field}.schedule.next_due_bdt`, value.schedule.next_due_bdt),
          next_due_at:
            typeof value.schedule.next_due_at === "number" ? value.schedule.next_due_at : null,
        }
      : undefined,
  };
}

function parseInterceptLog(field: string, value: unknown): ZeroTrustInterceptLog {
  if (!isRecord(value)) return fail(field, "expected an object");
  return {
    incident_id: requireString(`${field}.incident_id`, value.incident_id),
    timestamp: requireString(`${field}.timestamp`, value.timestamp),
    threat_tier: requireString(`${field}.threat_tier`, value.threat_tier),
    reason: requireString(`${field}.reason`, value.reason),
    payload_digest: requireString(`${field}.payload_digest`, value.payload_digest),
    action_taken: optionalString(value.action_taken) ?? undefined,
  };
}

/** Parse an unknown API payload into the v1.1 execution result, or throw an actionable error. */
export function parseExecutionResult(input: unknown): EscrowExecutionResult {
  if (!isRecord(input)) fail("result", "expected an object");

  const status = requireString("status", input.status);
  if (!(DURABLE_STATES as readonly string[]).includes(status)) {
    fail(
      "status",
      `"${status}" is not a durable state; transient SUCCESS is never accepted (see interface-v1.json)`,
    );
  }

  return {
    facility_id: requireString("facility_id", input.facility_id),
    status: status as DurableState,
    // Traces end on a terminal durable state (e.g. SYBIL_WASH_COLLUSION_HOLD).
    fsm_trace: asArray("fsm_trace", input.fsm_trace).map((stage, i) =>
      requireEnum(`fsm_trace[${i}]`, stage, [...FSM_STAGES, ...DURABLE_STATES] as const),
    ),
    cnp_negotiation_log: asArray("cnp_negotiation_log", input.cnp_negotiation_log).map((msg, i) =>
      parseCnpMessage(`cnp_negotiation_log[${i}]`, msg),
    ),
    peer_votes: asArray("peer_votes", input.peer_votes).map((vote, i) =>
      parsePeerVote(`peer_votes[${i}]`, vote),
    ),
    zk_proof:
      input.zk_proof === null || input.zk_proof === undefined
        ? null
        : parseZkProof("zk_proof", input.zk_proof),
    risk_report:
      input.risk_report === null || input.risk_report === undefined
        ? null
        : parseRiskReport("risk_report", input.risk_report),
    principal_bdt: requireNonNegative("principal_bdt", input.principal_bdt),
    gross_repayment_bdt: requireNonNegative("gross_repayment_bdt", input.gross_repayment_bdt),
    net_supplier_payout_bdt: requireNonNegative(
      "net_supplier_payout_bdt",
      input.net_supplier_payout_bdt,
    ),
    capital_stack_bdt: requireNonNegative("capital_stack_bdt", input.capital_stack_bdt),
    tx_result:
      input.tx_result === null || input.tx_result === undefined
        ? null
        : parseTransactionResult("tx_result", input.tx_result),
    ledger:
      input.ledger === null || input.ledger === undefined
        ? null
        : parseLedger("ledger", input.ledger),
    intercept_logs: asArray("intercept_logs", input.intercept_logs).map((log, i) =>
      parseInterceptLog(`intercept_logs[${i}]`, log),
    ),
  };
}

// --- Evidence -> page receipt mapping -------------------------------------

export interface LiveCnpMessage {
  round: number;
  senderAgent: string;
  messageType: CnpMessageType;
  proposedAlpha: number;
  proposedYieldAprBps: number;
  expectedCashUtilityBdt: number;
  detail: string;
}

export interface LivePeerVote {
  agentId: string;
  alphaStar: number;
  stakeBdt: number;
  expectedCashUtilityBdt: number | null;
  decision: PeerVoteDecision;
  abstentionReason: string | null;
  authorizedSubsidyBdt: number;
  cashYieldBdt: number | null;
  expectedLossBdt: number | null;
  volatilityCostBdt: number | null;
}

export interface LiveSigner {
  agentId: string;
  name: string;
  role: string;
  address: string;
  signature: string;
  stake?: string;
}

export interface RepayReceipt {
  txMode: string;
  txHash: string | null;
  blockNumber: number;
  gasUsed?: number;
  explorerUrl: string | null;
  badge?: string;
  totalYieldBdt?: number;
  error?: string;
}

/**
 * The receipt the page renders. Display fields describe only what the parsed
 * result contains; absent chain evidence maps to `NOT_PRODUCED`, never to a
 * demo value.
 */
export interface LiveChainReceipt {
  facilityId: string;
  status: DurableState;
  fsmTrace: string[];
  tenorDays?: number;
  principalBdt: number;
  grossRepaymentBdt: number;
  netSupplierPayoutBdt: number;
  capitalStackBdt: number;
  dscr: number | null;
  riskReport: RiskReport | null;
  zkProof: ZKCommitmentProof | null;
  cnpLog: LiveCnpMessage[];
  peerVotes: LivePeerVote[];
  signers: LiveSigner[];
  txMode: TransactionMode | typeof NOT_PRODUCED;
  txStatus: TransactionStatus | typeof NOT_PRODUCED;
  txHash: string | null;
  explorerUrl: string | null;
  simulationId: string | null;
  chainError: string | null;
  ledger: FacilityLedger | null;
  interceptLogs: ZeroTrustInterceptLog[];
  /** Set by the page for custom requests; absent for preset scenarios. */
  isCustomLive?: boolean;
  customText?: string;
  /** Borrower intent this receipt was produced for (preset persona or custom request). */
  borrowerAgentId?: string;
  supplierName?: string;
  rawOcrText?: string;
  perceptionSource?: string;
  /** Block reason when the run was stopped; absent when nothing was intercepted. */
  interceptReason?: string;
  /** The server's block code for a stopped run (result-level `error`, e.g. TIER2_INSUFFICIENT_DSCR). */
  blockReason?: string;
  mdrFeeBdt?: number;
  error?: string;
  repayReceipt?: RepayReceipt;
}

const toLiveCnpMessage = (msg: CNPWallMessage): LiveCnpMessage => ({
  round: msg.round_num,
  senderAgent: msg.sender_agent,
  messageType: msg.message_type,
  proposedAlpha: msg.proposed_alpha,
  proposedYieldAprBps: msg.proposed_yield_apr_bps,
  expectedCashUtilityBdt: msg.expected_cash_utility_bdt,
  detail: msg.detail,
});

const toLivePeerVote = (vote: PeerAgentVote): LivePeerVote => ({
  agentId: vote.agent_id,
  alphaStar: vote.alpha_star,
  stakeBdt: vote.stake_bdt,
  expectedCashUtilityBdt: vote.utility?.expected_cash_utility_bdt ?? null,
  decision: vote.decision,
  abstentionReason: vote.abstention_reason,
  authorizedSubsidyBdt: vote.authorized_subsidy_bdt,
  cashYieldBdt: vote.utility?.cash_yield_bdt ?? null,
  expectedLossBdt: vote.utility?.expected_loss_bdt ?? null,
  volatilityCostBdt: vote.utility?.volatility_cost_bdt ?? null,
});

/** A stored bidding log (GET /api/kendra/negotiations/:id), checked against the same v1.1 contract as a live run. */
export function parseNegotiationLog(cnpLog: unknown, peerVotes: unknown): { cnpLog: LiveCnpMessage[]; peerVotes: LivePeerVote[] } {
  return {
    cnpLog: asArray("cnp_negotiation_log", cnpLog).map((m, i) => toLiveCnpMessage(parseCnpMessage(`cnp_negotiation_log[${i}]`, m))),
    peerVotes: asArray("peer_votes", peerVotes).map((v, i) => toLivePeerVote(parsePeerVote(`peer_votes[${i}]`, v))),
  };
}

export function toLiveChainReceipt(result: EscrowExecutionResult): LiveChainReceipt {
  const tx = result.tx_result;
  return {
    facilityId: result.facility_id,
    status: result.status,
    fsmTrace: result.fsm_trace,
    tenorDays: result.ledger?.tenor_days,
    principalBdt: result.principal_bdt,
    grossRepaymentBdt: result.gross_repayment_bdt,
    netSupplierPayoutBdt: result.net_supplier_payout_bdt,
    capitalStackBdt: result.capital_stack_bdt,
    dscr: result.risk_report?.dscr ?? null,
    riskReport: result.risk_report,
    zkProof: result.zk_proof,
    cnpLog: result.cnp_negotiation_log.map(toLiveCnpMessage),
    peerVotes: result.peer_votes.map(toLivePeerVote),
    signers: (tx?.signer_proofs ?? []).map((proof) => ({
      agentId: proof.agent_id,
      name: proof.name,
      role: proof.role,
      address: proof.address,
      signature: proof.signature,
      stake: proof.stake,
    })),
    txMode: tx?.tx_mode ?? NOT_PRODUCED,
    txStatus: tx?.status ?? NOT_PRODUCED,
    txHash: tx?.tx_hash ?? null,
    explorerUrl: tx?.explorer_url ?? null,
    simulationId: tx?.simulation_id ?? null,
    chainError: tx?.error ?? null,
    ledger: result.ledger,
    interceptLogs: result.intercept_logs,
    interceptReason: result.intercept_logs[0]?.reason,
    mdrFeeBdt:
      result.net_supplier_payout_bdt > 0
        ? Number((result.principal_bdt - result.net_supplier_payout_bdt).toFixed(2))
        : undefined,
    error: tx?.error ?? undefined,
  };
}

/** True when the run produced downstream peer evidence (negotiation and votes). */
export const hasNegotiationEvidence = (receipt: LiveChainReceipt | undefined): boolean =>
  Boolean(receipt && receipt.cnpLog.length > 0 && receipt.peerVotes.length > 0);

/** True when a proof was actually produced and verified for this run. */
export const hasVerifiedProof = (receipt: LiveChainReceipt | undefined): boolean =>
  Boolean(
    receipt?.zkProof &&
      receipt.zkProof.bit_range_proofs.length > 0 &&
      receipt.zkProof.dscr_verified_ge_125,
  );

/** A receipt that carries no execution evidence, only the error that explains why. */
export const withoutEvidence = (message: string): LiveChainReceipt => ({
  facilityId: "",
  status: "INSUFFICIENT_EVIDENCE",
  fsmTrace: [],
  principalBdt: 0,
  grossRepaymentBdt: 0,
  netSupplierPayoutBdt: 0,
  capitalStackBdt: 0,
  dscr: null,
  riskReport: null,
  zkProof: null,
  cnpLog: [],
  peerVotes: [],
  signers: [],
  txMode: NOT_PRODUCED,
  txStatus: NOT_PRODUCED,
  txHash: null,
  explorerUrl: null,
  simulationId: null,
  chainError: message,
  ledger: null,
  interceptLogs: [],
  error: message,
});
