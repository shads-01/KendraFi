"""B3: each agent signs complete final terms with only its own key; the orchestrator cannot sign for anyone."""
import json
import os
import subprocess
import sys
from dataclasses import asdict, replace

import pytest
from eth_abi import encode
from web3 import Web3

from api.agents.signature_adapter import MissingAgentSignatures, collect_quorum_signatures
from api.agents.signer import (
    AgentKeyUnavailable,
    MandateViolation,
    hash_facility_terms,
    sign_final_terms,
    typed_data_digest,
    verify_agent_signature,
)
from api.core.cnp_negotiation import GuaranteeRequest, run_cnp
from tests.agents.support import DEV_AGENT_KEYS, ROOT, install_dev_agent_keys


@pytest.fixture
def cleared(canonical_terms, canonical_risk_report, now, policies, ref_utility):
    outcome = run_cnp(GuaranteeRequest(canonical_terms, canonical_risk_report, "AGT-01", now), policies, ref_utility)
    assert outcome.status == "CLEARED"
    return outcome


@pytest.fixture(autouse=True)
def agent_keys(monkeypatch):
    install_dev_agent_keys(monkeypatch)


def test_orchestrator_cannot_sign_for_missing_agent_key(monkeypatch, cleared, policies, now):
    monkeypatch.delenv("AGT_02_SESSION_PRIVATE_KEY")
    with pytest.raises(AgentKeyUnavailable):
        sign_final_terms("AGT-02", cleared.final_terms, 0.35, now=now)
    other = sign_final_terms("AGT-04", cleared.final_terms, 0.40, now=now)
    assert other.signer_address == policies["AGT-04"].session_address != policies["AGT-02"].session_address


def test_missing_key_blocks_only_that_agents_signature(monkeypatch, cleared, now):
    monkeypatch.delenv("AGT_02_SESSION_PRIVATE_KEY")
    with pytest.raises(MissingAgentSignatures) as err:
        collect_quorum_signatures(cleared.final_terms, "AGT-01", cleared.allocations, now=now)
    assert err.value.missing == ["AGT-02"]
    assert sorted(err.value.signed) == ["AGT-01", "AGT-03", "AGT-04"]


def test_key_must_belong_to_the_registered_session(monkeypatch, cleared, now):
    monkeypatch.setenv("AGT_02_SESSION_PRIVATE_KEY", DEV_AGENT_KEYS["AGT-04"])  # someone else's key
    with pytest.raises(AgentKeyUnavailable):
        sign_final_terms("AGT-02", cleared.final_terms, 0.35, now=now)


def test_signature_covers_complete_final_terms(cleared, now):
    terms = cleared.final_terms
    signature = sign_final_terms("AGT-02", terms, 0.35, now=now)
    assert verify_agent_signature("AGT-02", terms, 0.35, signature)
    for field, value in {"tenor_days": 31, "grace_days": 0, "peer_yield_apr_bps": 101, "deadline": terms.deadline + 1,
                         "zk_proof_hash": "0x" + "11" * 32, "risk_report_hash": "0x" + "22" * 32,
                         "invoice_id": "INV-OTHER-0001"}.items():
        assert not verify_agent_signature("AGT-02", replace(terms, **{field: value}), 0.35, signature), field
    assert not verify_agent_signature("AGT-03", terms, 0.35, signature)


def test_signer_enforces_its_own_mandate(cleared, policies, now):
    terms = cleared.final_terms
    with pytest.raises(MandateViolation, match="YIELD_BELOW_RESERVATION"):
        sign_final_terms("AGT-02", replace(terms, peer_yield_apr_bps=90), 0.35, now=now)
    with pytest.raises(MandateViolation, match="ALLOCATION_MISMATCH"):
        sign_final_terms("AGT-02", terms, 0.30, now=now)
    with pytest.raises(MandateViolation, match="AGENT_NOT_IN_TERMS"):
        sign_final_terms("AGT-05", terms, 0.0, now=now)
    with pytest.raises(MandateViolation, match="TERMS_INCOMPLETE"):
        sign_final_terms("AGT-02", replace(terms, guarantors=(), guarantor_stakes=()), 0.35, now=now)
    with pytest.raises(MandateViolation, match="TERMS_EXPIRED"):
        sign_final_terms("AGT-02", terms, 0.35, now=terms.deadline)


def test_quorum_payload_orders_borrower_then_guarantors(cleared, policies, now):
    payload = collect_quorum_signatures(cleared.final_terms, "AGT-01", cleared.allocations, now=now)
    assert payload.terms_hash == hash_facility_terms(cleared.final_terms)
    assert [p["agent_id"] for p in payload.signer_proofs] == ["AGT-01", "AGT-04", "AGT-02", "AGT-03"]
    assert [p["role"] for p in payload.signer_proofs] == ["BorrowerIntent"] + ["GuaranteeStake"] * 3
    assert list(payload.quorum_signatures) == [p["signature"] for p in payload.signer_proofs]
    assert all(p["address"] == policies[p["agent_id"]].session_address for p in payload.signer_proofs)
    assert set(payload.to_dict()) >= {"terms", "terms_hash", "quorum_signatures", "signer_proofs"}


def test_orchestrator_rejects_a_forged_signature(cleared, now):
    def forger(agent_id, terms, allocation, now=None):
        honest = sign_final_terms("AGT-04", terms, 0.40, now=now)  # AGT-04 tries to sign as AGT-03
        return replace(honest, agent_id=agent_id)

    with pytest.raises(MissingAgentSignatures) as err:
        collect_quorum_signatures(cleared.final_terms, "AGT-01", cleared.allocations, signers={"AGT-03": forger}, now=now)
    assert err.value.missing == ["AGT-03"]


def test_terms_hash_is_eip712_struct_hash(cleared):
    t = cleared.final_terms
    typehash = Web3.keccak(text=(
        "FacilityTerms(bytes32 invoiceId,address borrower,address supplier,address funder,uint256 principal,"
        "uint256 grossRepayment,uint256 tenorDays,uint256 graceDays,uint256 peerYieldAprBps,uint256 deadline,"
        "address[3] guarantors,uint256[3] guarantorStakes,bytes32 riskReportHash,bytes32 zkProofHash,bytes32 modelVersion)"
    ))
    b32 = lambda h: bytes.fromhex(h[2:])  # noqa: E731
    expected = Web3.keccak(encode(
        ["bytes32", "bytes32", "address", "address", "address", "uint256", "uint256", "uint256", "uint256", "uint256",
         "uint256", "bytes32", "bytes32", "bytes32", "bytes32", "bytes32"],
        [typehash, Web3.keccak(text=t.invoice_id), t.borrower, t.supplier, t.funder, t.principal, t.gross_repayment,
         t.tenor_days, t.grace_days, t.peer_yield_apr_bps, t.deadline,
         Web3.keccak(b"".join(encode(["address"], [g]) for g in t.guarantors)),
         Web3.keccak(b"".join(encode(["uint256"], [s]) for s in t.guarantor_stakes)),
         b32(t.risk_report_hash), b32(t.zk_proof_hash), b32(t.model_version)],
    ))
    assert hash_facility_terms(t) == "0x" + expected.hex().removeprefix("0x")
    assert typed_data_digest("GuaranteeStake", t, 1) != typed_data_digest("GuaranteeStake", t, 2)


def test_signer_runs_as_a_separate_process_with_only_its_own_key(cleared, policies, now):
    env = {k: v for k, v in os.environ.items() if not k.endswith("_SESSION_PRIVATE_KEY")}
    request = json.dumps({"terms": asdict(cleared.final_terms), "allocation": 0.40, "now": now})
    cmd = [sys.executable, "-m", "api.agents.signer", "--agent", "AGT-04"]
    denied = subprocess.run(cmd, input=request, capture_output=True, text=True, cwd=ROOT, env=env)
    assert denied.returncode != 0 and "AGENT_KEY_UNAVAILABLE" in denied.stderr

    env["AGT_04_SESSION_PRIVATE_KEY"] = DEV_AGENT_KEYS["AGT-04"]
    done = subprocess.run(cmd, input=request, capture_output=True, text=True, cwd=ROOT, env=env, check=True)
    sig = json.loads(done.stdout)
    assert sig["signer_address"] == policies["AGT-04"].session_address
    from api.agents.signer import AgentSignature

    assert verify_agent_signature("AGT-04", cleared.final_terms, 0.40, AgentSignature(**sig))
