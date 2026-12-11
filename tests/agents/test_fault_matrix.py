"""I5 independent fault matrix, run against the integrated tree.

Every request goes through the real FastAPI app with real HMAC (no TEST_BYPASS_AUTH). Faults are injected only
at external boundaries: the AA worker transport, the chain transport (py-evm KendraEscrow) and the clock.
Each test name is the fault it covers; docs/RED_TEAM_PROTOCOL_RESULTS.md maps them to owners and outcomes.
"""

from __future__ import annotations

import dataclasses
import json
import time

import httpx
import pytest
from eth_account import Account
from fastapi.testclient import TestClient
from web3 import Web3

import api.index as api_index
from api.agents.chain_gateway import AAWorkerGateway, OfflineSimulationGateway, _failed, chain_terms
from api.agents.policy import load_agent_policies
from api.core import aa_worker
from api.core.chain_executor import to_bytes32
from api.core.mfs_security import compute_mfs_provider_signature
from api.core.persistence import FacilityConflictError, clear_state_for_tests, get_facility_ledger
from api.core.rate_limit import clear_rate_limits
from api.core.schemas import FacilityTerms, TransactionResult
from api.core.syndicate_fsm import SyndicateFSMRunner
from api.core.zerotrust_guard import compute_hmac_signature
from tests.agents.support import install_dev_agent_keys, signed_weather
from tests.integration.test_protocol_backend import (  # noqa: F401 - evm/no_fixture_reads are pytest fixtures
    EvmEscrowGateway,
    _custom,
    evm,
    no_fixture_reads,
)

SECRET = "fault-matrix-hmac-secret-not-a-real-key"
USEROP = "0x" + "7c1d" * 16


@pytest.fixture(autouse=True)
def isolated(tmp_path, monkeypatch):
    monkeypatch.setenv("KENDRA_STATE_DB_PATH", str(tmp_path / "faults.db"))
    monkeypatch.setenv("ZEROTRUST_INTERNAL_HMAC_SECRET", SECRET)
    for var in ("TEST_BYPASS_AUTH", "KENDRA_ENV", "VERCEL_ENV", "GEMINI_API_KEY", "AA_WORKER_URL"):
        monkeypatch.delenv(var, raising=False)
    install_dev_agent_keys(monkeypatch)
    clear_state_for_tests()
    clear_rate_limits()
    yield
    clear_state_for_tests()


@pytest.fixture
def client(monkeypatch):
    def use(runner: SyndicateFSMRunner):
        monkeypatch.setattr(api_index, "runner", runner)

    use(SyndicateFSMRunner())
    with TestClient(api_index.app) as client:
        client.use = use
        yield client


def signed(client, method: str, path: str, payload=None, *, ts=None, headers=None):
    body = json.dumps(payload, separators=(",", ":")) if payload is not None else ""
    ts = ts or f"{time.time():.3f}"
    h = {"Content-Type": "application/json", "X-ZeroTrust-Timestamp": ts,
         "X-ZeroTrust-Signature": compute_hmac_signature(SECRET, ts, body), **(headers or {})}
    return client.request(method, path, content=body or None, headers=h)


def execute(client, borrower="AGT-01", amount=45000.0, tenor=30, **extra):
    return signed(client, "POST", "/api/kendra/execute", {
        "scenario": "CUSTOM_LIVE", "custom_text": f"মেঘনা থেকে {amount:,.0f} টাকার চাল, {tenor} দিনে শোধ",
        "borrower_agent_id": borrower, "supplier_id": "MEGHNA-01", "amount_bdt": amount, "tenor_days": tenor, **extra})


def mfs(client, facility_id, tx_id, amount, borrower="AGT-01", mfs_ts=None):
    mfs_ts = mfs_ts or f"{time.time():.3f}"
    sig = compute_mfs_provider_signature("BKASH", tx_id, facility_id, amount, mfs_ts)
    return signed(client, "POST", "/api/kendra/mfs-webhook", {
        "provider": "BKASH", "provider_tx_id": tx_id, "facility_id": facility_id,
        "borrower_agent_id": borrower, "amount_bdt": amount,
    }, headers={"X-MFS-Signature": sig, "X-MFS-Timestamp": mfs_ts})


def worker_gateway(handler):
    return AAWorkerGateway(worker_url="http://worker.test", secret="fault-worker-secret",
                           client=httpx.Client(transport=httpx.MockTransport(handler)))


def assert_no_deal_artifacts(body: dict):
    assert not body.get("quorum_signatures") and not body.get("final_terms")
    assert not (body.get("tx_result") or {}).get("tx_hash") and not (body.get("tx_result") or {}).get("simulation_id")


# ----------------------------------------------------------------------------------- zero-trust boundary


def test_f01_unsigned_stale_or_tampered_api_requests_are_rejected(client):
    payload = {"scenario": "CUSTOM_LIVE", "amount_bdt": 45000, "tenor_days": 30}
    assert client.post("/api/kendra/execute", json=payload).status_code == 401
    assert signed(client, "POST", "/api/kendra/execute", payload, ts=f"{time.time() - 31:.3f}").status_code == 401
    ts = f"{time.time():.3f}"
    sig = compute_hmac_signature(SECRET, ts, json.dumps(payload, separators=(",", ":")))
    tampered = json.dumps({**payload, "amount_bdt": 450000}, separators=(",", ":"))
    r = client.post("/api/kendra/execute", content=tampered, headers={
        "Content-Type": "application/json", "X-ZeroTrust-Timestamp": ts, "X-ZeroTrust-Signature": sig})
    assert r.status_code == 401
    assert get_facility_ledger("INV-2026-DHAKA") is None


# ------------------------------------------------------------------------------------- chain transport


@pytest.mark.parametrize("worker_reply", [
    httpx.Response(500, text="bundler exploded"),
    httpx.Response(200, json={"tx_mode": "ONCHAIN_ERROR", "status": "CHAIN_SETTLEMENT_FAILED", "error": "AA23_REVERTED"}),
])
def test_f02_chain_failure_is_failed_never_active_or_simulated(client, worker_reply):
    client.use(SyndicateFSMRunner(chain_gateway=worker_gateway(lambda request: worker_reply)))
    body = execute(client).json()
    assert body["status"] == "CHAIN_SETTLEMENT_FAILED"
    tx = body["tx_result"]
    assert tx["tx_mode"] == "ONCHAIN_ERROR" and not tx["tx_hash"] and not tx["simulation_id"] and tx["error"]
    assert get_facility_ledger(body["facility_id"])["status"] == "CHAIN_SETTLEMENT_FAILED"
    ledger = signed(client, "GET", f"/api/kendra/ledger?facility_id={body['facility_id']}").json()["facility"]
    assert ledger["status"] == "CHAIN_SETTLEMENT_FAILED" and ledger["settlement_mode"] == "ONCHAIN_ERROR"


def test_f03_chain_timeout_stays_pending_and_is_never_resubmitted(client):
    posted, receipts = [], iter([
        {"tx_mode": "LIVE_AA_USEROP", "status": "CHAIN_SETTLEMENT_PENDING", "userOpHash": USEROP},
        {"tx_mode": "ONCHAIN_ERROR", "status": "CHAIN_SETTLEMENT_FAILED", "userOpHash": USEROP, "error": "USEROP_DROPPED"},
    ])

    def worker(request: httpx.Request):
        if request.method == "POST":
            posted.append(request)
            return httpx.Response(202, json={"tx_mode": "LIVE_AA_USEROP", "status": "CHAIN_SETTLEMENT_PENDING",
                                             "userOpHash": USEROP})
        return httpx.Response(200, json=next(receipts))

    runner = SyndicateFSMRunner(chain_gateway=worker_gateway(worker))
    client.use(runner)
    body = execute(client).json()
    assert body["status"] == "CHAIN_SETTLEMENT_PENDING" and body["tx_result"]["userOpHash"] == USEROP
    assert runner.reconcile_pending(body["facility_id"])["status"] == "CHAIN_SETTLEMENT_PENDING"
    assert runner.reconcile_pending(body["facility_id"])["status"] == "CHAIN_SETTLEMENT_FAILED"
    assert len(posted) == 1  # reconciliation only ever queries the stored userOpHash


def test_f04_worker_refuses_arbitrary_selectors_before_any_request():
    sent = []
    client = httpx.Client(transport=httpx.MockTransport(lambda r: sent.append(r) or httpx.Response(200, json={})))
    for action in ("TRANSFER", "liquidateDefault", "extendMonsoonGrace", "execute", "originate", ""):
        with pytest.raises(ValueError, match="ACTION_NOT_ALLOWED"):
            aa_worker.submit_userop("AGT-01", action, {"invoiceId": "0x" + "11" * 32}, 1, ["0x"] * 4,
                                    worker_url="http://worker.test", secret="s", client=client)
    assert sent == [] and aa_worker.ALLOWED_ACTIONS == ("ORIGINATE", "REPAY")


class TamperingGateway(EvmEscrowGateway):
    """Transport-level attacker between the backend and the escrow."""

    def __init__(self, env, tamper):
        super().__init__(env)
        self.tamper = tamper

    def execute_escrow(self, terms, quorum_signatures):
        terms, quorum_signatures = self.tamper(terms, list(quorum_signatures))
        try:
            return super().execute_escrow(terms, quorum_signatures)
        except Exception as exc:  # noqa: BLE001 - a revert is the expected outcome under attack
            return _failed(f"ESCROW_REVERTED: {type(exc).__name__}")


OTHER_KYB_SUPPLIER = Web3.to_checksum_address("0x" + "a1" * 20)


def _forge_guarantor(terms, sigs):
    sigs[1] = Account.unsafe_sign_hash(b"\x01" * 32, private_key=b"\x02" * 32).signature.to_0x_hex()
    return terms, sigs


@pytest.mark.parametrize("tamper", [
    lambda t, s: (dataclasses.replace(t, principal=t.principal + 1), s),
    lambda t, s: (dataclasses.replace(t, peer_yield_apr_bps=t.peer_yield_apr_bps + 1), s),
    lambda t, s: (dataclasses.replace(t, supplier=OTHER_KYB_SUPPLIER), s),
    _forge_guarantor,
], ids=["principal", "yield", "supplier", "forged-guarantor-signature"])
def test_f05_mutated_terms_or_forged_signatures_never_settle(client, evm, tamper):
    # Allowlisted too, so only the signature binding over the full terms can reject the swapped supplier.
    evm.escrow.functions.setKYBSupplier(OTHER_KYB_SUPPLIER, True).transact({"from": evm.relayer})
    client.use(SyndicateFSMRunner(chain_gateway=TamperingGateway(evm, tamper)))
    body = execute(client).json()
    assert body["status"] == "CHAIN_SETTLEMENT_FAILED", body.get("error")
    assert "ESCROW_REVERTED" in body["tx_result"]["error"]
    invoice = to_bytes32(body["facility_id"])
    assert evm.escrow.functions.dueAt(invoice).call() == 0  # nothing was created on-chain


# --------------------------------------------------------------------------------- agents and evidence


def test_f06_expired_mandate_or_revoked_session_is_no_deal(client, monkeypatch):
    policies = load_agent_policies()
    policies["AGT-04"] = dataclasses.replace(policies["AGT-04"], expiry=int(time.time()) - 1)
    client.use(SyndicateFSMRunner(policies=policies))
    expired = execute(client).json()
    if expired["status"] == "ACTIVE":  # the market may clear without the expired agent, never with it
        assert policies["AGT-04"].account_address not in expired["final_terms"]["guarantors"]
    else:
        assert expired["status"] == "NO_DEAL"
        assert_no_deal_artifacts(expired)

    client.use(SyndicateFSMRunner())
    monkeypatch.delenv("AGT_04_SESSION_PRIVATE_KEY")
    revoked = execute(client).json()
    assert revoked["status"] == "NO_DEAL" and "MISSING_AGENT_CONSENT:AGT-04" in revoked["no_deal_reason"]
    assert_no_deal_artifacts(revoked)


def test_f07_wash_ring_and_thin_evidence_are_held_through_the_api(client):
    for borrower, status in (("AGT-05", "SYBIL_WASH_COLLUSION_HOLD"), ("AGT-02", "INSUFFICIENT_EVIDENCE")):
        body = execute(client, borrower=borrower).json()
        assert body["status"] == status
        assert_no_deal_artifacts(body)
        assert body.get("intercept_log") and body["intercept_log"]["action_taken"]


def test_f08_live_api_path_never_reads_fixture_files(client, no_fixture_reads):
    body = execute(client, amount=31000, tenor=20).json()
    assert body["status"] == "ACTIVE" and body["tx_result"]["tx_mode"] == "OFFLINE_SIMULATION"
    assert body["gross_repayment_bdt"] != 45462.33 and "FIXTURE" not in json.dumps(body)


# ------------------------------------------------------------------------------- post-origination faults


def test_f09_unknown_or_unattested_monsoon_is_refused_before_the_relayer(client):
    calls = []

    class Spy(OfflineSimulationGateway):
        def extend_monsoon_grace(self, facility_id, weather_attestation_hash):
            calls.append(facility_id)
            return super().extend_monsoon_grace(facility_id, weather_attestation_hash)

    client.use(SyndicateFSMRunner(chain_gateway=Spy()))
    unknown = "INV-UNKNOWN-0001"
    assert signed(client, "POST", "/api/kendra/bailout", {
        "facility_id": unknown, "weather_attestation": signed_weather(unknown)}).status_code == 404
    live = execute(client).json()["facility_id"]
    for bad in (None, signed_weather("INV-SOMEONE-ELSE"), {**signed_weather(live), "issuer": "SELF-SIGNED"}):
        r = signed(client, "POST", "/api/kendra/bailout", {"facility_id": live, "weather_attestation": bad})
        assert r.status_code == 400, r.text
    assert calls == []


def test_f10_mfs_replay_never_double_credits(client):
    facility = execute(client, amount=25000, tenor=15).json()["facility_id"]
    first = mfs(client, facility, "BK-REPLAY-0001", 5000.0)
    assert first.status_code == 200 and first.json()["ledger"]["paid_bdt"] == 5000.0
    again = mfs(client, facility, "BK-REPLAY-0001", 5000.0)
    assert again.json()["webhook_status"] == "ALREADY_PROCESSED_IDEMPOTENT"
    assert mfs(client, facility, "BK-REPLAY-0002", 5000.0, mfs_ts=f"{time.time() - 3600:.3f}").status_code == 401
    assert mfs(client, facility, "BK-REPLAY-0003", 5000.0, borrower="AGT-03").status_code == 409
    assert get_facility_ledger(facility)["paid_bdt"] == 5000.0


def test_f11_canonical_ids_never_seed_ghost_facilities(client):
    # Fixture presets must not turn into ledger rows on a live path, in any environment.
    assert mfs(client, "INV-2026-DHAKA", "BK-GHOST-0001", 1515.41).status_code == 404
    assert signed(client, "POST", "/api/kendra/repay", {"facility_id": "INV-2026-DHAKA-001"}).status_code == 404
    assert signed(client, "POST", "/api/kendra/bailout", {
        "facility_id": "INV-MONSOON-003", "weather_attestation": signed_weather("INV-MONSOON-003")}).status_code == 404
    for fid in ("INV-2026-DHAKA", "INV-2026-DHAKA-001", "INV-MONSOON-003"):
        assert get_facility_ledger(fid) is None


class LiquidatingGateway(EvmEscrowGateway):
    def liquidate_default(self, facility_id):
        try:
            tx = self.env.escrow.functions.liquidateDefault(to_bytes32(facility_id)).transact({"from": self.env.relayer})
        except Exception as exc:  # noqa: BLE001
            return _failed(f"LIQUIDATION_REVERTED: {type(exc).__name__}")
        return TransactionResult(tx_mode="LIVE_RPC_BROADCAST", status="CHAIN_SETTLED", tx_hash="0x" + bytes(tx).hex())


def test_f12_partial_payment_then_maturity_defaults_and_stops_credits(client, evm):
    runner = SyndicateFSMRunner(chain_gateway=LiquidatingGateway(evm))
    client.use(runner)
    body = execute(client, amount=800, tenor=1).json()  # the largest 1-day loan the DSCR gate allows is ~900
    facility = body["facility_id"]
    assert body["status"] == "ACTIVE"
    assert mfs(client, facility, "BK-PARTIAL-0001", 300.0).json()["status"] == "ACTIVE"

    assert client.post("/api/kendra/default", json={"facility_id": facility}).status_code == 401
    assert signed(client, "POST", "/api/kendra/default", {"facility_id": "x"}).status_code == 400
    assert signed(client, "POST", "/api/kendra/default", {"facility_id": "INV-UNKNOWN-0002"}).status_code == 404
    early = signed(client, "POST", "/api/kendra/default", {"facility_id": facility})
    assert early.status_code == 409 and "FACILITY_NOT_MATURED" in early.text
    with pytest.raises(FacilityConflictError, match="FACILITY_NOT_MATURED"):
        runner.run_default_sweep(facility)
    assert get_facility_ledger(facility)["status"] == "ACTIVE"

    terms = body["final_terms"]
    matured = int(time.time()) + (terms["tenor_days"] + terms["grace_days"]) * 86400 + 60
    evm.w3.provider.ethereum_tester.time_travel(matured)
    result = runner.run_default_sweep(facility, now=matured)
    assert result["status"] == "DEFAULTED" and result["onchain_tx"]["tx_mode"] == "LIVE_RPC_BROADCAST"
    assert evm.escrow.functions.getFacility(chain_terms(FacilityTerms(**terms))["invoiceId"]).call()[7] == 5  # DEFAULTED
    ledger = get_facility_ledger(facility)
    assert ledger["status"] == "DEFAULTED" and ledger["paid_bdt"] == 300.0
    assert mfs(client, facility, "BK-PARTIAL-0002", 300.0).status_code == 409  # no credits after liquidation
    with pytest.raises(FacilityConflictError):
        runner.run_default_sweep(facility, now=matured)


# ------------------------------------------------------------------------------------- availability


def test_f13_rate_limits_hold_per_visitor_not_one_bucket_for_every_visitor(client):
    # The BFF now forwards each visitor's IP (src/lib/zerotrust.ts endUserIp); this pins the FastAPI half.
    visitor = {"X-Forwarded-For": "198.51.100.7"}
    codes = [client.post("/api/kendra/execute", json={}, headers=visitor).status_code for _ in range(11)]
    assert codes[:10] == [400] * 10 and codes[10] == 429  # still throttled for that visitor
    assert client.post("/api/kendra/execute", json={}, headers={"X-Forwarded-For": "203.0.113.9"}).status_code == 400


# ------------------------------------------------------------- independent review findings (R-series)

TX = "0x" + "ab" * 32
SETTLED = {"tx_mode": "LIVE_AA_USEROP", "status": "CHAIN_SETTLED", "userOpHash": USEROP, "tx_hash": TX}


def live_active_facility(client, handler=None, **gateway_kwargs):
    """An ACTIVE facility originated through the worker-backed (live-mode) gateway."""
    gateway = worker_gateway(handler or (lambda request: httpx.Response(202, json=SETTLED)))
    for key, value in gateway_kwargs.items():
        setattr(gateway, key, value)
    runner = SyndicateFSMRunner(chain_gateway=gateway)
    client.use(runner)
    body = execute(client, amount=800, tenor=1).json()
    assert body["status"] == "ACTIVE", body
    return runner, body


def test_r_c1_production_refuses_test_issuer_weather_attestations(client, monkeypatch):
    from api.core.attestations import SignedDataAttestation, verify_monsoon_attestation

    attestation = SignedDataAttestation(**signed_weather("INV-ANY-FACILITY"))
    assert verify_monsoon_attestation(attestation, "INV-ANY-FACILITY")  # test issuer: fine outside production
    monkeypatch.setenv("KENDRA_ENV", "production")
    assert not verify_monsoon_attestation(attestation, "INV-ANY-FACILITY")  # its key is public in the repo


def test_r_c2_timeout_after_sending_is_never_a_durable_failure_and_reconciles_by_key(client):
    posted, keys = [], []

    def worker(request: httpx.Request):
        if request.method == "POST":
            posted.append(request)
            keys.append(json.loads(request.content)["idempotency_key"])
            raise httpx.ReadTimeout("worker still waiting for the receipt", request=request)
        assert request.url.path == f"/v1/userops/by-key/{keys[0]}"
        return httpx.Response(200, json={"tx_mode": "LIVE_AA_USEROP", "status": "CHAIN_SETTLEMENT_PENDING",
                                         "userOpHash": USEROP})

    client.use(SyndicateFSMRunner(chain_gateway=worker_gateway(worker)))
    body = execute(client).json()
    facility = body["facility_id"]
    ledger = get_facility_ledger(facility)
    assert ledger["status"] == "READY_FOR_CHAIN" and ledger["tx_result"]["outcome_unknown"]  # no verdict recorded
    assert client.post("/api/kendra/reconcile", json={"facility_id": facility}).status_code == 401
    after = signed(client, "POST", "/api/kendra/reconcile", {"facility_id": facility}).json()
    assert after["status"] == "CHAIN_SETTLEMENT_PENDING" and after["tx_result"]["userOpHash"] == USEROP
    assert len(posted) == 1  # looked up by idempotency key, never resubmitted


def test_r_c2_unknown_submission_the_worker_never_received_fails_on_reconcile(client):
    def worker(request: httpx.Request):
        if request.method == "POST":
            raise httpx.ReadTimeout("lost", request=request)
        return httpx.Response(404, json={"error": "UNKNOWN_SUBMISSION"})

    runner = SyndicateFSMRunner(chain_gateway=worker_gateway(worker))
    client.use(runner)
    facility = execute(client).json()["facility_id"]
    assert runner.reconcile_pending(facility)["status"] == "CHAIN_SETTLEMENT_FAILED"


def test_r_i1_worker_lookups_sign_their_path_and_errors_never_fail_a_pending_facility(client):
    signatures, gets = set(), iter([httpx.Response(401, json={"error": "UNAUTHORIZED"})])

    def worker(request: httpx.Request):
        if request.method == "POST":
            return httpx.Response(202, json={"tx_mode": "LIVE_AA_USEROP", "status": "CHAIN_SETTLEMENT_PENDING",
                                             "userOpHash": USEROP})
        ts = request.headers["X-ZeroTrust-Timestamp"]
        assert request.headers["X-ZeroTrust-Signature"] == compute_hmac_signature(
            "fault-worker-secret", ts, request.url.path)
        signatures.add(request.headers["X-ZeroTrust-Signature"])
        return next(gets)

    runner = SyndicateFSMRunner(chain_gateway=worker_gateway(worker))
    client.use(runner)
    facility = execute(client).json()["facility_id"]
    still = runner.reconcile_pending(facility)  # a worker 401 is not a chain verdict
    assert still["status"] == "CHAIN_SETTLEMENT_PENDING" and still["tx_result"]["userOpHash"] == USEROP
    assert len(signatures) == 1


def test_r_i2_live_repayment_needs_mfs_receipts_and_sends_nothing_without_them(client):
    posted = []

    def worker(request: httpx.Request):
        posted.append(json.loads(request.content)["action"])
        return httpx.Response(202, json=SETTLED)

    _, body = live_active_facility(client, worker)
    response = signed(client, "POST", "/api/kendra/repay", {"facility_id": body["facility_id"]})
    assert response.status_code == 409 and "REPAYMENT_NEEDS_MFS_RECEIPTS" in response.text
    assert posted == ["ORIGINATE"]
    assert get_facility_ledger(body["facility_id"])["paid_bdt"] == 0


def test_r_i3_i4_failed_liquidation_resumes_prior_status_and_keeps_origination_evidence(client):
    class NotLiveRelayer:
        def can_broadcast_live(self):
            return False

    runner, body = live_active_facility(client, _relayer=NotLiveRelayer())
    facility = body["facility_id"]
    terms = body["final_terms"]
    matured = int(time.time()) + (terms["tenor_days"] + terms["grace_days"]) * 86400 + 60
    result = runner.run_default_sweep(facility, now=matured)
    assert result["status"] == "ACTIVE" and "RELAYER_NOT_LIVE" in result["onchain_tx"]["error"]
    ledger = get_facility_ledger(facility)
    assert ledger["status"] == "ACTIVE"  # still payable, not locked in CHAIN_SETTLEMENT_FAILED
    assert ledger["tx_result"]["origination"]["userOpHash"] == USEROP and ledger["tx_result"]["origination"]["tx_hash"] == TX
    assert mfs(client, facility, "BK-AFTER-FAILED-DEFAULT", 100.0).json()["status"] == "ACTIVE"


def test_r_i6_rate_limit_trusts_the_end_user_header_only_on_hmac_signed_requests(client):
    as_visitor = lambda ip: {"X-Kendra-End-User-IP": ip}  # noqa: E731
    codes = [signed(client, "POST", "/api/kendra/execute", {}, headers=as_visitor("198.51.100.20")).status_code
             for _ in range(11)]
    assert codes[:10] == [400] * 10 and codes[10] == 429
    assert signed(client, "POST", "/api/kendra/execute", {}, headers=as_visitor("198.51.100.21")).status_code == 400
    # Unsigned callers cannot pick their bucket with the header: they all share the transport client's bucket.
    spoofed = [client.post("/api/kendra/execute", json={}, headers=as_visitor(f"203.0.113.{n}")).status_code
               for n in range(11)]
    assert spoofed[10] == 429


def test_r_m4_production_never_falls_back_to_dev_funder(monkeypatch):
    from api.core import syndicate_fsm
    monkeypatch.delenv("KENDRA_FUNDER_ADDRESS", raising=False)
    monkeypatch.setenv("KENDRA_ENV", "production")
    with pytest.raises(RuntimeError, match="KENDRA_FUNDER_ADDRESS"):
        syndicate_fsm._funder_address()
    monkeypatch.delenv("KENDRA_ENV")
    monkeypatch.delenv("VERCEL_ENV", raising=False)
    assert syndicate_fsm._funder_address() == syndicate_fsm.DEV_FUNDER_ADDRESS
