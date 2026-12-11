"""Task I2: real wiring Risk -> Agents -> Signatures -> chain gateway -> ledger.

The chain transport is either a real KendraEscrow running in py-evm (eth-tester) or Lead 1's AA worker
client talking HTTP to a scripted worker. Everything above the transport is production code, and the
live path may not read any contract-pack fixture. Assertions check provenance (which function produced
an artifact), not inequality with fixtures: canonical inputs may legitimately reproduce fixture values.
"""
from __future__ import annotations

import builtins
import io
import json
import math
import time
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest
from eth_account import Account
from eth_tester import EthereumTester, PyEVMBackend
from web3 import Web3
from web3.providers.eth_tester import EthereumTesterProvider

from api.agents import signature_adapter, signer
from api.agents.chain_gateway import AAWorkerGateway, OfflineSimulationGateway, chain_terms, select_chain_gateway
from api.agents.policy import load_agent_policies
from api.core import attestations, risk_models, schemas, syndicate_fsm, zk_models
from api.core.attestations import sign_attestation
from api.core.chain_executor import facility_terms_tuple, to_bdtc_wei
from api.core.chain_executor import hash_facility_terms as lead1_terms_hash
from api.core.persistence import FacilityValidationError, clear_state_for_tests, get_facility_ledger
from api.core.risk_engine import RISK_MODEL_VERSION, compute_utility_breakdown
from api.core.risk_integration import risk_report_hash
from api.core.schemas import FacilityTerms, FlashBailoutRequest, TransactionResult, bdt_to_minor
from api.core.syndicate_fsm import SyndicateFSMRunner
from tests.agents.support import BLOCKED, CANONICAL, install_dev_agent_keys, ref

ROOT = Path(__file__).resolve().parents[2]
CONTRACTS_OUT = ROOT / "contracts" / "out"
FIXTURE_DIRS = ("docs/superpowers/contracts", "api/data/fixtures", "api/data/attestations")
CANONICAL_STAKES = {v["stake_bdt"] for v in CANONICAL["peer_votes"] if v.get("stake_bdt")}
USEROP = "0x" + "aa" * 32
TX = "0x" + "bb" * 32


@pytest.fixture(autouse=True)
def isolated(tmp_path, monkeypatch):
    monkeypatch.setenv("KENDRA_STATE_DB_PATH", str(tmp_path / "i2.db"))
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    for var in ("AA_WORKER_URL", "WORKER_HMAC_SECRET", "KENDRA_FUNDER_ADDRESS"):
        monkeypatch.delenv(var, raising=False)
    install_dev_agent_keys(monkeypatch)
    clear_state_for_tests()
    yield
    clear_state_for_tests()


@pytest.fixture
def no_fixture_reads(monkeypatch):
    """Any read of a contract-pack, scenario-preset, or test-attestation file fails the test."""
    real_open = builtins.open

    def guarded(file, *args, **kwargs):
        if isinstance(file, (str, Path)) and any(d in Path(file).as_posix() for d in FIXTURE_DIRS):
            raise AssertionError(f"live path read a fixture: {file}")
        return real_open(file, *args, **kwargs)

    monkeypatch.setattr(builtins, "open", guarded)
    monkeypatch.setattr(io, "open", guarded)


class Spy:
    def __init__(self, fn):
        self.fn, self.calls, self.return_value = fn, 0, None

    def __call__(self, *args, **kwargs):
        self.calls += 1
        self.return_value = self.fn(*args, **kwargs)
        return self.return_value


@pytest.fixture
def spies(monkeypatch):
    s = SimpleNamespace(
        build_risk_report=Spy(syndicate_fsm.build_risk_report),
        attest_zk=Spy(syndicate_fsm.attest_zk_solvency_proof),
        run_cnp=Spy(syndicate_fsm.run_cnp),
        sign_final_terms=Spy(signature_adapter.sign_final_terms),
    )
    monkeypatch.setattr(syndicate_fsm, "build_risk_report", s.build_risk_report)
    monkeypatch.setattr(syndicate_fsm, "attest_zk_solvency_proof", s.attest_zk)
    monkeypatch.setattr(syndicate_fsm, "run_cnp", s.run_cnp)
    monkeypatch.setattr(signature_adapter, "sign_final_terms", s.sign_final_terms)
    return s


def _artifact(sol: str, name: str) -> dict:
    return json.loads((CONTRACTS_OUT / sol / f"{name}.json").read_text(encoding="utf-8"))


@pytest.fixture
def evm(monkeypatch):
    """Real MockBDTc + KendraEscrow in py-evm; the five policy accounts are registered EOA agents."""
    w3 = Web3(EthereumTesterProvider(EthereumTester(backend=PyEVMBackend())))
    relayer = w3.eth.accounts[0]
    deployed = {}
    for sol, name, args in (("MockBDTc.sol", "MockBDTc", ()), ("KendraEscrow.sol", "KendraEscrow", None)):
        art = _artifact(sol, name)
        ctor_args = args if args is not None else (deployed["MockBDTc"].address, relayer)
        factory = w3.eth.contract(abi=art["abi"], bytecode=art["bytecode"]["object"])
        addr = w3.eth.wait_for_transaction_receipt(factory.constructor(*ctor_args).transact({"from": relayer})).contractAddress
        deployed[name] = w3.eth.contract(address=addr, abi=art["abi"])
    bdtc, escrow = deployed["MockBDTc"], deployed["KendraEscrow"]
    bdtc.functions.approve(escrow.address, 2**256 - 1).transact({"from": relayer})
    policies = load_agent_policies()
    for policy in policies.values():
        escrow.functions.registerAgentSessionSigner(policy.account_address, policy.session_address).transact({"from": relayer})
        escrow.functions.depositCollateral(policy.account_address, to_bdtc_wei(50_000)).transact({"from": relayer})
    monkeypatch.setenv("NEXT_PUBLIC_CHAIN_ID", str(w3.eth.chain_id))
    monkeypatch.setenv("NEXT_PUBLIC_KENDRA_ESCROW_ADDRESS", escrow.address)
    monkeypatch.setenv("KENDRA_FUNDER_ADDRESS", relayer)
    return SimpleNamespace(w3=w3, relayer=relayer, escrow=escrow, policies=policies)


class EvmEscrowGateway(OfflineSimulationGateway):
    """Test chain transport: submits the signed terms to the py-evm KendraEscrow as the relayer."""

    def __init__(self, env):
        self.env, self.escrow_calls = env, []

    def execute_escrow(self, terms, quorum_signatures):
        self.escrow_calls.append((terms, list(quorum_signatures)))
        sigs = [bytes.fromhex(s.removeprefix("0x")) for s in quorum_signatures]
        tx = self.env.escrow.functions.executeSyndicateEscrow(facility_terms_tuple(chain_terms(terms)), sigs).transact(
            {"from": self.env.relayer})
        assert self.env.w3.eth.wait_for_transaction_receipt(tx).status == 1
        return TransactionResult(tx_mode="LIVE_RPC_BROADCAST", status="CHAIN_SETTLED", tx_hash="0x" + bytes(tx).hex())


class RecordingGateway(OfflineSimulationGateway):
    def __init__(self):
        self.calls = []

    def execute_escrow(self, terms, quorum_signatures):
        self.calls.append("execute_escrow")
        return super().execute_escrow(terms, quorum_signatures)

    def extend_monsoon_grace(self, facility_id, weather_attestation_hash):
        self.calls.append(("extend_monsoon_grace", facility_id, weather_attestation_hash))
        return super().extend_monsoon_grace(facility_id, weather_attestation_hash)


def _custom(borrower: str, amount: float, tenor: int) -> dict:
    return {
        "is_custom_live": True,
        "raw_text": f"মেঘনা গ্রুপ থেকে {amount:,.0f} টাকার চাল কিনব, {tenor} দিনে শোধ করব",
        "borrower_agent_id": borrower,
        "supplier_id": "MEGHNA-01",
        "amount_bdt": amount,
        "tenor_days": tenor,
    }


def _terms(result: dict) -> FacilityTerms:
    return FacilityTerms(**result["final_terms"])


def recover_signers(signer_proofs, terms: FacilityTerms):
    """Recovers each transported signature against the exact EIP-712 message its role signs."""
    stakes = dict(zip(terms.guarantors, terms.guarantor_stakes))
    out = []
    for proof in signer_proofs:
        party = Web3.to_checksum_address(proof["address"])
        msg = signer._message(proof["role"], terms, party, stakes.get(party))
        out.append(Account.recover_message(msg, signature=proof["signature"]))
    return out


def _weather(subject: str, **overrides):
    now = int(time.time())
    fields = dict(attestation_id=f"ATT-WEATHER-{subject}", subject_id=subject, kind="TEST_WEATHER_ATTESTATION",
                  payload_hash="0x" + "41" * 32, issuer="TEST-WEATHER-ORACLE", issued_at=now - 60, expires_at=now + 3600)
    fields.update(overrides)
    return sign_attestation(**fields)


# ---------------------------------------------------------------------------------------------- models


def test_schemas_reexport_lead3_models_without_duplicates():
    assert schemas.RiskReport is risk_models.RiskReport
    assert schemas.UtilityBreakdown is risk_models.UtilityBreakdown
    assert schemas.ZKContext is zk_models.ZKContext
    assert schemas.ContextBoundZKProof is zk_models.ContextBoundZKProof
    assert schemas.SignedDataAttestation is attestations.SignedDataAttestation


def test_production_utility_is_lead3_function_injected_as_utility_fn():
    runner = SyndicateFSMRunner(chain_gateway=OfflineSimulationGateway())
    args = ("AGT-04", 0.4, 45462.33, 30, 100, 0.015, 0.0, 5.0)
    assert runner.utility_fn(*args) == compute_utility_breakdown(*args).model_dump()
    assert runner.utility_fn(*args) == ref.compute_utility_breakdown(*args)


# ------------------------------------------------------------------------------------ full pipeline


def test_live_path_never_reads_fixtures_and_calls_real_components(evm, spies, no_fixture_reads):
    gateway = EvmEscrowGateway(evm)
    result = SyndicateFSMRunner(chain_gateway=gateway).run_scenario("CUSTOM_LIVE", custom_payload=_custom("AGT-01", 45000, 30))

    assert result["status"] == "ACTIVE", result.get("error") or result.get("no_deal_reason")
    assert spies.build_risk_report.calls == 1 and spies.attest_zk.calls == 1 and spies.run_cnp.calls == 1
    assert spies.sign_final_terms.calls == 4 and len(gateway.escrow_calls) == 1

    report = spies.build_risk_report.return_value
    assert result["risk_report"] == report.model_dump()
    assert report.status == "VERIFIED" and report.model_version == RISK_MODEL_VERSION and int(report.data_root_hex, 16)

    proof = spies.attest_zk.return_value
    assert proof.context.facility_id == result["facility_id"] and proof.context.data_root_hex == report.data_root_hex
    assert result["zk_proof"]["context_hash_hex"] == proof.context_hash_hex

    terms = _terms(result)
    assert terms.risk_report_hash == risk_report_hash(report.model_dump()) == ref.risk_report_hash(report.model_dump())
    assert terms.model_version == "0x" + Web3.keccak(text=report.model_version).hex().removeprefix("0x")
    assert terms.zk_proof_hash == risk_report_hash(proof.model_dump())
    assert recover_signers(result["tx_result"]["signer_proofs"], terms) == [terms.borrower, *terms.guarantors]
    assert set(terms.guarantors) <= {p.account_address for p in evm.policies.values()}

    assert evm.escrow.functions.dueAt(chain_terms(terms)["invoiceId"]).call() > 0  # the escrow holds the facility
    assert get_facility_ledger(result["facility_id"])["status"] == "ACTIVE"
    assert math.isclose(result["capital_stack_bdt"], 90462.33)


def test_hash_contracts_match_across_python_and_solidity(evm):
    result = SyndicateFSMRunner(chain_gateway=EvmEscrowGateway(evm)).run_scenario(
        "CUSTOM_LIVE", custom_payload=_custom("AGT-01", 45000, 30))
    terms = _terms(result)
    on_chain = evm.escrow.functions.hashFacilityTerms(facility_terms_tuple(chain_terms(terms))).call()
    assert signer.hash_facility_terms(terms) == "0x" + lead1_terms_hash(chain_terms(terms)).hex() == "0x" + on_chain.hex()
    assert result["terms_hash"] == signer.hash_facility_terms(terms)


def test_non_canonical_input_changes_every_derived_artifact(evm, spies):
    result = SyndicateFSMRunner(chain_gateway=EvmEscrowGateway(evm)).run_scenario(
        "CUSTOM_LIVE", custom_payload=_custom("AGT-01", 31000, 20))

    assert result["status"] == "ACTIVE", result.get("error") or result.get("no_deal_reason")
    report = spies.build_risk_report.return_value
    terms = _terms(result)
    assert report.gross_repayment_bdt != 45462.33 and result["gross_repayment_bdt"] == report.gross_repayment_bdt
    assert terms.principal == bdt_to_minor(31000) and terms.tenor_days == 20
    assert terms.gross_repayment == bdt_to_minor(report.gross_repayment_bdt)
    assert all(v["stake_bdt"] not in CANONICAL_STAKES for v in result["peer_votes"] if v["stake_bdt"])
    assert report.data_root_hex != CANONICAL["risk_report"]["data_root_hex"]


def test_aa_worker_pending_keeps_userop_hash_and_reconciles_without_resubmitting(spies):
    posted, looked_up = [], []

    def worker(request: httpx.Request):
        if request.method == "POST":
            posted.append(json.loads(request.content))
            return httpx.Response(202, json={"tx_mode": "LIVE_AA_USEROP", "status": "CHAIN_SETTLEMENT_PENDING", "userOpHash": USEROP})
        looked_up.append(request.url.path.rsplit("/", 1)[-1])
        return httpx.Response(200, json={"tx_mode": "LIVE_AA_USEROP", "status": "CHAIN_SETTLED", "userOpHash": USEROP,
                                         "tx_hash": TX, "explorer_url": f"https://base-sepolia.blockscout.com/tx/{TX}"})

    gateway = AAWorkerGateway(worker_url="http://worker.test", secret="i2-test-secret",
                              client=httpx.Client(transport=httpx.MockTransport(worker)))
    runner = SyndicateFSMRunner(chain_gateway=gateway)
    result = runner.run_scenario("CUSTOM_LIVE", custom_payload=_custom("AGT-01", 45000, 30))

    assert result["status"] == "CHAIN_SETTLEMENT_PENDING"
    assert result["tx_result"]["userOpHash"] == USEROP and result["tx_result"]["tx_mode"] == "LIVE_AA_USEROP"
    assert get_facility_ledger(result["facility_id"])["status"] == "CHAIN_SETTLEMENT_PENDING"
    [body] = posted
    terms = _terms(result)
    assert body["agent_id"] == "AGT-01" and body["action"] == "ORIGINATE"  # the borrower's account originates
    assert body["args"]["signatures"] == result["quorum_signatures"] and len(body["args"]["signatures"]) == 4
    assert body["args"]["terms"]["invoiceId"] == "0x" + chain_terms(terms)["invoiceId"].hex()
    assert body["args"]["terms"]["riskReportHash"] == terms.risk_report_hash
    assert body["args"]["terms"]["grossRepayment"] == str(terms.gross_repayment)

    reconciled = runner.reconcile_pending(result["facility_id"])
    assert reconciled["status"] == "ACTIVE" and reconciled["tx_result"]["tx_hash"] == TX
    assert len(posted) == 1 and looked_up == [USEROP]


# ------------------------------------------------------------------------------------- holds


def test_wash_hold_is_evidence_driven_not_scenario_labelled(spies):
    gateway = RecordingGateway()
    runner = SyndicateFSMRunner(chain_gateway=gateway)
    preset = runner.run_scenario("SCENARIO_C_SYBIL_WASH")
    custom = runner.run_scenario("CUSTOM_LIVE", custom_payload=_custom("AGT-05", 45000, 30))

    for result in (preset, custom):
        assert result["extracted_intent"]["borrower_agent_id"] == "AGT-05"
        assert result["status"] == "SYBIL_WASH_COLLUSION_HOLD"
        assert result["risk_report"]["status"] == "SYBIL_WASH_COLLUSION_HOLD" and result["risk_report"]["dscr"] is None
        assert result["fsm_trace"] == BLOCKED["fsm_trace"]
        assert result["cnp_negotiation_log"] == [] and result["peer_votes"] == []
        assert result["zk_proof"] is None and result["tx_result"] is None
    assert spies.build_risk_report.calls == 2 and spies.run_cnp.calls == 0 and gateway.calls == []


def test_insufficient_evidence_holds_without_negotiation(spies):
    gateway = RecordingGateway()
    result = SyndicateFSMRunner(chain_gateway=gateway).run_scenario(
        "CUSTOM_LIVE", custom_payload=_custom("AGT-02", 45000, 30))

    assert result["status"] == "INSUFFICIENT_EVIDENCE"
    assert result["fsm_trace"][-1] == "INSUFFICIENT_EVIDENCE"
    assert result["risk_report"] == spies.build_risk_report.return_value.model_dump()
    assert result["risk_report"]["dscr"] is None and result["zk_proof"] is None
    assert result["peer_votes"] == [] and result["capital_stack_bdt"] == 0.0
    assert get_facility_ledger(result["facility_id"])["status"] == "INSUFFICIENT_EVIDENCE"
    assert spies.run_cnp.calls == 0 and gateway.calls == []


# ------------------------------------------------------------------------------- monsoon grace


def test_monsoon_grace_requires_verified_attestation_before_relayer_call():
    gateway = RecordingGateway()
    runner = SyndicateFSMRunner(chain_gateway=gateway)
    fid = runner.run_scenario("CUSTOM_LIVE", custom_payload=_custom("AGT-01", 45000, 30))["facility_id"]
    assert get_facility_ledger(fid)["status"] == "ACTIVE"

    bad = [
        _weather("ANOTHER-FACILITY"),                                  # replay for another facility
        _weather(fid).model_copy(update={"signature": ""}),           # unsigned
        _weather(fid, issued_at=1, expires_at=2),                     # expired
        _weather(fid, kind="MFS_CASHFLOW_DATA", issuer="TEST-MFS-SIGNER"),  # wrong kind
        "0x" + "5e" * 32,                                              # bare hash, no provenance
        None,
    ]
    for attestation in bad:
        with pytest.raises(FacilityValidationError):
            runner.run_monsoon_grace(fid, attestation)
    assert [c for c in gateway.calls if c != "execute_escrow"] == []

    good = _weather(fid)
    out = runner.run_monsoon_grace(fid, good.model_dump())
    assert gateway.calls[-1] == ("extend_monsoon_grace", fid, risk_report_hash(good.model_dump()))
    assert out["status"] == "GRACE_EXTENDED" and out["collateral_status"] == "LOCKED"


def test_bailout_alias_is_gone_and_route_carries_the_signed_attestation():
    assert not hasattr(SyndicateFSMRunner, "run_flash_bailout")
    att = _weather("FAC-1")
    assert FlashBailoutRequest(facility_id="FAC-1", weather_attestation=att.model_dump()).weather_attestation == att


def test_grace_through_aa_gateway_needs_a_live_relayer():
    class NotLive:
        def can_broadcast_live(self):
            return False

    class Live:
        def can_broadcast_live(self):
            return True

        def execute_onchain_default_liquidation(self, facility_id):
            return {"tx_mode": "LIVE_RPC_BROADCAST", "status": "SUCCESS", "tx_hash": TX, "facility_id": facility_id}

    gateway = AAWorkerGateway(worker_url="http://worker.test", secret="s", relayer=NotLive())
    for tx in (gateway.extend_monsoon_grace("FAC-1", "0x" + "5e" * 32), gateway.liquidate_default("FAC-1")):
        assert tx.tx_mode == "ONCHAIN_ERROR" and tx.status == "CHAIN_SETTLEMENT_FAILED" and "RELAYER_NOT_LIVE" in tx.error
    live = AAWorkerGateway(worker_url="http://worker.test", secret="s", relayer=Live()).liquidate_default("FAC-1")
    assert live.tx_mode == "LIVE_RPC_BROADCAST" and live.status == "CHAIN_SETTLED" and live.tx_hash == TX


def test_api_selects_aa_gateway_only_when_worker_is_configured(monkeypatch):
    assert isinstance(select_chain_gateway(), OfflineSimulationGateway)
    monkeypatch.setenv("AA_WORKER_URL", "http://worker.test")
    monkeypatch.setenv("WORKER_HMAC_SECRET", "configured")
    assert isinstance(select_chain_gateway(), AAWorkerGateway)


def test_integrated_ledger_row_binds_to_public_evidence_except_the_aa_userop(evm):
    from scripts.verify_testnet_protocol import validate_integration

    result = SyndicateFSMRunner(chain_gateway=EvmEscrowGateway(evm)).run_scenario(
        "CUSTOM_LIVE", custom_payload=_custom("AGT-01", 45000, 30))
    ledger = get_facility_ledger(result["facility_id"])
    terms = FacilityTerms(**ledger["terms"])
    evidence = {"accounts": {"AGT-01": terms.borrower}, "origination": {
        "termsHash": result["terms_hash"], "sender": terms.borrower, "userOpHash": None,
        "risk_report": result["risk_report"], "risk_report_hash": terms.risk_report_hash,
        "peer_votes": [{"guarantor": g, "stake": s} for g, s in zip(terms.guarantors, terms.guarantor_stakes)],
        "backend_facility": ledger,
    }}
    # Terms, risk report, votes and borrower all bind; a plain RPC broadcast is still not an AA UserOp.
    assert validate_integration(evidence) == ["origination.backend_facility.tx_result: not the live UserOp recorded on-chain"]
    evidence["origination"]["risk_report"] = {**result["risk_report"], "dscr": 9.99}
    assert "origination.risk_report: missing or does not hash to the terms riskReportHash" in validate_integration(evidence)
