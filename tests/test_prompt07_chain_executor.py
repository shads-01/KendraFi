# -*- coding: utf-8 -*-
"""
KendraFi Layer-5 Chain Executor & EIP-712 Signer Test Suite
===========================================================
Prompt 07 Verification:
- Tests ZeroTrustSessionKeySigner EIP-712 hashing and signature generation.
- Verifies exact match with KendraEscrow.sol's DOMAIN_SEPARATOR and struct typehashes.
- Tests 4-of-5 quorum signature recovery and EIP-55 address normalization.
- Tests KendraChainRelayer serverless nonce management.
- Tests transparent badging: LIVE_RPC_BROADCAST vs REPLAY_OF_VERIFIED_TESTNET_TX.
- Tests on-chain execution with local Anvil testnet (when available) or verified deterministic fallback.
"""

import json
import os
import subprocess
import time
from pathlib import Path
import pytest
from eth_abi import encode
from eth_account import Account
from web3 import Web3

from api.core.chain_executor import (
    ZeroTrustSessionKeySigner,
    KendraChainRelayer,
    EIP712_DOMAIN_TYPEHASH,
    BORROWER_INTENT_TYPEHASH,
    GUARANTEE_STAKE_TYPEHASH,
    build_facility_terms,
    hash_facility_terms,
    to_bytes32,
    to_bdtc_wei,
    from_bdtc_wei,
    DEFAULT_AGENT_KEYS,
)


@pytest.fixture
def signer():
    contract = Web3.to_checksum_address("0x5aAdFB43eF8dAF45DD80F4676345b7676f1D70e3")
    return ZeroTrustSessionKeySigner(chain_id=84532, verifying_contract=contract)


@pytest.fixture
def relayer():
    contract = Web3.to_checksum_address("0x5aAdFB43eF8dAF45DD80F4676345b7676f1D70e3")
    bdtc = Web3.to_checksum_address("0xf13D09eD3cbdD1C930d4de74808de1f33B6b3D4f")
    return KendraChainRelayer(
        rpc_url="http://127.0.0.1:8545",  # Anvil default
        escrow_address=contract,
        bdtc_address=bdtc,
        chain_id=84532,
    )


# ==============================================================================
# 1. EIP-712 CRYPTOGRAPHIC STRUCT HASHES & ADDRESS NORMALIZATION
# ==============================================================================

def test_eip712_domain_separator_computation(signer):
    """Verifies that domain separator matches KendraEscrow.sol specification."""
    dom_sep = signer.get_domain_separator()
    assert isinstance(dom_sep, bytes)
    assert len(dom_sep) == 32

    # Recompute independently
    from eth_abi import encode
    expected = Web3.keccak(
        encode(
            ["bytes32", "bytes32", "bytes32", "uint256", "address"],
            [
                EIP712_DOMAIN_TYPEHASH,
                Web3.keccak(text="KendraFi"),
                Web3.keccak(text="1"),
                84532,
                signer.verifying_contract,
            ],
        )
    )
    assert dom_sep == expected


def test_address_normalization_and_checksumming():
    """Verifies all lowercase or mixed-case addresses are normalized with Web3.to_checksum_address."""
    raw_addr = "0x71c0000000000000000000000000000000000a91"
    normalized = Web3.to_checksum_address(raw_addr)
    assert Web3.is_checksum_address(normalized)
    assert normalized == "0x71c0000000000000000000000000000000000a91"


def _canonical_terms(signer, **overrides):
    kwargs = dict(
        invoice_id="INV-2026-DHAKA-001",
        borrower=signer.agent_wallets["AGT-01"],
        supplier="0x71c0000000000000000000000000000000000a91",
        funder="0x" + "99" * 20,
        principal=to_bdtc_wei(45000.00),
        gross_repayment=to_bdtc_wei(45462.33),
        tenor_days=30,
        guarantors=[signer.agent_wallets[a] for a in ("AGT-04", "AGT-02", "AGT-03")],
        guarantor_stakes=[to_bdtc_wei(18184.93), to_bdtc_wei(15911.82), to_bdtc_wei(11365.58)],
        deadline=1767225600,
    )
    kwargs.update(overrides)
    return build_facility_terms(**kwargs)


def test_borrower_intent_struct_hash(signer):
    """BorrowerIntent(bytes32 termsHash,address borrower) binds the complete terms hash."""
    terms = _canonical_terms(signer)
    th = hash_facility_terms(terms)
    shash = signer.compute_borrower_struct_hash(th, terms["borrower"])
    assert shash == Web3.keccak(encode(["bytes32", "bytes32", "address"], [BORROWER_INTENT_TYPEHASH, th, terms["borrower"]]))
    assert BORROWER_INTENT_TYPEHASH == Web3.keccak(text="BorrowerIntent(bytes32 termsHash,address borrower)")


def test_guarantee_stake_struct_hash(signer):
    """GuaranteeStake(bytes32 termsHash,address guarantor,uint256 stakeAmount)."""
    terms = _canonical_terms(signer)
    th = hash_facility_terms(terms)
    g, stake = terms["guarantors"][0], terms["guarantorStakes"][0]
    shash = signer.compute_guarantee_struct_hash(th, g, stake)
    assert shash == Web3.keccak(
        encode(["bytes32", "bytes32", "address", "uint256"], [GUARANTEE_STAKE_TYPEHASH, th, g, stake])
    )
    assert GUARANTEE_STAKE_TYPEHASH == Web3.keccak(
        text="GuaranteeStake(bytes32 termsHash,address guarantor,uint256 stakeAmount)"
    )


# ==============================================================================
# 2. 4-OF-5 QUORUM SIGNATURE GENERATION & ON-CHAIN RECOVERY
# ==============================================================================

def test_generate_and_verify_quorum_signatures(signer):
    """Signature order: borrower, guarantor[0], guarantor[1], guarantor[2], all over the terms hash."""
    terms = _canonical_terms(signer)
    th = hash_facility_terms(terms)
    quorum = signer.generate_quorum_signatures(terms=terms)
    assert len(quorum) == 4 and all(isinstance(s, bytes) and len(s) == 65 for s in quorum)

    b_digest = signer.compute_typed_data_hash(signer.compute_borrower_struct_hash(th, terms["borrower"]))
    assert signer.verify_signature(b_digest, quorum[0], terms["borrower"]) is True
    for i in range(3):
        g_digest = signer.compute_typed_data_hash(
            signer.compute_guarantee_struct_hash(th, terms["guarantors"][i], terms["guarantorStakes"][i])
        )
        assert signer.verify_signature(g_digest, quorum[i + 1], terms["guarantors"][i]) is True


def test_tampered_terms_fail_verification(signer):
    """Changing any signed field (here tenor and grace) changes the terms hash and breaks the signature."""
    terms = _canonical_terms(signer)
    sig = signer.sign_borrower_intent(signer.agent_keys["AGT-01"], hash_facility_terms(terms), terms["borrower"])
    for field, value in (("tenorDays", 31), ("graceDays", 0), ("funder", signer.agent_wallets["AGT-01"])):
        tampered = hash_facility_terms({**terms, field: value})
        digest = signer.compute_typed_data_hash(signer.compute_borrower_struct_hash(tampered, terms["borrower"]))
        assert signer.verify_signature(digest, sig, terms["borrower"]) is False


def test_terms_builder_validates_shape(signer):
    with pytest.raises(ValueError):
        _canonical_terms(signer, guarantors=[signer.agent_wallets["AGT-04"]])
    with pytest.raises(ValueError):
        _canonical_terms(signer, grace_days=15)
    terms = _canonical_terms(signer)
    assert sum(terms["guarantorStakes"]) == terms["grossRepayment"]
    assert Web3.is_checksum_address(terms["funder"])


# ==============================================================================
# 3. SERVERLESS NONCE MANAGER & MONOTONIC SAFETY
# ==============================================================================

def test_serverless_nonce_manager_monotonic_increments(relayer):
    """Verifies get_next_nonce advances monotonically."""
    n1 = relayer.get_next_nonce()
    n2 = relayer.get_next_nonce()
    n3 = relayer.get_next_nonce()

    assert n2 > n1
    assert n3 > n2
    assert n3 == n1 + 2


# ==============================================================================
# 4. HONEST RELAYER & REPLAY BADGING
# ==============================================================================

def test_eoa_address_rejected_by_contract_code_check():
    """Verifies KendraChainRelayer.has_deployed_contract rejects EOAs with zero bytecode."""
    relayer_eoa = KendraChainRelayer(
        rpc_url="http://127.0.0.1:9999",
        escrow_address="0x5aAdFB43eF8dAF45DD80F4676345b7676f1D70e3",
        chain_id=84532,
    )
    assert relayer_eoa.has_deployed_contract() is False
    assert relayer_eoa.can_broadcast_live() is False


def test_execute_onchain_escrow_replay_mode(relayer):
    """
    Verifies execute_onchain_escrow in honest offline simulation mode when no deployed
    testnet tx receipt exists (never fabricates a verified tx_hash).
    """
    invoice_id = "INV-2026-DHAKA-001"
    borrower = "0x14dC79964da2C08b23698B3D3cc7Ca32193d9955"
    supplier = "0x71c0000000000000000000000000000000000a91"

    # Force disconnected mode to test offline fallback
    relayer.w3 = Web3(Web3.HTTPProvider("http://127.0.0.1:9999"))

    res = relayer.execute_onchain_escrow(
        invoice_id=invoice_id,
        borrower=borrower,
        supplier=supplier,
        principal_bdt=45000.00,
        gross_repayment_bdt=45462.33,
        tenor_days=30,
    )

    assert res["tx_mode"] == "OFFLINE_SIMULATION"
    assert res["status"] == "SUCCESS"
    assert res["quorum_count"] == 4
    assert res["principal_bdt"] == 45000.00
    assert res["net_supplier_payout_bdt"] == 44325.00  # 98.5%
    assert res["mdr_fee_bdt"] == 675.00               # 1.5%
    assert res["tx_hash"] is None
    assert res["explorer_url"] is None
    assert res["simulation_id"].startswith("SIM-ESCROW-")
    assert "[OFFLINE SIMULATION]" in res["badge"]


def test_execute_onchain_repayment_sweep_replay_mode(relayer):
    """Verifies execute_onchain_repayment_sweep in honest offline simulation mode."""
    invoice_id = "INV-2026-DHAKA-001"

    relayer.w3 = Web3(Web3.HTTPProvider("http://127.0.0.1:9999"))
    res = relayer.execute_onchain_repayment_sweep(
        invoice_id=invoice_id,
        amount_bdt=45462.33,
    )

    assert res["tx_mode"] == "OFFLINE_SIMULATION"
    assert res["status"] == "SUCCESS"
    assert res["tx_hash"] is None
    assert res["amount_repaid_bdt"] == 45462.33
    assert res["peer_yield_apr_bps"] == 100
    assert "[OFFLINE SIMULATION]" in res["badge"]


def test_execute_onchain_monsoon_bailout_replay_mode(relayer):
    """Verifies execute_onchain_monsoon_bailout for covariant shock in honest offline mode."""
    invoice_id = "INV-2026-DHAKA-001"

    relayer.w3 = Web3(Web3.HTTPProvider("http://127.0.0.1:9999"))
    res = relayer.execute_onchain_monsoon_bailout(invoice_id=invoice_id)

    assert res["tx_mode"] == "OFFLINE_SIMULATION"
    assert res["status"] == "SUCCESS"
    assert res["tx_hash"] is None
    assert res["bailout_reason"] == "COVARIANT_MONSOON_FLOODING_EXOGENOUS_SHOCK"


def test_monsoon_grace_and_default_offline_modes_never_fake_hashes(relayer):
    relayer.w3 = Web3(Web3.HTTPProvider("http://127.0.0.1:9999"))
    grace = relayer.execute_onchain_monsoon_grace("INV-2026-DHAKA-001", Web3.keccak(text="TEST weather attestation"))
    assert grace["tx_mode"] == "OFFLINE_SIMULATION" and grace["tx_hash"] is None
    assert grace["extension_days"] == 14
    default = relayer.execute_onchain_default_liquidation("INV-2026-DHAKA-001")
    assert default["tx_mode"] == "OFFLINE_SIMULATION" and default["tx_hash"] is None
    with pytest.raises(ValueError):
        relayer.execute_onchain_monsoon_grace("INV-2026-DHAKA-001", b"\x00" * 32)


def test_execute_onchain_adversarial_log_replay_mode(relayer):
    """Verifies execute_onchain_adversarial_log with checksummed invalid supplier."""
    invoice_id = "INV-2026-DHAKA-001"
    invalid_supplier = "0xdead00000000000000000000000000000000beef"
    reason = "X402_UNVERIFIED_SUPPLIER_ADDRESS"

    relayer.w3 = Web3(Web3.HTTPProvider("http://127.0.0.1:9999"))
    res = relayer.execute_onchain_adversarial_log(
        invoice_id=invoice_id,
        invalid_supplier=invalid_supplier,
        reason=reason,
    )

    assert res["tx_mode"] == "OFFLINE_SIMULATION"
    assert res["status"] == "SUCCESS"
    assert res["tx_hash"] is None
    assert res["invalid_supplier"] == Web3.to_checksum_address(invalid_supplier)
    assert res["reason"] == reason


# ==============================================================================
# 5. LIVE ON-CHAIN BROADCAST INTEGRATION TEST (ANVIL OR IN-PROCESS PY-EVM RPC)
# ==============================================================================

def _find_anvil_binary() -> str | None:
    import shutil
    for cand in (
        shutil.which("anvil"),
        shutil.which("anvil.exe"),
        os.path.expanduser("~/.foundry/bin/anvil"),
        os.path.expanduser("~/.foundry/bin/anvil.exe"),
    ):
        if cand and os.path.exists(cand):
            return cand
    return None


def _start_pyevm_jsonrpc_server():
    """
    Starts a real local HTTP JSON-RPC server backed by eth-tester / PyEVMBackend
    so KendraChainRelayer executes full HTTP Web3 live RPC broadcasts even when
    the external Foundry `anvil` CLI binary is not installed on Windows/CI.
    """
    import threading
    from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
    from eth_tester import EthereumTester, PyEVMBackend
    from web3.providers.eth_tester import EthereumTesterProvider

    tester = EthereumTester(PyEVMBackend())
    provider = EthereumTesterProvider(tester)
    lock = threading.Lock()

    def _json_safe(obj):
        if isinstance(obj, (bytes, bytearray)):
            return "0x" + obj.hex()
        if hasattr(obj, "hex") and not isinstance(obj, str):
            val = obj.hex()
            return val if str(val).startswith("0x") else f"0x{val}"
        if isinstance(obj, dict):
            return {k: _json_safe(v) for k, v in obj.items()}
        if isinstance(obj, (list, tuple)):
            return [_json_safe(v) for v in obj]
        return obj

    def _to_camel_rpc(obj, int_hex_keys):
        if obj is None:
            return None
        if isinstance(obj, list):
            return [_to_camel_rpc(x, int_hex_keys) for x in obj]
        if not isinstance(obj, dict):
            return obj
        key_map = {
            "transaction_hash": "transactionHash",
            "transaction_index": "transactionIndex",
            "block_hash": "blockHash",
            "block_number": "blockNumber",
            "gas_used": "gasUsed",
            "cumulative_gas_used": "cumulativeGasUsed",
            "contract_address": "contractAddress",
            "logs_bloom": "logsBloom",
            "effective_gas_price": "effectiveGasPrice",
            "state_root": "stateRoot",
            "log_index": "logIndex",
            "parent_hash": "parentHash",
            "sha3_uncles": "sha3Uncles",
            "transactions_root": "transactionsRoot",
            "receipts_root": "receiptsRoot",
            "gas_limit": "gasLimit",
            "base_fee_per_gas": "baseFeePerGas",
        }
        out = {}
        for k, v in obj.items():
            ck = key_map.get(k, k)
            if ck == "logs" and isinstance(v, list):
                out[ck] = [_to_camel_rpc(item, int_hex_keys) for item in v]
            elif ck in int_hex_keys and isinstance(v, int) and not isinstance(v, bool):
                out[ck] = hex(v)
            else:
                out[ck] = _json_safe(v)
        return out

    class _Handler(BaseHTTPRequestHandler):
        def log_message(self, format, *args):
            return

        def do_POST(self):
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length)
            payload = json.loads(raw.decode("utf-8"))
            batch = payload if isinstance(payload, list) else [payload]
            responses = []
            hex_fields = {
                "transactionIndex", "blockNumber", "gasUsed", "cumulativeGasUsed",
                "effectiveGasPrice", "status", "logIndex", "gasLimit", "baseFeePerGas",
                "timestamp", "size",
            }
            default_caller = tester.get_accounts()[0]
            for item in batch:
                method = item.get("method")
                params = list(item.get("params", []))
                if method in ("eth_call", "eth_estimateGas") and params and isinstance(params[0], dict) and not params[0].get("from"):
                    params[0] = {**params[0], "from": default_caller}
                req_id = item.get("id")
                try:
                    with lock:
                        res = provider.make_request(method, params)
                    if "error" in res and res["error"] is not None:
                        err = res["error"]
                        responses.append({"jsonrpc": "2.0", "id": req_id, "error": err if isinstance(err, dict) else {"code": -32000, "message": str(err)}})
                    else:
                        result_val = res.get("result")
                        if method in ("eth_chainId", "eth_blockNumber", "eth_getTransactionCount", "eth_gasPrice", "eth_estimateGas") and isinstance(result_val, int):
                            result_val = hex(result_val)
                        elif method == "net_version" and isinstance(result_val, int):
                            result_val = str(result_val)
                        elif method in ("eth_getTransactionReceipt", "eth_getBlockByNumber", "eth_getBlockByHash"):
                            result_val = _to_camel_rpc(result_val, hex_fields)
                        responses.append({"jsonrpc": "2.0", "id": req_id, "result": _json_safe(result_val)})
                except Exception as exc:
                    responses.append({"jsonrpc": "2.0", "id": req_id, "error": {"code": -32000, "message": str(exc)}})

            out = responses if isinstance(payload, list) else responses[0]
            body = json.dumps(out).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    server = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, tester, f"http://127.0.0.1:{port}"


def test_live_anvil_escrow_execution_and_repayment():
    """
    Executes full KendraEscrow + MockBDTc deployment, guarantor collateral locks,
    live 4-of-5 EIP-712 quorum settlement (`tx_mode == 'LIVE_RPC_BROADCAST'`),
    and full repayment sweep over HTTP JSON-RPC (external Anvil when available,
    or in-process PyEVM JSON-RPC server so zero test environments skip).
    """
    anvil_bin = _find_anvil_binary()
    proc = None
    pyevm_server = None
    rpc_url = ""
    deployer_key = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"
    deployer_acct = Account.from_key(deployer_key)

    if anvil_bin:
        port = 8599
        rpc_url = f"http://127.0.0.1:{port}"
        proc = subprocess.Popen(
            [anvil_bin, "--port", str(port), "--silent"],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        time.sleep(1.0)
        chain_id = 31337
    else:
        pyevm_server, tester, rpc_url = _start_pyevm_jsonrpc_server()
        w3_seed = Web3(Web3.HTTPProvider(rpc_url))
        # Fund Anvil deployer key on PyEVM using pre-funded genesis account[0]
        tester.send_transaction({
            "from": w3_seed.eth.accounts[0],
            "to": deployer_acct.address,
            "value": 50 * 10**18,
            "gas": 21_000,
            "gas_price": w3_seed.eth.gas_price,
        })
        chain_id = w3_seed.eth.chain_id

    try:
        w3 = Web3(Web3.HTTPProvider(rpc_url))
        assert w3.is_connected(), "Local RPC node failed to start"

        # Load bytecode and ABIs from Foundry artifacts
        contracts_out = Path(__file__).resolve().parent.parent / "contracts" / "out"
        with open(contracts_out / "MockBDTc.sol" / "MockBDTc.json") as f:
            bdtc_artifact = json.load(f)
        with open(contracts_out / "KendraEscrow.sol" / "KendraEscrow.json") as f:
            escrow_artifact = json.load(f)

        # 1. Deploy MockBDTc
        BdtcFactory = w3.eth.contract(abi=bdtc_artifact["abi"], bytecode=bdtc_artifact["bytecode"]["object"])
        tx_bdtc = BdtcFactory.constructor().build_transaction({
            "from": deployer_acct.address,
            "nonce": w3.eth.get_transaction_count(deployer_acct.address),
            "gas": 3000000,
            "gasPrice": max(w3.eth.gas_price, 10**9),
            "chainId": chain_id,
        })
        signed = w3.eth.account.sign_transaction(tx_bdtc, deployer_key)
        h = w3.eth.send_raw_transaction(signed.raw_transaction)
        rcpt_bdtc = w3.eth.wait_for_transaction_receipt(h)
        bdtc_addr = rcpt_bdtc.contractAddress

        # 2. Deploy KendraEscrow
        EscrowFactory = w3.eth.contract(abi=escrow_artifact["abi"], bytecode=escrow_artifact["bytecode"]["object"])
        tx_escrow = EscrowFactory.constructor(bdtc_addr, deployer_acct.address).build_transaction({
            "from": deployer_acct.address,
            "nonce": w3.eth.get_transaction_count(deployer_acct.address),
            "gas": 4000000,
            "gasPrice": max(w3.eth.gas_price, 10**9),
            "chainId": chain_id,
        })
        signed = w3.eth.account.sign_transaction(tx_escrow, deployer_key)
        h = w3.eth.send_raw_transaction(signed.raw_transaction)
        rcpt_escrow = w3.eth.wait_for_transaction_receipt(h)
        escrow_addr = rcpt_escrow.contractAddress

        # 3. Whitelist Supplier & Fund Relayer
        escrow_contract = w3.eth.contract(address=escrow_addr, abi=escrow_artifact["abi"])
        bdtc_contract = w3.eth.contract(address=bdtc_addr, abi=bdtc_artifact["abi"])
        supplier = "0x71c0000000000000000000000000000000000a91"

        # Whitelist supplier
        tx_wl = escrow_contract.functions.setKYBSupplier(supplier, True).build_transaction({
            "from": deployer_acct.address,
            "nonce": w3.eth.get_transaction_count(deployer_acct.address, "pending"),
            "gas": 200000,
            "gasPrice": max(w3.eth.gas_price, 10**9),
            "chainId": chain_id,
        })
        signed_wl = w3.eth.account.sign_transaction(tx_wl, deployer_key)
        h_wl = w3.eth.send_raw_transaction(signed_wl.raw_transaction)
        w3.eth.wait_for_transaction_receipt(h_wl)

        # Approve BDTc for Escrow from Relayer & fund bailout reserve
        tx_app = bdtc_contract.functions.approve(escrow_addr, 2**256 - 1).build_transaction({
            "from": deployer_acct.address,
            "nonce": w3.eth.get_transaction_count(deployer_acct.address, "pending"),
            "gas": 200000,
            "gasPrice": max(w3.eth.gas_price, 10**9),
            "chainId": chain_id,
        })
        signed_app = w3.eth.account.sign_transaction(tx_app, deployer_key)
        w3.eth.wait_for_transaction_receipt(w3.eth.send_raw_transaction(signed_app.raw_transaction))

        # Deposit real ERC-20 guarantor collateral so on-chain lock succeeds
        borrower_acct = Account.from_key(DEFAULT_AGENT_KEYS["AGT-01"])
        borrower_addr = borrower_acct.address
        guarantor_addrs = [
            Account.from_key(DEFAULT_AGENT_KEYS["AGT-04"]).address,
            Account.from_key(DEFAULT_AGENT_KEYS["AGT-02"]).address,
            Account.from_key(DEFAULT_AGENT_KEYS["AGT-03"]).address,
        ]
        for g_addr in guarantor_addrs:
            tx_dep = escrow_contract.functions.depositCollateral(g_addr, to_bdtc_wei(50000.0)).build_transaction({
                "from": deployer_acct.address,
                "nonce": w3.eth.get_transaction_count(deployer_acct.address, "pending"),
                "gas": 200000,
                "gasPrice": max(w3.eth.gas_price, 10**9),
                "chainId": chain_id,
            })
            signed_dep = w3.eth.account.sign_transaction(tx_dep, deployer_key)
            w3.eth.wait_for_transaction_receipt(w3.eth.send_raw_transaction(signed_dep.raw_transaction))

        # Governance registers the Kendra members (EOA agents sign for themselves).
        for member in [borrower_addr, *guarantor_addrs]:
            tx_reg = escrow_contract.functions.registerAgentSessionSigner(member, member).build_transaction({
                "from": deployer_acct.address,
                "nonce": w3.eth.get_transaction_count(deployer_acct.address, "pending"),
                "gas": 200000,
                "gasPrice": max(w3.eth.gas_price, 10**9),
                "chainId": chain_id,
            })
            signed_reg = w3.eth.account.sign_transaction(tx_reg, deployer_key)
            w3.eth.wait_for_transaction_receipt(w3.eth.send_raw_transaction(signed_reg.raw_transaction))

        # 4. Initialize Relayer on HTTP JSON-RPC
        live_relayer = KendraChainRelayer(
            rpc_url=rpc_url,
            relayer_private_key=deployer_key,
            escrow_address=escrow_addr,
            bdtc_address=bdtc_addr,
            chain_id=chain_id,
            allow_anvil_defaults=True,
        )

        # 5. Execute On-Chain Escrow Live
        invoice_id = "INV-LIVE-DHAKA-001"
        res_escrow = live_relayer.execute_onchain_escrow(
            invoice_id=invoice_id,
            borrower=borrower_addr,
            supplier=supplier,
            principal_bdt=45000.00,
            gross_repayment_bdt=45462.33,
            tenor_days=30,
            guarantors=guarantor_addrs,
            guarantor_stakes_bdt=[18184.93, 15911.82, 11365.58],
        )

        assert res_escrow["tx_mode"] == "LIVE_RPC_BROADCAST"
        assert res_escrow["status"] == "SUCCESS"
        assert res_escrow["block_number"] > 0
        assert res_escrow["gas_used"] > 0
        assert res_escrow["net_supplier_payout_bdt"] == 44325.00

        # Supplier received 44,325 BDTc
        sup_bal = bdtc_contract.functions.balanceOf(supplier).call()
        assert sup_bal == to_bdtc_wei(44325.00)

        # 6. Monsoon grace: relayer-only one-shot +14 days on the live facility, collateral stays locked
        inv_b32 = to_bytes32(invoice_id)
        due_before = escrow_contract.functions.dueAt(inv_b32).call()
        res_grace = live_relayer.execute_onchain_monsoon_grace(invoice_id, Web3.keccak(text="TEST-LABELLED weather"))
        assert res_grace["tx_mode"] == "LIVE_RPC_BROADCAST", res_grace.get("error")
        assert escrow_contract.functions.dueAt(inv_b32).call() - due_before == 14 * 86400
        # The removed bailout is never broadcast, even when a live chain is configured.
        shim = live_relayer.execute_onchain_monsoon_bailout(invoice_id)
        assert shim["tx_mode"] == "ONCHAIN_ERROR" and shim["tx_hash"] is None

        # 7. Execute Repayment Sweep Live
        res_sweep = live_relayer.execute_onchain_repayment_sweep(
            invoice_id=invoice_id,
            amount_bdt=45462.33,
        )

        assert res_sweep["tx_mode"] == "LIVE_RPC_BROADCAST"
        assert res_sweep["status"] == "SUCCESS"
        assert res_sweep["block_number"] > 0
        assert res_sweep["amount_repaid_bdt"] == 45462.33

    finally:
        if proc is not None:
            proc.terminate()
            proc.wait()
        if pyevm_server is not None:
            pyevm_server.shutdown()
            pyevm_server.server_close()


def test_fallback_escrow_abi_matches_compiled_artifact(relayer, monkeypatch):
    """The inline ABI (used when contracts/out is absent, e.g. on Vercel) must match the compiled contract."""
    artifact = Path(__file__).resolve().parent.parent / "contracts" / "out" / "KendraEscrow.sol" / "KendraEscrow.json"
    if not artifact.exists():
        pytest.skip("contracts/out not built")
    compiled = {f["name"]: f for f in json.loads(artifact.read_text())["abi"] if f.get("type") == "function"}
    monkeypatch.setattr(Path, "exists", lambda self: False)
    fallback = relayer._load_contract_abi("KendraEscrow")

    def sig(fn):
        def t(i):
            return "(" + ",".join(t(c) for c in i["components"]) + ")" if i["type"] == "tuple" else i["type"]
        return [t(i) for i in fn["inputs"]], [o["type"] for o in fn["outputs"]]

    for fn in fallback:
        assert fn["name"] in compiled, f"fallback ABI names removed function {fn['name']}"
        assert sig(fn) == sig(compiled[fn["name"]]), fn["name"]
