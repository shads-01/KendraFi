"""Per-agent signing boundary (B3).

Each agent signer reads only its own session key from its own environment variable
(`AGT_0N_SESSION_PRIVATE_KEY`) at call time. There is no key dictionary and no fallback key: a missing
key fails closed for that agent only. The signer re-checks its own public mandate against the complete
final terms before signing the full-terms EIP-712 struct:

    BorrowerIntent(bytes32 termsHash,address borrower)
    GuaranteeStake(bytes32 termsHash,address guarantor,uint256 stakeAmount)

Run as its own process: `python -m api.agents.signer --agent AGT-04` (JSON on stdin/stdout).
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from dataclasses import asdict, dataclass
from decimal import Decimal
from typing import Mapping, Optional

from eth_abi import encode
from eth_account import Account
from eth_account.messages import encode_typed_data
from web3 import Web3

from api.agents.policy import AgentPolicy, load_agent_policies
from api.core.schemas import FacilityTerms

FACILITY_TERMS_TYPEHASH = Web3.keccak(text=(
    "FacilityTerms(bytes32 invoiceId,address borrower,address supplier,address funder,uint256 principal,"
    "uint256 grossRepayment,uint256 tenorDays,uint256 graceDays,uint256 peerYieldAprBps,uint256 deadline,"
    "address[3] guarantors,uint256[3] guarantorStakes,bytes32 riskReportHash,bytes32 zkProofHash,bytes32 modelVersion)"
))
MESSAGE_TYPES = {
    "BorrowerIntent": [{"name": "termsHash", "type": "bytes32"}, {"name": "borrower", "type": "address"}],
    "GuaranteeStake": [{"name": "termsHash", "type": "bytes32"}, {"name": "guarantor", "type": "address"},
                       {"name": "stakeAmount", "type": "uint256"}],
}
STAKE_TOLERANCE_MINOR = 10**16  # 0.01 BDT: the last guarantor absorbs the rounding remainder


class AgentKeyUnavailable(RuntimeError):
    """This agent's own key is absent or does not match its registered session address."""


class MandateViolation(ValueError):
    """The terms fall outside the signing agent's own mandate."""


@dataclass(frozen=True)
class AgentSignature:
    agent_id: str
    role: str  # BorrowerIntent | GuaranteeStake
    signer_address: str
    terms_hash: str
    stake_amount: Optional[int]
    signature: str


def _hex(b: bytes) -> str:
    return "0x" + bytes(b).hex().removeprefix("0x")


def hash_facility_terms(terms: FacilityTerms) -> str:
    """EIP-712 struct hash of the complete terms (fixed arrays hashed as concatenated 32-byte words)."""
    b32 = lambda h: bytes.fromhex(h[2:])  # noqa: E731
    return _hex(Web3.keccak(encode(
        ["bytes32", "bytes32", "address", "address", "address", "uint256", "uint256", "uint256", "uint256",
         "uint256", "uint256", "bytes32", "bytes32", "bytes32", "bytes32", "bytes32"],
        [FACILITY_TERMS_TYPEHASH, Web3.keccak(text=terms.invoice_id), terms.borrower, terms.supplier, terms.funder,
         terms.principal, terms.gross_repayment, terms.tenor_days, terms.grace_days, terms.peer_yield_apr_bps,
         terms.deadline,
         Web3.keccak(b"".join(encode(["address"], [g]) for g in terms.guarantors)),
         Web3.keccak(b"".join(encode(["uint256"], [s]) for s in terms.guarantor_stakes)),
         b32(terms.risk_report_hash), b32(terms.zk_proof_hash), b32(terms.model_version)],
    )))


def _domain() -> dict:
    return {
        "name": "KendraFi",
        "version": "1",
        "chainId": int(os.getenv("NEXT_PUBLIC_CHAIN_ID", "").strip() or 84532),
        "verifyingContract": Web3.to_checksum_address(
            os.getenv("NEXT_PUBLIC_KENDRA_ESCROW_ADDRESS", "").strip() or "0x" + "00" * 20
        ),
    }


def _message(role: str, terms: FacilityTerms, party: str, stake: Optional[int]):
    data = {"termsHash": bytes.fromhex(hash_facility_terms(terms)[2:])}
    if role == "BorrowerIntent":
        data["borrower"] = party
    else:
        data.update(guarantor=party, stakeAmount=int(stake))
    return encode_typed_data(_domain(), {role: MESSAGE_TYPES[role]}, data)


def typed_data_digest(role: str, terms: FacilityTerms, stake: Optional[int] = None) -> str:
    party = terms.borrower if role == "BorrowerIntent" else terms.guarantors[0]
    msg = _message(role, terms, party, stake)
    return _hex(Web3.keccak(b"\x19" + msg.version + msg.header + msg.body))


def _role(policy: AgentPolicy, terms: FacilityTerms):
    """(role, party address, stake) of this agent in the terms, or MandateViolation."""
    if not terms.is_complete:
        raise MandateViolation("TERMS_INCOMPLETE")
    if terms.borrower == policy.account_address:
        return "BorrowerIntent", terms.borrower, None
    if policy.account_address in terms.guarantors:
        idx = terms.guarantors.index(policy.account_address)
        return "GuaranteeStake", terms.guarantors[idx], terms.guarantor_stakes[idx]
    raise MandateViolation("AGENT_NOT_IN_TERMS")


def _check_mandate(policy: AgentPolicy, terms: FacilityTerms, allocation: Optional[float], stake: Optional[int], now: int):
    if now >= terms.deadline:
        raise MandateViolation("TERMS_EXPIRED")
    if now >= policy.expiry:
        raise MandateViolation("MANDATE_EXPIRED")
    if stake is None:
        return
    if terms.peer_yield_apr_bps < policy.min_yield_apr_bps:
        raise MandateViolation("YIELD_BELOW_RESERVATION")
    if allocation is None or allocation * 10000 > policy.max_alpha_bps + 1e-9:
        raise MandateViolation("ALPHA_ABOVE_MANDATE_CAP")
    expected = Decimal(str(allocation)) * Decimal(terms.gross_repayment)
    if abs(Decimal(stake) - expected) > STAKE_TOLERANCE_MINOR:
        raise MandateViolation("ALLOCATION_MISMATCH")


def sign_final_terms(
    agent_id: str,
    terms: FacilityTerms,
    allocation: Optional[float],
    *,
    policies: Optional[Mapping[str, AgentPolicy]] = None,
    now: Optional[int] = None,
) -> AgentSignature:
    """Signs as `agent_id` only, with only that agent's key. Borrower passes allocation=None (or any)."""
    policy = (policies or load_agent_policies())[agent_id]
    key = os.environ.get(f"AGT_0{agent_id[-1]}_SESSION_PRIVATE_KEY", "").strip()
    if not key:
        raise AgentKeyUnavailable(f"AGENT_KEY_UNAVAILABLE: {agent_id} has no session key in its environment")
    account = Account.from_key(key)
    if account.address != policy.session_address:
        raise AgentKeyUnavailable(f"AGENT_KEY_UNAVAILABLE: {agent_id} key does not match its registered session")
    role, party, stake = _role(policy, terms)
    _check_mandate(policy, terms, allocation, stake, int(time.time()) if now is None else int(now))
    signed = Account.sign_message(_message(role, terms, party, stake), account.key)
    return AgentSignature(agent_id=agent_id, role=role, signer_address=account.address,
                          terms_hash=hash_facility_terms(terms), stake_amount=stake, signature=_hex(signed.signature))


def verify_agent_signature(
    agent_id: str,
    terms: FacilityTerms,
    allocation: Optional[float],
    signature: AgentSignature,
    *,
    policies: Optional[Mapping[str, AgentPolicy]] = None,
) -> bool:
    """True only if `agent_id`'s registered session key signed exactly these complete terms."""
    policy = (policies or load_agent_policies())[agent_id]
    try:
        role, party, stake = _role(policy, terms)
        if signature.agent_id != agent_id or signature.role != role or signature.terms_hash != hash_facility_terms(terms):
            return False
        recovered = Account.recover_message(_message(role, terms, party, stake), signature=signature.signature)
    except Exception:
        return False
    return recovered == policy.session_address


def main(argv: Optional[list] = None) -> int:
    parser = argparse.ArgumentParser(description="Single-agent KendraFi signer (reads only its own key).")
    parser.add_argument("--agent", required=True)
    args = parser.parse_args(argv)
    request = json.loads(sys.stdin.read())
    try:
        sig = sign_final_terms(args.agent, FacilityTerms(**request["terms"]), request.get("allocation"), now=request.get("now"))
    except (AgentKeyUnavailable, MandateViolation) as exc:
        print(str(exc), file=sys.stderr)
        return 2
    print(json.dumps(asdict(sig)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
