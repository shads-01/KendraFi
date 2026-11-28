# -*- coding: utf-8 -*-
"""
KendraFi Layer-5 Chain Executor & Zero-Trust Session-Key Relayer
================================================================
Architectural Role: Lead 1 (Smart Contract & Account Abstraction Architect)
Location: api/core/chain_executor.py

Implements:
1. ZeroTrustSessionKeySigner: EIP-712 structured cryptographic signing matching
   KendraEscrow.sol's DOMAIN_SEPARATOR and struct typehashes. Normalizes all
   addresses to EIP-55 checksum format. Produces 4-element quorumSignatures array
   [sig_borrower_AGT01, sig_AGT04, sig_AGT02, sig_AGT03] and verifies on-chain recovery.
2. KendraChainRelayer: Serverless-safe nonce management querying on-chain pending nonces
   coordinated with Supabase's atomic get_and_increment_nonce RPC. Verifies deployed
   contract bytecode before broadcasting live transactions to Base Sepolia / Anvil /
   FISCO BCOS with honest transaction-mode badging.
"""

from __future__ import annotations

import json
import logging
import os
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple, Union

from eth_abi import encode
from eth_account import Account
from hexbytes import HexBytes
from web3 import Web3

logger = logging.getLogger("kendra.chain")


def _load_local_env_once() -> None:
    """Loads .env for local non-pytest runs so FastAPI/uvicorn picks up deployed contract config."""
    if "pytest" in sys.modules or os.getenv("PYTEST_CURRENT_TEST"):
        return
    env_path = Path(__file__).resolve().parent.parent.parent / ".env"
    if not env_path.exists():
        return
    try:
        for raw_line in env_path.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            k = k.strip()
            v = v.strip().strip('"').strip("'")
            if k and v and not os.environ.get(k, "").strip():
                os.environ[k] = v
    except Exception:
        pass


_load_local_env_once()


def _env_nonempty(key: str, default: str = "") -> str:
    val = os.getenv(key, "").strip()
    return val if val else default


def _maybe_checksum(addr: str) -> Optional[str]:
    clean = (addr or "").strip()
    if not clean or clean == "0x..." or len(clean) != 42:
        return None
    try:
        return Web3.to_checksum_address(clean)
    except Exception:
        return None


# ==============================================================================
# EIP-712 CONSTANTS & TYPEHASHES (STRICT MATCH TO KendraEscrow.sol)
# ==============================================================================

EIP712_DOMAIN_TYPEHASH = Web3.keccak(
    text="EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"
)

BORROWER_INTENT_TYPEHASH = Web3.keccak(
    text="BorrowerIntent(bytes32 invoiceId,address borrower,address supplier,uint256 principal,uint256 grossRepayment)"
)

GUARANTEE_STAKE_TYPEHASH = Web3.keccak(
    text="GuaranteeStake(bytes32 invoiceId,address borrower,address supplier,uint256 principal,address guarantor,uint256 stakeAmount)"
)

DEFAULT_CHAIN_ID = int(_env_nonempty("NEXT_PUBLIC_CHAIN_ID", "84532"))  # Base Sepolia
DEFAULT_BLOCKSCOUT_URL = _env_nonempty(
    "NEXT_PUBLIC_BLOCKSCOUT_TX_BASE_URL", "https://base-sepolia.blockscout.com/tx/"
)

# Public Foundry Anvil deterministic keys — reserved strictly for local chainId 31337 / offline tests.
ANVIL_RELAYER_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"
ANVIL_AGENT_KEYS: Dict[str, str] = {
    "AGT-01": "0x4bbbf85ce3377467afe5d46f804f221813b2bb87f24d81f60f1fcdbf7cbf4356",
    "AGT-02": "0xdbda1821b80551c9d65939329250298aa3472ba22feea921c0cf5d620ea67b97",
    "AGT-03": "0x2a871d0798f97d79848a013d4936a73bf4cc922c825d33c1cf7073dff6d409c6",
    "AGT-04": "0xf214f2b1792671c30f321eeba500f4ca4d10e2c1120224ab30c230d6240fde6c",
    "AGT-05": "0x701b615bbdf8e444fb0a5a97b15642da26725ea4f7382d270818452e79f0f08a",
}

DEFAULT_AGENT_KEYS: Dict[str, str] = {
    aid: _env_nonempty(f"AGT_0{idx}_SESSION_PRIVATE_KEY", ANVIL_AGENT_KEYS[aid])
    for idx, aid in enumerate(["AGT-01", "AGT-02", "AGT-03", "AGT-04", "AGT-05"], start=1)
}

DEFAULT_RELAYER_KEY = _env_nonempty("RELAYER_PRIVATE_KEY", ANVIL_RELAYER_KEY)

# Populated upon Base Sepolia deployment; empty / unset means live deployment must be configured in env
DEFAULT_ESCROW_ADDRESS = _maybe_checksum(_env_nonempty("NEXT_PUBLIC_KENDRA_ESCROW_ADDRESS", "")) or Web3.to_checksum_address(
    "0x0000000000000000000000000000000000000000"
)
DEFAULT_BDTC_ADDRESS = _maybe_checksum(_env_nonempty("NEXT_PUBLIC_MOCK_BDTC_ADDRESS", "")) or Web3.to_checksum_address(
    "0x0000000000000000000000000000000000000000"
)

# Real Base Sepolia receipts recorded after contract deployment & execution (empty until verified live)
VERIFIED_TESTNET_RECEIPTS: Dict[str, Dict[str, Any]] = {}

KNOWN_KYB_SUPPLIERS = {
    "MEGHNA-01": Web3.to_checksum_address("0x71c0000000000000000000000000000000000a91"),
    "ISLAMPUR-02": Web3.to_checksum_address("0x82D0000000000000000000000000000000000B42"),
    "SHYAMOLI-03": Web3.to_checksum_address("0x93E0000000000000000000000000000000000c18"),
    "SQUARE-04": Web3.to_checksum_address("0xA4f0000000000000000000000000000000000D77"),
}


# ==============================================================================
# HELPER FUNCTIONS
# ==============================================================================

def to_bytes32(val: Union[str, bytes]) -> bytes:
    """Normalizes a hex string or arbitrary text to exact 32-byte bytes."""
    if isinstance(val, bytes):
        if len(val) == 32:
            return val
        if len(val) < 32:
            return val.ljust(32, b"\x00")
        return Web3.keccak(val)
    if isinstance(val, str):
        v = val.strip()
        if v.startswith("0x") and len(v) == 66:
            return bytes.fromhex(v[2:])
        return Web3.keccak(text=v)
    raise TypeError(f"Cannot convert {type(val)} to bytes32")


def to_bdtc_wei(amount_bdt: Union[int, float]) -> int:
    """Converts a BDT decimal amount to 18-decimal token wei cleanly without float rounding noise."""
    return int(round(float(amount_bdt) * 100)) * 10**16


def from_bdtc_wei(amount_wei: int) -> float:
    """Converts 18-decimal token wei to float BDT."""
    return round(float(amount_wei) / 10**18, 2)


def _resolve_agent_keys() -> Dict[str, str]:
    """Resolves current agent private keys from environment dynamically."""
    return {
        aid: _env_nonempty(f"AGT_0{idx}_SESSION_PRIVATE_KEY", ANVIL_AGENT_KEYS[aid])
        for idx, aid in enumerate(["AGT-01", "AGT-02", "AGT-03", "AGT-04", "AGT-05"], start=1)
    }


def _resolve_escrow_address() -> str:
    return _maybe_checksum(_env_nonempty("NEXT_PUBLIC_KENDRA_ESCROW_ADDRESS", "")) or DEFAULT_ESCROW_ADDRESS


def _resolve_bdtc_address() -> str:
    return _maybe_checksum(_env_nonempty("NEXT_PUBLIC_MOCK_BDTC_ADDRESS", "")) or DEFAULT_BDTC_ADDRESS


# ==============================================================================
# 1. ON-CHAIN COMPATIBLE EIP-712 SIGNER (ZeroTrustSessionKeySigner)
# ==============================================================================

class ZeroTrustSessionKeySigner:
    """
    Cryptographic EIP-712 Signer for KendraFi syndicate micro-guarantees.
    Matches KendraEscrow.sol's exact DOMAIN_SEPARATOR and struct typehashes.
    """

    def __init__(
        self,
        chain_id: Optional[int] = None,
        verifying_contract: Optional[str] = None,
        agent_keys: Optional[Dict[str, str]] = None,
        name: str = "KendraFi",
    ):
        self.chain_id = chain_id if chain_id is not None else int(_env_nonempty("NEXT_PUBLIC_CHAIN_ID", "84532"))
        contract_addr = verifying_contract or _resolve_escrow_address()
        self.verifying_contract = Web3.to_checksum_address(contract_addr)
        self.name = name

        self.domain_separator = Web3.keccak(
            encode(
                ["bytes32", "bytes32", "bytes32", "uint256", "address"],
                [
                    EIP712_DOMAIN_TYPEHASH,
                    Web3.keccak(text=self.name),
                    Web3.keccak(text="1"),
                    self.chain_id,
                    self.verifying_contract,
                ],
            )
        )

        self.agent_keys = _resolve_agent_keys()
        if agent_keys:
            self.agent_keys.update(agent_keys)

        self.agent_wallets: Dict[str, str] = {}
        for aid, pkey in self.agent_keys.items():
            if pkey and pkey.startswith("0x") and len(pkey) == 66:
                acct = Account.from_key(pkey)
                self.agent_wallets[aid] = Web3.to_checksum_address(acct.address)

    def get_domain_separator(self) -> bytes:
        """Returns the 32-byte EIP-712 DOMAIN_SEPARATOR."""
        return self.domain_separator

    def compute_borrower_struct_hash(
        self,
        invoice_id: Union[str, bytes],
        borrower: str,
        supplier: str,
        principal_wei: int,
        gross_repayment_wei: int,
    ) -> bytes:
        inv_bytes = to_bytes32(invoice_id)
        b_addr = Web3.to_checksum_address(borrower)
        s_addr = Web3.to_checksum_address(supplier)

        return Web3.keccak(
            encode(
                ["bytes32", "bytes32", "address", "address", "uint256", "uint256"],
                [
                    BORROWER_INTENT_TYPEHASH,
                    inv_bytes,
                    b_addr,
                    s_addr,
                    principal_wei,
                    gross_repayment_wei,
                ],
            )
        )

    def compute_guarantee_struct_hash(
        self,
        invoice_id: Union[str, bytes],
        borrower: str,
        supplier: str,
        principal_wei: int,
        guarantor: str,
        stake_amount_wei: int,
    ) -> bytes:
        inv_bytes = to_bytes32(invoice_id)
        b_addr = Web3.to_checksum_address(borrower)
        s_addr = Web3.to_checksum_address(supplier)
        g_addr = Web3.to_checksum_address(guarantor)

        return Web3.keccak(
            encode(
                ["bytes32", "bytes32", "address", "address", "uint256", "address", "uint256"],
                [
                    GUARANTEE_STAKE_TYPEHASH,
                    inv_bytes,
                    b_addr,
                    s_addr,
                    principal_wei,
                    g_addr,
                    stake_amount_wei,
                ],
            )
        )

    def compute_typed_data_hash(self, struct_hash: bytes) -> bytes:
        return Web3.keccak(b"\x19\x01" + self.domain_separator + struct_hash)

    def sign_borrower_intent(
        self,
        borrower_key: str,
        invoice_id: Union[str, bytes],
        borrower: str,
        supplier: str,
        principal_wei: int,
        gross_repayment_wei: int,
    ) -> bytes:
        struct_hash = self.compute_borrower_struct_hash(
            invoice_id=invoice_id,
            borrower=borrower,
            supplier=supplier,
            principal_wei=principal_wei,
            gross_repayment_wei=gross_repayment_wei,
        )
        typed_digest = self.compute_typed_data_hash(struct_hash)
        acct = Account.from_key(borrower_key)
        signed = Account._sign_hash(typed_digest, acct.key)
        return bytes(signed.signature)

    def sign_guarantee_stake(
        self,
        guarantor_key: str,
        invoice_id: Union[str, bytes],
        borrower: str,
        supplier: str,
        principal_wei: int,
        guarantor: str,
        stake_amount_wei: int,
    ) -> bytes:
        struct_hash = self.compute_guarantee_struct_hash(
            invoice_id=invoice_id,
            borrower=borrower,
            supplier=supplier,
            principal_wei=principal_wei,
            guarantor=guarantor,
            stake_amount_wei=stake_amount_wei,
        )
        typed_digest = self.compute_typed_data_hash(struct_hash)
        acct = Account.from_key(guarantor_key)
        signed = Account._sign_hash(typed_digest, acct.key)
        return bytes(signed.signature)

    def generate_quorum_signatures(
        self,
        invoice_id: Union[str, bytes],
        borrower: str,
        supplier: str,
        principal_wei: int,
        gross_repayment_wei: int,
        guarantors: List[str],
        guarantor_stakes_wei: List[int],
        borrower_agent_id: str = "AGT-01",
        guarantor_agent_ids: Optional[List[str]] = None,
    ) -> List[bytes]:
        if len(guarantors) != 3 or len(guarantor_stakes_wei) != 3:
            raise ValueError("Exactly 3 guarantors and 3 stakes required for syndicate quorum.")

        borrower_checksum = Web3.to_checksum_address(borrower)
        supplier_checksum = Web3.to_checksum_address(supplier)

        b_key = self.agent_keys.get(borrower_agent_id, self.agent_keys["AGT-01"])
        sig_borrower = self.sign_borrower_intent(
            borrower_key=b_key,
            invoice_id=invoice_id,
            borrower=borrower_checksum,
            supplier=supplier_checksum,
            principal_wei=principal_wei,
            gross_repayment_wei=gross_repayment_wei,
        )

        guarantor_key_order = guarantor_agent_ids if guarantor_agent_ids and len(guarantor_agent_ids) == 3 else ["AGT-04", "AGT-02", "AGT-03"]
        guarantor_sigs: List[bytes] = []

        for i in range(3):
            g_addr = Web3.to_checksum_address(guarantors[i])
            g_stake = guarantor_stakes_wei[i]
            g_aid = guarantor_key_order[i]
            g_key = self.agent_keys[g_aid]

            sig = self.sign_guarantee_stake(
                guarantor_key=g_key,
                invoice_id=invoice_id,
                borrower=borrower_checksum,
                supplier=supplier_checksum,
                principal_wei=principal_wei,
                guarantor=g_addr,
                stake_amount_wei=g_stake,
            )
            guarantor_sigs.append(sig)

        return [sig_borrower, guarantor_sigs[0], guarantor_sigs[1], guarantor_sigs[2]]

    def verify_signature(
        self,
        digest: bytes,
        signature: Union[bytes, str],
        expected_signer: str,
    ) -> bool:
        sig_bytes = (
            bytes.fromhex(signature[2:])
            if isinstance(signature, str) and signature.startswith("0x")
            else bytes(signature)
        )
        recovered = Account._recover_hash(digest, signature=sig_bytes)
        return recovered.lower() == Web3.to_checksum_address(expected_signer).lower()


# ==============================================================================
# 2. SERVERLESS-SAFE NONCE MANAGER & HONEST RELAYER (KendraChainRelayer)
# ==============================================================================

class KendraChainRelayer:
    """
    Broadcasts live transactions to Base Sepolia / Anvil / FISCO BCOS.
    Verifies real contract bytecode at escrow_address before broadcasting.
    """

    def __init__(
        self,
        rpc_url: Optional[str] = None,
        relayer_private_key: Optional[str] = None,
        escrow_address: Optional[str] = None,
        bdtc_address: Optional[str] = None,
        chain_id: Optional[int] = None,
        allow_anvil_defaults: Optional[bool] = None,
        allow_offline_replay: Optional[bool] = None,
    ):
        _load_local_env_once()
        self.chain_id = chain_id if chain_id is not None else int(_env_nonempty("NEXT_PUBLIC_CHAIN_ID", "84532"))
        self.rpc_url = rpc_url or _env_nonempty("BASE_SEPOLIA_RPC_URL", "https://sepolia.base.org")

        env_relayer_key = _env_nonempty("RELAYER_PRIVATE_KEY", "")
        if allow_anvil_defaults is None:
            self.allow_anvil_defaults = (self.chain_id == 31337) or bool(os.getenv("PYTEST_CURRENT_TEST"))
        else:
            self.allow_anvil_defaults = allow_anvil_defaults

        resolved_key = relayer_private_key or env_relayer_key
        if not resolved_key and self.allow_anvil_defaults:
            resolved_key = ANVIL_RELAYER_KEY

        self.relayer_private_key = resolved_key
        if self.relayer_private_key:
            self.relayer_account = Account.from_key(self.relayer_private_key)
            self.relayer_address = Web3.to_checksum_address(self.relayer_account.address)
        else:
            self.relayer_account = None
            self.relayer_address = None

        self.escrow_address = Web3.to_checksum_address(escrow_address or _resolve_escrow_address())
        self.bdtc_address = Web3.to_checksum_address(bdtc_address or _resolve_bdtc_address())

        self.w3 = Web3(Web3.HTTPProvider(self.rpc_url, request_kwargs={"timeout": 15}))
        self.signer = ZeroTrustSessionKeySigner(
            chain_id=self.chain_id,
            verifying_contract=self.escrow_address,
        )

        self.explorer_base_url = _env_nonempty(
            "NEXT_PUBLIC_BLOCKSCOUT_TX_BASE_URL", "https://base-sepolia.blockscout.com/tx/"
        )
        self._local_nonce_counter: Optional[int] = None

        if allow_offline_replay is None:
            from api.core.zerotrust_guard import is_production_runtime
            is_prod = is_production_runtime()
            self.allow_offline_replay = (not is_prod) or bool(VERIFIED_TESTNET_RECEIPTS)
        else:
            self.allow_offline_replay = allow_offline_replay

        self.escrow_abi = self._load_contract_abi("KendraEscrow")
        self.bdtc_abi = self._load_contract_abi("MockBDTc")

        zero = "0x0000000000000000000000000000000000000000"
        self.escrow_contract = (
            self.w3.eth.contract(address=self.escrow_address, abi=self.escrow_abi)
            if self.escrow_abi and self.escrow_address != zero
            else None
        )
        self.bdtc_contract = (
            self.w3.eth.contract(address=self.bdtc_address, abi=self.bdtc_abi)
            if self.bdtc_abi and self.bdtc_address != zero
            else None
        )

    def _load_contract_abi(self, contract_name: str) -> List[Dict[str, Any]]:
        """Loads ABI from contracts/out artifact directory, falling back to minimal ABI."""
        artifact_path = (
            Path(__file__).resolve().parent.parent.parent
            / "contracts"
            / "out"
            / f"{contract_name}.sol"
            / f"{contract_name}.json"
        )
        if artifact_path.exists():
            try:
                data = json.loads(artifact_path.read_text(encoding="utf-8"))
                return data.get("abi", [])
            except Exception:
                pass

        if contract_name == "KendraEscrow":
            return [
                {
                    "name": "executeSyndicateEscrow",
                    "type": "function",
                    "stateMutability": "nonpayable",
                    "inputs": [
                        {"name": "invoiceId", "type": "bytes32"},
                        {"name": "borrower", "type": "address"},
                        {"name": "supplier", "type": "address"},
                        {"name": "principal", "type": "uint256"},
                        {"name": "grossRepayment", "type": "uint256"},
                        {"name": "tenorDays", "type": "uint256"},
                        {"name": "guarantors", "type": "address[3]"},
                        {"name": "guarantorStakes", "type": "uint256[3]"},
                        {"name": "quorumSignatures", "type": "bytes[4]"},
                    ],
                    "outputs": [{"name": "netSupplierPayout", "type": "uint256"}],
                },
                {
                    "name": "repayFacility",
                    "type": "function",
                    "stateMutability": "nonpayable",
                    "inputs": [
                        {"name": "invoiceId", "type": "bytes32"},
                        {"name": "amount", "type": "uint256"},
                    ],
                    "outputs": [],
                },
                {
                    "name": "triggerBesleyCoateBailout",
                    "type": "function",
                    "stateMutability": "nonpayable",
                    "inputs": [{"name": "invoiceId", "type": "bytes32"}],
                    "outputs": [],
                },
                {
                    "name": "recordAdversarialIntercept",
                    "type": "function",
                    "stateMutability": "nonpayable",
                    "inputs": [
                        {"name": "invoiceId", "type": "bytes32"},
                        {"name": "invalidSupplier", "type": "address"},
                        {"name": "reason", "type": "string"},
                    ],
                    "outputs": [],
                },
                {
                    "name": "getFacility",
                    "type": "function",
                    "stateMutability": "view",
                    "inputs": [{"name": "invoiceId", "type": "bytes32"}],
                    "outputs": [
                        {"name": "invId", "type": "bytes32"},
                        {"name": "borrower", "type": "address"},
                        {"name": "supplier", "type": "address"},
                        {"name": "principal", "type": "uint256"},
                        {"name": "grossRepayment", "type": "uint256"},
                        {"name": "amountRepaid", "type": "uint256"},
                        {"name": "tenorDays", "type": "uint256"},
                        {"name": "status", "type": "uint8"},
                    ],
                },
                {
                    "name": "guarantorAvailableCollateral",
                    "type": "function",
                    "stateMutability": "view",
                    "inputs": [{"name": "", "type": "address"}],
                    "outputs": [{"name": "", "type": "uint256"}],
                },
                {
                    "name": "bailoutReserveBalance",
                    "type": "function",
                    "stateMutability": "view",
                    "inputs": [],
                    "outputs": [{"name": "", "type": "uint256"}],
                },
            ]
        elif contract_name == "MockBDTc":
            return [
                {
                    "name": "approve",
                    "type": "function",
                    "stateMutability": "nonpayable",
                    "inputs": [
                        {"name": "spender", "type": "address"},
                        {"name": "amount", "type": "uint256"},
                    ],
                    "outputs": [{"name": "", "type": "bool"}],
                },
                {
                    "name": "balanceOf",
                    "type": "function",
                    "stateMutability": "view",
                    "inputs": [{"name": "account", "type": "address"}],
                    "outputs": [{"name": "", "type": "uint256"}],
                },
                {
                    "name": "mint",
                    "type": "function",
                    "stateMutability": "nonpayable",
                    "inputs": [
                        {"name": "to", "type": "address"},
                        {"name": "amount", "type": "uint256"},
                    ],
                    "outputs": [],
                },
            ]
        return []

    def is_connected(self) -> bool:
        """Returns True if the Web3 provider can successfully communicate with RPC node."""
        try:
            return bool(self.w3.is_connected())
        except Exception:
            return False

    def has_deployed_contract(self) -> bool:
        """Verifies real smart-contract bytecode exists at escrow_address (prevents EOA sends)."""
        if not self.escrow_contract:
            return False
        try:
            code = self.w3.eth.get_code(self.escrow_address)
            return len(code) > 2
        except Exception:
            return False

    def can_broadcast_live(self) -> bool:
        """Returns True only when contract is configured, RPC is live, contract bytecode exists, and signer key is valid."""
        if not self.escrow_contract or not self.relayer_address or not self.relayer_private_key:
            return False
        if self.chain_id != 31337 and self.relayer_private_key == ANVIL_RELAYER_KEY and not self.allow_anvil_defaults:
            return False
        return self.is_connected() and self.has_deployed_contract()

    def get_next_nonce(self) -> int:
        """Serverless-safe nonce coordinator combining chain pending nonce and Supabase atomic RPC."""
        onchain_pending = 0
        if self.relayer_address:
            try:
                if self.is_connected():
                    onchain_pending = self.w3.eth.get_transaction_count(self.relayer_address, "pending")
            except Exception:
                onchain_pending = 0

        supabase_rpc_nonce = 0
        if self.relayer_address:
            try:
                from api.core.zerotrust_guard import get_supabase_client

                client = get_supabase_client()
                if client:
                    res = client.rpc("get_and_increment_nonce", {"addr": self.relayer_address}).execute()
                    if res and res.data is not None:
                        supabase_rpc_nonce = int(res.data)
            except Exception:
                supabase_rpc_nonce = 0

        target_nonce = max(onchain_pending, supabase_rpc_nonce)
        if self._local_nonce_counter is not None and self._local_nonce_counter >= target_nonce:
            target_nonce = self._local_nonce_counter + 1

        self._local_nonce_counter = target_nonce
        return target_nonce

    def _send_contract_tx(self, fn_call: Any, min_gas: int = 250_000, max_gas: int = 1_200_000) -> Tuple[str, Any]:
        """Estimates gas, signs, sends, waits for receipt, and checks status == 1."""
        nonce = self.get_next_nonce()
        try:
            est = fn_call.estimate_gas({"from": self.relayer_address})
            gas_limit = max(min_gas, min(max_gas, int(est * 1.25)))
        except Exception as est_err:
            raise RuntimeError(f"Gas estimation / preflight revert: {est_err}") from est_err

        gas_price = int(self.w3.eth.gas_price * 1.15)
        tx = fn_call.build_transaction({
            "from": self.relayer_address,
            "nonce": nonce,
            "gas": gas_limit,
            "gasPrice": gas_price,
            "chainId": self.chain_id,
        })
        signed_tx = self.w3.eth.account.sign_transaction(tx, self.relayer_private_key)
        tx_hash = self.w3.eth.send_raw_transaction(signed_tx.raw_transaction)
        tx_receipt = self.w3.eth.wait_for_transaction_receipt(tx_hash, timeout=60)
        raw_hex = tx_hash.hex()
        tx_hex = raw_hex if raw_hex.startswith("0x") else f"0x{raw_hex}"
        if tx_receipt.status != 1:
            raise RuntimeError(f"On-chain transaction reverted (tx={tx_hex}, gasUsed={tx_receipt.gasUsed})")
        return tx_hex, tx_receipt

    def _build_offline_result(self, action: str, base_payload: Dict[str, Any], error_msg: Optional[str] = None) -> Dict[str, Any]:
        """
        Returns a genuine REPLAY_OF_VERIFIED_TESTNET_TX only if a verified real receipt exists
        in VERIFIED_TESTNET_RECEIPTS; otherwise returns an honest OFFLINE_SIMULATION with tx_hash=None.
        """
        if error_msg:
            return {
                **base_payload,
                "tx_hash": None,
                "simulation_id": None,
                "tx_mode": "ONCHAIN_ERROR",
                "status": "FAILED",
                "error": error_msg,
                "explorer_url": None,
                "badge": "[ON-CHAIN EXECUTION FAILED]",
            }
        verified = VERIFIED_TESTNET_RECEIPTS.get(action)
        if verified and verified.get("tx_hash") and int(verified.get("block_number", 0)) > 0:
            tx_hash = verified["tx_hash"]
            return {
                **base_payload,
                "tx_hash": tx_hash,
                "tx_mode": "REPLAY_OF_VERIFIED_TESTNET_TX",
                "status": "SUCCESS",
                "block_number": verified["block_number"],
                "gas_used": verified["gas_used"],
                "explorer_url": f"{self.explorer_base_url}{tx_hash}",
                "badge": "[REPLAY OF VERIFIED TESTNET TX]",
                "note": "Offline fallback: replaying a verified Base Sepolia contract transaction.",
            }
        inv_hex = base_payload.get("invoice_id", "0x")
        sim_digest = Web3.keccak(text=f"OFFLINE_SIMULATION_{action}_{inv_hex}").hex()[:16].upper()
        simulation_id = f"SIM-{action.upper()}-{sim_digest}"
        return {
            **base_payload,
            "tx_hash": None,
            "simulation_id": simulation_id,
            "tx_mode": "OFFLINE_SIMULATION" if self.allow_offline_replay else "ONCHAIN_ERROR",
            "status": "SUCCESS" if self.allow_offline_replay else "FAILED",
            "block_number": 0,
            "gas_used": 0,
            "explorer_url": None,
            "badge": "[OFFLINE SIMULATION]" if self.allow_offline_replay else "[ON-CHAIN EXECUTION FAILED]",
            "note": "Offline simulation mode — no live Base Sepolia transaction was broadcast.",
        }

    def execute_onchain_escrow(
        self,
        invoice_id: Union[str, bytes],
        borrower: str,
        supplier: str,
        principal_bdt: float = 45000.00,
        gross_repayment_bdt: float = 45462.33,
        tenor_days: int = 30,
        guarantors: Optional[List[str]] = None,
        guarantor_stakes_bdt: Optional[List[float]] = None,
        quorum_signatures: Optional[List[bytes]] = None,
    ) -> Dict[str, Any]:
        inv_bytes = to_bytes32(invoice_id)
        inv_hex = "0x" + inv_bytes.hex()
        borrower_checksum = Web3.to_checksum_address(borrower)
        supplier_checksum = Web3.to_checksum_address(supplier)

        if guarantors is None:
            guarantors = [
                self.signer.agent_wallets["AGT-04"],
                self.signer.agent_wallets["AGT-02"],
                self.signer.agent_wallets["AGT-03"],
            ]
        guarantors_checksum = [Web3.to_checksum_address(g) for g in guarantors]

        if guarantor_stakes_bdt is None:
            s4 = round(gross_repayment_bdt * 0.40, 2)
            s2 = round(gross_repayment_bdt * 0.35, 2)
            s3 = round(gross_repayment_bdt - s4 - s2, 2)
            guarantor_stakes_bdt = [s4, s2, s3]

        principal_wei = to_bdtc_wei(principal_bdt)
        gross_wei = to_bdtc_wei(gross_repayment_bdt)
        stakes_wei = [to_bdtc_wei(s) for s in guarantor_stakes_bdt]

        diff = gross_wei - sum(stakes_wei)
        if diff != 0:
            stakes_wei[2] += diff

        if quorum_signatures is None:
            quorum_signatures = self.signer.generate_quorum_signatures(
                invoice_id=inv_bytes,
                borrower=borrower_checksum,
                supplier=supplier_checksum,
                principal_wei=principal_wei,
                gross_repayment_wei=gross_wei,
                guarantors=guarantors_checksum,
                guarantor_stakes_wei=stakes_wei,
            )

        formatted_sigs = [HexBytes(s) for s in quorum_signatures]
        base_payload = {
            "facility_id": invoice_id if isinstance(invoice_id, str) else inv_hex,
            "invoice_id": inv_hex,
            "contract_address": self.escrow_address,
            "borrower": borrower_checksum,
            "supplier": supplier_checksum,
            "principal_bdt": principal_bdt,
            "gross_repayment_bdt": gross_repayment_bdt,
            "net_supplier_payout_bdt": round(principal_bdt * 0.985, 2),
            "mdr_fee_bdt": round(principal_bdt * 0.015, 2),
            "quorum_count": 4,
            "signer_proofs": [
                {
                    "agent_id": "AGT-01",
                    "name": "Rahim Store",
                    "role": "BorrowerIntent",
                    "stake": f"Principal {principal_bdt:,.0f} BDT",
                    "address": borrower_checksum,
                    "signature": "0x" + bytes(quorum_signatures[0]).hex(),
                },
                {
                    "agent_id": "AGT-04",
                    "name": "Nasrin Pharmacy",
                    "role": "GuaranteeStake · 40.0%",
                    "stake": f"{guarantor_stakes_bdt[0]:,.2f} BDT",
                    "address": guarantors_checksum[0],
                    "signature": "0x" + bytes(quorum_signatures[1]).hex(),
                },
                {
                    "agent_id": "AGT-02",
                    "name": "Fatema Textiles",
                    "role": "GuaranteeStake · 35.0%",
                    "stake": f"{guarantor_stakes_bdt[1]:,.2f} BDT",
                    "address": guarantors_checksum[1],
                    "signature": "0x" + bytes(quorum_signatures[2]).hex(),
                },
                {
                    "agent_id": "AGT-03",
                    "name": "Kamal Agro",
                    "role": "GuaranteeStake · 25.0%",
                    "stake": f"{guarantor_stakes_bdt[2]:,.2f} BDT",
                    "address": guarantors_checksum[2],
                    "signature": "0x" + bytes(quorum_signatures[3]).hex(),
                },
            ],
        }

        if self.can_broadcast_live():
            try:
                fn_call = self.escrow_contract.functions.executeSyndicateEscrow(
                    inv_bytes,
                    borrower_checksum,
                    supplier_checksum,
                    principal_wei,
                    gross_wei,
                    tenor_days,
                    guarantors_checksum,
                    stakes_wei,
                    formatted_sigs,
                )
                tx_hex, tx_receipt = self._send_contract_tx(fn_call, min_gas=400_000)
                return {
                    **base_payload,
                    "tx_hash": tx_hex,
                    "tx_mode": "LIVE_RPC_BROADCAST",
                    "status": "SUCCESS",
                    "block_number": tx_receipt.blockNumber,
                    "gas_used": tx_receipt.gasUsed,
                    "explorer_url": f"{self.explorer_base_url}{tx_hex}",
                    "badge": "[LIVE RPC BROADCAST]",
                    "collateral_locked": True,
                }
            except Exception as exc:
                logger.error("Live executeSyndicateEscrow failed: %s", exc)
                return self._build_offline_result("escrow", base_payload, error_msg=str(exc))

        return self._build_offline_result("escrow", base_payload)

    def execute_onchain_repayment_sweep(
        self,
        invoice_id: Union[str, bytes],
        amount_bdt: float = 45462.33,
    ) -> Dict[str, Any]:
        inv_bytes = to_bytes32(invoice_id)
        inv_hex = "0x" + inv_bytes.hex()
        amount_wei = to_bdtc_wei(amount_bdt)
        base_payload = {
            "facility_id": invoice_id if isinstance(invoice_id, str) else inv_hex,
            "invoice_id": inv_hex,
            "contract_address": self.escrow_address,
            "amount_repaid_bdt": amount_bdt,
            "peer_yield_apr_bps": 100,
        }

        if self.can_broadcast_live():
            try:
                fac = self.escrow_contract.functions.getFacility(inv_bytes).call()
                fac_status = int(fac[7])
                if fac_status != 1:
                    status_names = {0: "NONE", 1: "ACTIVE", 2: "REPAID", 3: "BAILED_OUT", 4: "INTERCEPTED"}
                    raise RuntimeError(
                        f"Cannot repay facility {base_payload['facility_id']}: on-chain status is {status_names.get(fac_status, fac_status)}"
                    )
                fn_call = self.escrow_contract.functions.repayFacility(inv_bytes, amount_wei)
                tx_hex, tx_receipt = self._send_contract_tx(fn_call, min_gas=220_000)
                return {
                    **base_payload,
                    "tx_hash": tx_hex,
                    "tx_mode": "LIVE_RPC_BROADCAST",
                    "status": "SUCCESS",
                    "block_number": tx_receipt.blockNumber,
                    "gas_used": tx_receipt.gasUsed,
                    "explorer_url": f"{self.explorer_base_url}{tx_hex}",
                    "badge": "[LIVE RPC BROADCAST]",
                }
            except Exception as exc:
                logger.error("Live repayFacility failed: %s", exc)
                return self._build_offline_result("repay", base_payload, error_msg=str(exc))

        return self._build_offline_result("repay", base_payload)

    def execute_onchain_monsoon_bailout(
        self,
        invoice_id: Union[str, bytes],
    ) -> Dict[str, Any]:
        inv_bytes = to_bytes32(invoice_id)
        inv_hex = "0x" + inv_bytes.hex()
        base_payload = {
            "facility_id": invoice_id if isinstance(invoice_id, str) else inv_hex,
            "invoice_id": inv_hex,
            "contract_address": self.escrow_address,
            "bailout_reason": "COVARIANT_MONSOON_FLOODING_EXOGENOUS_SHOCK",
        }

        if self.can_broadcast_live():
            try:
                fac = self.escrow_contract.functions.getFacility(inv_bytes).call()
                fac_status = int(fac[7])
                anchor_tx_hash = None
                if fac_status == 0:
                    # Anchor an active facility on-chain first so triggerBesleyCoateBailout operates on real state
                    anchor = self.execute_onchain_escrow(
                        invoice_id=inv_bytes,
                        borrower=self.signer.agent_wallets["AGT-01"],
                        supplier=KNOWN_KYB_SUPPLIERS["SQUARE-04"],
                        principal_bdt=45000.00,
                        gross_repayment_bdt=45462.33,
                        tenor_days=30,
                    )
                    if anchor.get("status") != "SUCCESS":
                        raise RuntimeError(anchor.get("error", "Failed to anchor active facility before bailout"))
                    anchor_tx_hash = anchor.get("tx_hash")

                fn_call = self.escrow_contract.functions.triggerBesleyCoateBailout(inv_bytes)
                tx_hex, tx_receipt = self._send_contract_tx(fn_call, min_gas=180_000)
                return {
                    **base_payload,
                    "tx_hash": tx_hex,
                    "anchor_tx_hash": anchor_tx_hash,
                    "tx_mode": "LIVE_RPC_BROADCAST",
                    "status": "SUCCESS",
                    "block_number": tx_receipt.blockNumber,
                    "gas_used": tx_receipt.gasUsed,
                    "explorer_url": f"{self.explorer_base_url}{tx_hex}",
                    "badge": "[LIVE RPC BROADCAST]",
                }
            except Exception as exc:
                logger.error("Live triggerBesleyCoateBailout failed: %s", exc)
                return self._build_offline_result("bailout", base_payload, error_msg=str(exc))

        return self._build_offline_result("bailout", base_payload)

    def execute_onchain_adversarial_log(
        self,
        invoice_id: Union[str, bytes],
        invalid_supplier: str,
        reason: str,
    ) -> Dict[str, Any]:
        inv_bytes = to_bytes32(invoice_id)
        inv_hex = "0x" + inv_bytes.hex()
        supplier_checksum = Web3.to_checksum_address(invalid_supplier)
        base_payload = {
            "facility_id": invoice_id if isinstance(invoice_id, str) else inv_hex,
            "invoice_id": inv_hex,
            "contract_address": self.escrow_address,
            "invalid_supplier": supplier_checksum,
            "reason": reason,
        }

        if self.can_broadcast_live():
            try:
                fn_call = self.escrow_contract.functions.recordAdversarialIntercept(
                    inv_bytes,
                    supplier_checksum,
                    reason,
                )
                tx_hex, tx_receipt = self._send_contract_tx(fn_call, min_gas=120_000)
                return {
                    **base_payload,
                    "tx_hash": tx_hex,
                    "tx_mode": "LIVE_RPC_BROADCAST",
                    "status": "SUCCESS",
                    "block_number": tx_receipt.blockNumber,
                    "gas_used": tx_receipt.gasUsed,
                    "explorer_url": f"{self.explorer_base_url}{tx_hex}",
                    "badge": "[LIVE RPC BROADCAST]",
                }
            except Exception as exc:
                logger.error("Live recordAdversarialIntercept failed: %s", exc)
                return self._build_offline_result("intercept", base_payload, error_msg=str(exc))

        return self._build_offline_result("intercept", base_payload)
