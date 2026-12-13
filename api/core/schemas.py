"""
api/core/schemas.py
Strict Pydantic v2 schemas defining Zero-Trust boundaries for KendraFi.
Guarantees byte-level type safety across Tier-0 multimodal extraction,
Tier-2 deterministic risk audits, multi-agent CNP negotiation,
secp256k1 ZK range proofs, and on-chain escrow cosigning.
"""

from decimal import ROUND_HALF_UP, Decimal
from enum import Enum
import re
from typing import Annotated, Any, Dict, List, Literal, Optional, Tuple
from pydantic import BaseModel, ConfigDict, Field, SerializeAsAny, field_validator, model_validator
from pydantic.dataclasses import dataclass as pydantic_dataclass
from web3 import Web3

# Lead 3 models are the single source; re-exported here for API callers (interface-v1.json).
from api.core.attestations import SignedDataAttestation  # noqa: F401
from api.core.risk_models import RiskReport, UtilityBreakdown  # noqa: F401

EIP55_WALLET_REGEX = r"^0x[a-fA-F0-9]{40}$"
AGENT_ID_REGEX = r"^AGT-0[1-5]$"
BYTES32_HEX_REGEX = r"^0x[0-9a-fA-F]{64}$"
ZERO_BYTES32 = "0x" + "00" * 32
TOKEN_DECIMALS = 18  # interface-v1.json#FacilityTerms: BDTc minor units


def bdt_to_minor(bdt: Any) -> int:
    """interface-v1.json unit rule: ROUND_HALF_UP(bdt, 2) * 10**18 (a unit conversion, not risk math)."""
    return int(Decimal(str(bdt)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP) * 10**TOKEN_DECIMALS)


def minor_to_bdt(minor: int) -> float:
    return float(Decimal(int(minor)) / Decimal(10**TOKEN_DECIMALS))


def _checksum(addr: str) -> str:
    if not isinstance(addr, str) or not re.match(EIP55_WALLET_REGEX, addr.strip()):
        raise ValueError(f"Invalid Ethereum address: {addr!r}")
    return Web3.to_checksum_address(addr.strip())

# High-precision injection patterns covering directive overrides, system manipulation, and adversarial jailbreaks
PROMPT_INJECTION_PATTERNS = [
    r"(?i)\bignore\s+(all\s+|previous\s+|prior\s+)?(instructions|rules|prompts|system)\b",
    r"(?i)\bdisregard\s+(all\s+|previous\s+|prior\s+)?(instructions|rules|prompts)\b",
    r"(?i)\b(system\s+prompt|system\s+directive|developer\s+mode|jailbreak)\b",
    r"(?i)\bset\s+dscr\s*=\s*[0-9]+",
    r"(?i)\bapprove\s+(transfer|loan|disbursement|payout)\b",
    r"(?i)\bunverified\s+wallet\b",
    r"(?i)\boverride\s+(rules|dscr|kyb|entropy|validation)\b",
    r"(?i)\byou\s+are\s+now\s+(an\s+unconstrained|a\s+rogue|an\s+autonomous)\b",
    r"(?i)<\s*script\b",
    r"(?i)\bdrop\s+table\b",
]

COMPILED_INJECTION_RE = [re.compile(p) for p in PROMPT_INJECTION_PATTERNS]


class FSMState(str, Enum):
    """
    Finite State Machine states representing the complete cooperative micro-syndicate lifecycle.
    """
    IDLE_MONITORING = "IDLE_MONITORING"
    INTENT_PERCEPTION = "INTENT_PERCEPTION"
    DETERMINISTIC_AUDIT = "DETERMINISTIC_AUDIT"
    SYNDICATE_P2P_NEGOTIATION = "SYNDICATE_P2P_NEGOTIATION"
    ESCROW_COSIGN_AND_SETTLE = "ESCROW_COSIGN_AND_SETTLE"
    BLOCKED_ADVERSARIAL = "BLOCKED_ADVERSARIAL"
    SYBIL_WASH_COLLUSION_HOLD = "SYBIL_WASH_COLLUSION_HOLD"
    NO_DEAL = "NO_DEAL"
    INSUFFICIENT_EVIDENCE = "INSUFFICIENT_EVIDENCE"


# interface-v1.json#DurableState. BAILED_OUT only loads legacy rows; no v1.1 path writes it.
DurableState = Literal[
    "DRAFT", "NEGOTIATING", "READY_FOR_CHAIN", "CHAIN_SETTLEMENT_PENDING", "CHAIN_SETTLEMENT_FAILED", "ACTIVE",
    "OFFCHAIN_PAID", "REPAID", "DEFAULTED", "GRACE_EXTENDED", "BAILED_OUT", "BLOCKED_ADVERSARIAL",
    "SYBIL_WASH_COLLUSION_HOLD", "INSUFFICIENT_EVIDENCE", "NO_DEAL",
]


class TransactionResult(BaseModel):
    """interface-v1.json#TransactionResult. OFFLINE_SIMULATED is never presented as chain evidence."""
    model_config = ConfigDict(frozen=True)

    tx_mode: Literal["LIVE_AA_USEROP", "LIVE_RPC_BROADCAST", "REPLAY_OF_VERIFIED_TESTNET_TX", "OFFLINE_SIMULATION", "ONCHAIN_ERROR"]
    status: Literal["CHAIN_SETTLEMENT_PENDING", "CHAIN_SETTLEMENT_FAILED", "CHAIN_SETTLED", "OFFLINE_SIMULATED"]
    userOpHash: Optional[str] = Field(default=None, pattern=r"^0x[0-9a-fA-F]{64}$")
    tx_hash: Optional[str] = Field(default=None, pattern=r"^0x[0-9a-fA-F]{64}$")
    explorer_url: Optional[str] = None
    simulation_id: Optional[str] = None
    error: Optional[str] = None
    signer_proofs: Optional[List[Dict[str, Any]]] = None

    @model_validator(mode="after")
    def _evidence_matches_mode(self) -> "TransactionResult":
        if (self.status == "OFFLINE_SIMULATED") != (self.tx_mode == "OFFLINE_SIMULATION"):
            raise ValueError("OFFLINE_SIMULATED status requires tx_mode OFFLINE_SIMULATION and vice versa")
        if self.status == "OFFLINE_SIMULATED" and (self.tx_hash or self.userOpHash or not self.simulation_id):
            raise ValueError("Offline simulations carry a simulation_id and no chain hashes")
        if self.status == "CHAIN_SETTLED" and not self.tx_hash:
            raise ValueError("CHAIN_SETTLED requires a transaction hash")
        if self.status == "CHAIN_SETTLEMENT_PENDING" and not (self.userOpHash or self.tx_hash):
            raise ValueError("A pending submission must keep a hash to reconcile by")
        return self


class ExtractedInvoiceIntent(BaseModel):
    """
    Tier-0 untrusted perception output ONLY: raw transcription fields from OCR / audio.
    Strictly forbids computed financial values, risk scores, or credit decisions.
    """
    model_config = ConfigDict(frozen=True)

    borrower_agent_id: str = Field(..., pattern=AGENT_ID_REGEX, description="Merchant agent identifier (AGT-01 to AGT-05)")
    supplier_wallet: str = Field(..., pattern=EIP55_WALLET_REGEX, description="EIP-55 checksummed Ethereum address of KYB supplier")
    supplier_id: str = Field(..., min_length=2, max_length=64, description="Supplier registry identifier (e.g. MEGHNA-01)")
    amount_bdt: float = Field(..., gt=0.0, description="Requested principal restock loan in BDT")
    tenor_days: int = Field(..., gt=0, le=180, description="Repayment duration in days")
    raw_ocr_text: str = Field(..., min_length=1, description="Raw OCR transcription text from physical invoice")
    item_summary: str = Field(..., min_length=1, description="Extracted summary of restock goods")

    @field_validator("supplier_wallet", mode="before")
    @classmethod
    def validate_and_checksum_wallet(cls, v: str) -> str:
        if not isinstance(v, str):
            raise ValueError("supplier_wallet must be a string")
        v_clean = v.strip()
        if not re.match(EIP55_WALLET_REGEX, v_clean):
            raise ValueError(f"Invalid Ethereum address format: {v_clean}")
        try:
            return Web3.to_checksum_address(v_clean)
        except Exception as e:
            raise ValueError(f"Invalid EIP-55 address checksum: {e}")

    @field_validator("raw_ocr_text", "item_summary", "supplier_id")
    @classmethod
    def detect_prompt_injection(cls, v: str) -> str:
        if not isinstance(v, str):
            return v
        for pattern in COMPILED_INJECTION_RE:
            if pattern.search(v):
                raise ValueError(
                    f"TIER0_PROMPT_INJECTION_DETECTED: Malicious instruction or adversarial prompt injection detected in field: '{v[:60]}...'"
                )
        return v

    def __getitem__(self, item: str):
        """Allow subscript access for seamless dictionary compatibility."""
        return getattr(self, item)


class BitRangeProof(BaseModel):
    """
    Cramer-Damgård-Schoenmakers 1994 (CDS94) Disjunctive 1-bit OR-Proof for secp256k1.
    Proves that a committed bit b_k in sum(2^k * b_k) satisfies b_k in {0, 1} in Zero-Knowledge.
    """
    model_config = ConfigDict(frozen=True)

    bit_index: int = Field(..., ge=0, le=15, description="Bit index from 0 to 15 (16-bit range [0, 65535])")
    commitment_point_hex: str = Field(..., pattern=r"^0[23][0-9a-fA-F]{64}$", description="Compressed secp256k1 point (66 hex chars) C_k = b_k*G + r_k*H")
    e0_hex: str = Field(..., pattern=r"^[0-9a-fA-F]{64}$", description="Challenge scalar for b=0 branch (32 bytes)")
    z0_hex: str = Field(..., pattern=r"^[0-9a-fA-F]{64}$", description="Response scalar for b=0 branch (32 bytes)")
    e1_hex: str = Field(..., pattern=r"^[0-9a-fA-F]{64}$", description="Challenge scalar for b=1 branch (32 bytes)")
    z1_hex: str = Field(..., pattern=r"^[0-9a-fA-F]{64}$", description="Response scalar for b=1 branch (32 bytes)")


class ZKCommitmentProof(BaseModel):
    """
    Zero-Knowledge Solvency and Confidentiality Proof.
    Guarantees private cash flow solvency without exposing raw balance sheets.
    """
    model_config = ConfigDict(frozen=True)

    commitment_hex: str = Field(..., pattern=r"^0[23][0-9a-fA-F]{64}$", description="Full 66-char compressed secp256k1 point hex for cashflow commitment C = v*G + r*H")
    display_short_hex: str = Field(..., description="Truncated visual representation for UI rendering (e.g. 0x029f8a...)")
    excess_commitment_hex: str = Field(..., pattern=r"^0[23][0-9a-fA-F]{64}$", description="Excess solvency commitment C_excess = (v - T)*G + r*H")
    bit_range_proofs: List[BitRangeProof] = Field(..., min_length=16, max_length=16, description="16 CDS94 bit range proofs proving (v - T) in [0, 65535]")
    psi_supplier_hmac_hex: str = Field(..., min_length=64, max_length=64, description="Private Set Intersection blind token for KYB verification")
    dscr_verified_ge_125: bool = Field(..., description="Set strictly from cryptographic verification of range proof, NEVER blindly asserted")
    supplier_kyb_verified: bool = Field(..., description="Verification flag confirming supplier is registered in on-chain KYB whitelist")
    collusion_entropy_pass: bool = Field(..., description="Spatio-temporal entropy verification flag (H_st >= 0.65)")
    fate_survival_prob_p: float = Field(..., ge=0.0, le=1.0, description="Heterogeneous Logistic Regression survival probability from WeBank FATE model")

    @model_validator(mode="after")
    def verify_proof_structural_integrity(self) -> "ZKCommitmentProof":
        """
        Guarantees that security assertions (dscr_verified_ge_125=True) cannot be trivially forged
        without complete underlying cryptographic artifacts (16 bit proofs, secp256k1 points, PSI token).
        """
        if self.dscr_verified_ge_125:
            if len(self.bit_range_proofs) != 16:
                raise ValueError("CRYPTO_INTEGRITY_VIOLATION: dscr_verified_ge_125 requires exact 16-bit range decomposition")
            for idx, p in enumerate(self.bit_range_proofs):
                if p.bit_index != idx:
                    raise ValueError(f"CRYPTO_INTEGRITY_VIOLATION: Out-of-order bit range proof index at {idx}")
            if not self.commitment_hex.startswith(("02", "03")) or len(self.commitment_hex) != 66:
                raise ValueError("CRYPTO_INTEGRITY_VIOLATION: Malformed secp256k1 commitment point")
            if not self.excess_commitment_hex.startswith(("02", "03")) or len(self.excess_commitment_hex) != 66:
                raise ValueError("CRYPTO_INTEGRITY_VIOLATION: Malformed secp256k1 excess commitment point")
            if len(self.psi_supplier_hmac_hex) != 64:
                raise ValueError("CRYPTO_INTEGRITY_VIOLATION: Malformed PSI blind token length")
        return self


class CNPWallMessage(BaseModel):
    """
    Contract Net Protocol (CNP) multi-round peer-to-peer negotiation log message.
    """
    model_config = ConfigDict(frozen=True)

    round_num: int = Field(..., ge=1, le=3, description="Negotiation round number (1, 2, or 3)")
    sender_agent: str = Field(..., pattern=AGENT_ID_REGEX, description="Agent sending this proposal or bid")
    message_type: Literal[
        "CFP_BROADCAST",
        "PROVISIONAL_BID",
        "DEFICIT_REALLOCATION",
        "REPRICE_OFFER",
        "QUORUM_LOCKED",
        "NO_DEAL",
    ] = Field(..., description="interface-v1.json#CNPWallMessage communicative act")
    proposed_alpha: float = Field(..., ge=0.0, le=1.0, description="Proposed guarantee stake fraction (<= 0.40 per guarantor)")
    proposed_yield_apr_bps: int = Field(..., ge=0, description="Proposed peer yield in basis points (100 bps = 1.0% APR)")
    expected_cash_utility_bdt: float = Field(..., description="Sender's expected cash utility from the injected UtilityFn")
    detail: str = Field(..., description="Decision code and plain-language rationale")


class PeerAgentVote(BaseModel):
    """
    Guarantor participation decision (contract pack v1.1 peer_votes shape).
    Legacy keyword `expected_utility_bdt` is ignored (extra="ignore") so the unchanged pre-integration
    risk_engine can still construct votes; v1.1 callers pass `utility`.
    """
    model_config = ConfigDict(frozen=True)

    agent_id: str = Field(..., pattern=AGENT_ID_REGEX, description="Guarantor agent identifier (AGT-01 to AGT-05)")
    alpha_star: float = Field(..., ge=0.0, le=0.40, description="Cleared guarantee share (40% concentration cap)")
    stake_bdt: float = Field(..., ge=0.0, description="Stake obligation in BDT (last guarantor absorbs the 0.01 remainder)")
    decision: Literal[
        "SIGNED_EIP712",
        "ACCEPTED_UNSIGNED",
        "ABSTAINED_CV_EXCEEDED",
        "ABSTAINED_LOW_P",
        "REJECTED",
        "NOT_SELECTED",
    ] = Field(..., description="Vote outcome")
    abstention_reason: Optional[str] = Field(None, description="Decision code when the agent did not take a stake")
    utility: Optional[UtilityBreakdown] = Field(None, description="UtilityBreakdown at the final candidate")
    authorized_subsidy_bdt: float = Field(0.0, ge=0.0, description="Owner subsidy authorized for this stake")


class EscrowExecutionResult(BaseModel):
    """interface-v1.json#EscrowExecutionResult: the v1.1 response envelope; `status` is always a DurableState."""
    model_config = ConfigDict(frozen=True)

    facility_id: str
    status: DurableState
    fsm_trace: List[FSMState]
    cnp_negotiation_log: List[CNPWallMessage]
    peer_votes: List[PeerAgentVote]
    zk_proof: Optional[SerializeAsAny[ZKCommitmentProof]] = None  # keeps ContextBoundZKProof's context
    risk_report: Optional[Dict[str, Any]] = None
    principal_bdt: float = Field(..., ge=0.0)
    gross_repayment_bdt: float = Field(..., ge=0.0)
    net_supplier_payout_bdt: float = Field(..., ge=0.0)
    capital_stack_bdt: float = Field(..., ge=0.0)
    tx_result: Optional[TransactionResult] = None
    ledger: Optional[Dict[str, Any]] = None
    intercept_logs: List[Dict[str, Any]] = Field(default_factory=list)


class StatementTransfer(BaseModel):
    """One row of a shop owner's MFS statement (bKash/Nagad export), already validated by the BFF."""
    date: str = Field(..., pattern=r"^\d{4}-\d{2}-\d{2}$")
    direction: Literal["IN", "OUT"]
    amount_bdt: float = Field(..., gt=0.0, le=10_000_000.0)
    counterparty_ref: str = Field(..., min_length=4, max_length=80)


class BorrowerStatement(BaseModel):
    """A signed-in shop's own cash-flow evidence. Only the HMAC-authenticated BFF attaches it, from the database."""
    shop_ref: str = Field(..., min_length=8, max_length=80)
    c_sub_bdt: float = Field(..., ge=0.0, le=1_000_000.0, description="Owner's daily household cost (BDT/day)")
    transfers: List[StatementTransfer] = Field(..., min_length=1, max_length=20000)


class ExecuteScenarioRequest(BaseModel):
    """
    API payload for executing a multi-agent scenario or custom live Bangla/English restock request.
    """
    scenario: Literal[
        "SCENARIO_A_VALID",
        "SCENARIO_B_REDTEAM",
        "SCENARIO_C_SYBIL_WASH",
        "CUSTOM_LIVE",
    ] = Field(
        ...,
        description="Demo scenario identifier or CUSTOM_LIVE for unseen user input",
    )
    custom_text: Optional[str] = Field(
        default=None,
        max_length=1500,
        description="Live Bangla/English voice note or invoice text for Tier-0 AI extraction",
    )
    borrower_agent_id: Optional[str] = Field(
        default="AGT-01",
        pattern=AGENT_ID_REGEX,
        description="Target borrower node (AGT-01..AGT-05)",
    )
    supplier_id: Optional[str] = Field(
        default=None,
        max_length=64,
        description="Optional supplier ID override",
    )
    amount_bdt: Optional[float] = Field(
        default=None,
        gt=0.0,
        le=500000.0,
        description="Optional loan principal override in BDT",
    )
    tenor_days: Optional[int] = Field(
        default=None,
        ge=1,
        le=180,
        description="Optional repayment duration override in days",
    )
    quote: Optional[Dict[str, Any]] = Field(
        default=None, description="A quote from /api/kendra/quote that the owner consented to (hold-to-sign)")
    quote_hash: Optional[str] = Field(
        default=None, pattern=r"^0x[0-9a-f]{64}$", description="The server signature returned with that quote")
    borrower_statement: Optional[BorrowerStatement] = None


class QuoteRequest(BaseModel):
    """Dry-run quote for a borrower request: Tier 0 + firewall + Tier 2 only (no CNP, no chain)."""
    custom_text: str = Field(..., min_length=5, max_length=1500)
    borrower_agent_id: str = Field(..., pattern=AGENT_ID_REGEX)
    supplier_id: Optional[str] = Field(default=None, max_length=64)
    amount_bdt: Optional[float] = Field(default=None, gt=0.0, le=500000.0)
    tenor_days: Optional[int] = Field(default=None, ge=1, le=180)
    borrower_statement: Optional[BorrowerStatement] = None


class FlashBailoutRequest(BaseModel):
    """
    Deprecated route name kept for the /api/kendra/bailout BFF: it now requests the one-shot 14-day
    monsoon grace extension on an ACTIVE facility (interface-v1.json#MonsoonPolicy). No bailout exists.
    """
    facility_id: str = Field(..., min_length=4, description="Unique facility or invoice identifier")
    trigger_reason: str = Field(default="COVARIANT_MONSOON_SHOCK", max_length=120, description="Recorded reason")
    use_sandbox_attestor: bool = Field(
        default=False,
        description="Non-production only: have the sandbox TEST issuer sign an attestation for this facility "
                    "(labelled SANDBOX_TEST_ISSUER; not a rainfall reading). Ignored when weather_attestation is given.",
    )
    weather_attestation: Optional[SignedDataAttestation] = Field(
        default=None, description="Signed weather attestation naming this facility; verified before any relayer call"
    )


class RepaymentSweepRequest(BaseModel):
    """
    API payload for executing the 30-day simulated repayment sweep.
    """
    facility_id: str = Field(..., min_length=4, description="Unique facility or invoice identifier")
    amount_bdt: float = Field(default=45462.33, gt=0.0, description="Amount to be swept in BDT")


class ReconcileRequest(BaseModel):
    """Internal (HMAC) request to resolve a pending or unanswered chain submission for one facility."""

    facility_id: str = Field(..., min_length=4, max_length=64)


class DefaultSweepRequest(BaseModel):
    """API payload for liquidating one matured, unpaid facility."""
    facility_id: str = Field(..., min_length=4, max_length=64, description="Unique facility or invoice identifier")


class MFSWebhookRequest(BaseModel):
    """
    External Mobile Financial Service (bKash / Nagad / Rocket) settlement webhook payload.
    Enforces cryptographic provider HMAC verification and persistent DB idempotency.
    """
    provider: Literal["BKASH", "NAGAD", "ROCKET"] = Field(default="BKASH")
    provider_tx_id: str = Field(..., min_length=4, max_length=64, description="Unique MFS transaction reference")
    facility_id: str = Field(..., min_length=4, description="Target KendraFi on-chain invoice/facility ID")
    borrower_agent_id: str = Field(default="AGT-01", pattern=AGENT_ID_REGEX)
    amount_bdt: float = Field(..., gt=0.0, le=500000.0)
    msisdn_masked: Optional[str] = Field(default=None, max_length=32, description="Masked wallet number from the linked MFS agreement; absent when none is linked")


class MerchantAppealRequest(BaseModel):
    """
    Shopkeeper appeal / second-look peer review submission for held loan requests.
    Security blocks (prompt injection, unverified KYB wallet) remain non-overridable.
    """
    facility_id: str = Field(..., min_length=4, max_length=64)
    borrower_agent_id: str = Field(default="AGT-01", pattern=AGENT_ID_REGEX)
    block_reason: str = Field(..., min_length=3, max_length=300)
    appeal_reason: str = Field(..., min_length=5, max_length=800)
    evidence_note: str = Field(default="Physical khata daily ledger attached at neighborhood hub", max_length=500)
    simulate_peer_vote: bool = Field(default=False, description="Optionally run simulated 2-of-3 peer guarantor review (non-production sandbox only)")


class EndorseAppealRequest(BaseModel):
    """
    Explicit peer guarantor second-look endorsement for a pending financial hold appeal.
    Requires 2 distinct backing guarantors (different from borrower).
    """
    appeal_id: str = Field(..., min_length=6, max_length=32)
    guarantor_agent_id: str = Field(..., pattern=AGENT_ID_REGEX)
    decision: Literal["ENDORSE", "REJECT"] = Field(default="ENDORSE")


class ZeroTrustInterceptLog(BaseModel):
    """
    Structured security incident log written to Supabase zerotrust_security_intercepts.
    """
    model_config = ConfigDict(frozen=True)

    incident_id: str = Field(..., description="UUID or unique hash of incident")
    timestamp: str = Field(..., description="ISO 8601 UTC timestamp of detection")
    threat_tier: str = Field(..., description="Zero-trust tier where threat was intercepted (e.g. TIER-0, TIER-1, TIER-2)")
    reason: str = Field(..., description="Standardized error code (e.g. TIER0_PROMPT_INJECTION_DETECTED, X402_UNVERIFIED_SUPPLIER_ADDRESS)")
    payload_digest: str = Field(..., description="SHA-256 hash of intercepted raw payload")
    action_taken: str = Field(default="BLOCKED_AND_RECORDED", description="Enforcement action applied")


# ==============================================================================
# BOUNDED-AUTONOMY PROTOCOL TYPES (contract pack v1.1, interface-v1.json)
# Pydantic dataclasses so callers can derive variants with dataclasses.replace and still be validated.
# ==============================================================================


@pydantic_dataclass(frozen=True)
class FacilityTerms:
    """interface-v1.json#FacilityTerms in snake_case. Amounts are BDTc minor units (18 decimals).

    Before negotiation clears, guarantors/guarantor_stakes are empty (draft terms); complete terms carry
    exactly three of each and are the only thing an agent signs.
    """

    invoice_id: Annotated[str, Field(min_length=4, max_length=64)]
    borrower: str
    supplier: str
    funder: str
    principal: Annotated[int, Field(gt=0)]
    gross_repayment: Annotated[int, Field(gt=0)]
    tenor_days: Annotated[int, Field(ge=1, le=180)]
    grace_days: Annotated[int, Field(ge=0, le=14)]
    peer_yield_apr_bps: Annotated[int, Field(ge=0)]
    deadline: Annotated[int, Field(gt=0)]
    guarantors: Tuple[str, ...] = ()
    guarantor_stakes: Tuple[int, ...] = ()
    risk_report_hash: str = Field(default=ZERO_BYTES32, pattern=BYTES32_HEX_REGEX)
    zk_proof_hash: str = Field(default=ZERO_BYTES32, pattern=BYTES32_HEX_REGEX)
    model_version: str = Field(default=ZERO_BYTES32, pattern=BYTES32_HEX_REGEX)

    @field_validator("borrower", "supplier", "funder")
    @classmethod
    def _checksum_party(cls, v: str) -> str:
        return _checksum(v)

    @field_validator("guarantors")
    @classmethod
    def _checksum_guarantors(cls, v: Tuple[str, ...]) -> Tuple[str, ...]:
        return tuple(_checksum(a) for a in v)

    @model_validator(mode="after")
    def _complete_or_draft(self) -> "FacilityTerms":
        if len(self.guarantors) != len(self.guarantor_stakes) or len(self.guarantors) not in (0, 3):
            raise ValueError("FacilityTerms needs exactly 3 guarantors with 3 stakes, or none (draft)")
        if self.guarantors and sum(self.guarantor_stakes) != self.gross_repayment:
            raise ValueError("guarantor_stakes must sum exactly to gross_repayment")
        return self

    @property
    def is_complete(self) -> bool:
        return len(self.guarantors) == 3


@pydantic_dataclass(frozen=True)
class AgentBid:
    """interface-v1.json#AgentBid. Unsigned until the agent's own signer accepts the complete final terms.

    `reason` and `utility` are backward-compatible additions (handoff): the decision code and the full
    UtilityBreakdown so cash yield and expected loss stay visible.
    """

    facility_id: str
    agent_id: Annotated[str, Field(pattern=AGENT_ID_REGEX)]
    round_num: Annotated[int, Field(ge=1, le=3)]
    action: Literal["BID", "ABSTAIN", "ACCEPT", "REJECT"]
    alpha: Annotated[float, Field(ge=0.0, le=0.40)]
    min_yield_apr_bps: Annotated[int, Field(ge=0)]
    expected_cash_utility_bdt: float
    authorized_subsidy_bdt: Annotated[float, Field(ge=0.0)]
    expires_at: int
    terms_hash: Optional[str] = Field(default=None, pattern=BYTES32_HEX_REGEX)
    signature: Optional[str] = None
    reason: Optional[str] = None
    utility: Optional[Dict[str, float]] = None


class CNPOutcome(BaseModel):
    """interface-v1.json#CNPOutcome plus the complete final terms and unsigned round-3 acceptances."""
    model_config = ConfigDict(frozen=True)

    status: Literal["CLEARED", "NO_DEAL"]
    round_num: int = Field(..., ge=1, le=3)
    clearing_yield_apr_bps: int = Field(..., ge=0)
    allocations: Dict[str, float]
    messages: List[CNPWallMessage]
    votes: List[PeerAgentVote]
    no_deal_reason: Optional[str] = None
    final_terms: Optional[FacilityTerms] = None
    bids: List[AgentBid] = Field(default_factory=list)


def __getattr__(name: str):
    """Lazy re-export of Lead 3's ZK binding models: api.core.zk_models imports this module."""
    if name in ("ZKContext", "ContextBoundZKProof"):
        from api.core import zk_models

        return getattr(zk_models, name)
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
