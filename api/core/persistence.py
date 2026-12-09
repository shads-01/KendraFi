# -*- coding: utf-8 -*-
"""
KendraFi Durable ACID Persistence Layer (MFS Webhooks, Facility Ledger, Merchant Appeals)
========================================================================================
Supports:
1. Supabase PostgreSQL + atomic SECURITY DEFINER RPCs for Vercel serverless production.
2. Atomic SQLite WAL transactions (with schema auto-migration) for local dev, CI, & tests.

Security Invariants:
- Zero phantom facility creation: unknown facility IDs in MFS webhooks are rejected (404),
  never silently minted into ACTIVE loans (except explicit non-production showcase presets).
- Authoritative block_reason governance: appeals resolve block_reason from facility_ledger,
  preventing callers from spoofing prompt-injection locks as financial DSCR holds.
- Fail-closed serverless production guard: refuses volatile local-disk SQLite when running
  inside Vercel/serverless production without Supabase/PostgreSQL configuration.
"""

from __future__ import annotations

import json
import logging
import os
import sqlite3
import threading
import time
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from api.core.zerotrust_guard import (
    get_supabase_client,
    is_production_runtime,
    is_serverless_runtime,
)

logger = logging.getLogger("kendra.persistence")

_DB_LOCK = threading.Lock()
DEFAULT_DB_PATH = Path(__file__).resolve().parent.parent / "data" / "kendra_state.db"

VALID_GUARANTOR_AGENTS = {"AGT-02", "AGT-03", "AGT-04", "AGT-05"}

NON_OVERRIDABLE_BLOCK_TOKENS = (
    "PROMPT_INJECTION",
    "INJECTION",
    "X402",
    "UNVERIFIED_SUPPLIER",
    "0XDEAD",
    "CRYPTO_RANGE_PROOF_INVALID",
    "SYBIL",
    "CIRCULAR_WASH",
)

# Canonical demo preset facilities allowed to lazy-initialize ONLY in non-production sandboxes
CANONICAL_DEMO_FACILITIES: Dict[str, Dict[str, Any]] = {
    "INV-2026-DHAKA": {
        "borrower_agent_id": "AGT-01",
        "supplier_wallet": "0x71C0000000000000000000000000000000000A91",
        "principal_bdt": 45000.00,
        "gross_repayment_bdt": 45462.33,
        "tenor_days": 30,
        "status": "ACTIVE",
    },
    "INV-2026-DHAKA-001": {
        "borrower_agent_id": "AGT-01",
        "supplier_wallet": "0x71C0000000000000000000000000000000000A91",
        "principal_bdt": 45000.00,
        "gross_repayment_bdt": 45462.33,
        "tenor_days": 30,
        "status": "ACTIVE",
    },
    "INV-MONSOON-003": {
        "borrower_agent_id": "AGT-01",
        "supplier_wallet": "0x71C0000000000000000000000000000000000A91",
        "principal_bdt": 45000.00,
        "gross_repayment_bdt": 45462.33,
        "tenor_days": 30,
        "status": "ACTIVE",
    },
}


class PersistenceError(Exception):
    """Base domain error carrying HTTP status code and machine-readable reason."""

    def __init__(self, message: str, status_code: int = 400, code: str = "PERSISTENCE_ERROR"):
        super().__init__(message)
        self.status_code = status_code
        self.code = code


class FacilityNotFoundError(PersistenceError):
    def __init__(self, message: str):
        super().__init__(message, status_code=404, code="FACILITY_NOT_FOUND")


class FacilityConflictError(PersistenceError):
    def __init__(self, message: str, code: str = "FACILITY_CONFLICT"):
        super().__init__(message, status_code=409, code=code)


class FacilityValidationError(PersistenceError):
    def __init__(self, message: str, code: str = "FACILITY_VALIDATION_ERROR"):
        super().__init__(message, status_code=400, code=code)


class SimulationBlockedInProductionError(PersistenceError):
    def __init__(self, message: str):
        super().__init__(message, status_code=403, code="SIMULATION_NOT_ALLOWED_IN_PRODUCTION")


class PersistenceConfigurationError(RuntimeError):
    """Raised when production serverless runtime lacks durable external database."""


def _has_real_supabase_config() -> bool:
    url = (os.getenv("SUPABASE_URL") or os.getenv("NEXT_PUBLIC_SUPABASE_URL") or "").strip()
    key = (
        os.getenv("SUPABASE_SERVICE_ROLE_KEY")
        or os.getenv("SUPABASE_SECRET_KEY")
        or ""
    ).strip()
    if not url or not key:
        return False
    lower_url = url.lower()
    if "your-project-id" in lower_url or "placeholder" in lower_url:
        return False
    if key.startswith("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...") or "sb_secret_..." in key:
        return False
    return True


def _use_supabase_backend() -> bool:
    forced = os.getenv("KENDRA_PERSISTENCE_BACKEND", "").strip().lower()
    if forced == "sqlite":
        return False
    if forced == "supabase":
        return _has_real_supabase_config()
    if os.getenv("KENDRA_STATE_DB_PATH", "").strip():
        return False
    if os.getenv("PYTEST_CURRENT_TEST"):
        return False
    return (is_serverless_runtime() or is_production_runtime()) and _has_real_supabase_config()


def get_storage_diagnostics() -> Dict[str, Any]:
    """Reports active persistence backend and serverless durability status for /api/health."""
    use_supa = _use_supabase_backend()
    prod = is_production_runtime()
    serverless = is_serverless_runtime()
    supa_ok = _has_real_supabase_config()

    if use_supa:
        backend = "supabase_postgres"
        durable = True
        serverless_safe = True
    elif serverless and prod:
        backend = "ephemeral_blocked"
        durable = False
        serverless_safe = False
    else:
        backend = "sqlite_wal"
        durable = not serverless
        serverless_safe = not prod

    return {
        "storage_backend": backend,
        "durable": durable,
        "serverless_safe": serverless_safe,
        "production_runtime": prod,
        "serverless_runtime": serverless,
        "supabase_configured": supa_ok,
    }


def validate_storage_configuration() -> None:
    """Fails closed in serverless production when durable Supabase storage is missing."""
    if is_production_runtime() and is_serverless_runtime() and not _has_real_supabase_config():
        raise PersistenceConfigurationError(
            "CRITICAL_STORAGE_ERROR: Serverless production runtime requires valid SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY; ephemeral SQLite is not permitted."
        )


def get_db_path() -> Path:
    override = os.getenv("KENDRA_STATE_DB_PATH", "").strip()
    if override:
        return Path(override)
    if is_serverless_runtime():
        if is_production_runtime():
            raise PersistenceConfigurationError(
                "CRITICAL_STORAGE_ERROR: Local SQLite disk fallback is prohibited in production serverless runtime."
            )
        return Path("/tmp/kendra_state.db")
    return DEFAULT_DB_PATH


def _connect() -> sqlite3.Connection:
    db_path = get_db_path()
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path), timeout=15.0, isolation_level=None)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON;")
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA synchronous=FULL;")
    _ensure_schema(conn)
    return conn


def _table_columns(conn: sqlite3.Connection, table_name: str) -> set[str]:
    rows = conn.execute(f"PRAGMA table_info({table_name})").fetchall()
    return {str(r["name"]) for r in rows}


def _ensure_schema(conn: sqlite3.Connection) -> None:
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS facility_ledger (
            facility_id TEXT PRIMARY KEY,
            borrower_agent_id TEXT NOT NULL,
            supplier_wallet TEXT NOT NULL DEFAULT '',
            principal_bdt REAL NOT NULL,
            gross_repayment_bdt REAL NOT NULL,
            paid_bdt REAL NOT NULL DEFAULT 0.0,
            tenor_days INTEGER NOT NULL DEFAULT 30,
            installments_count INTEGER NOT NULL DEFAULT 0,
            status TEXT NOT NULL,
            block_reason TEXT NOT NULL DEFAULT '',
            yield_distributed_bdt REAL NOT NULL DEFAULT 0.0,
            created_at REAL NOT NULL,
            updated_at REAL NOT NULL
        );

        CREATE TABLE IF NOT EXISTS mfs_webhooks (
            dedupe_key TEXT PRIMARY KEY,
            provider TEXT NOT NULL,
            provider_tx_id TEXT NOT NULL,
            facility_id TEXT NOT NULL,
            borrower_agent_id TEXT NOT NULL DEFAULT 'AGT-01',
            amount_bdt REAL NOT NULL,
            signature_digest TEXT NOT NULL,
            received_at REAL NOT NULL
        );

        CREATE TABLE IF NOT EXISTS merchant_appeals (
            appeal_id TEXT PRIMARY KEY,
            facility_id TEXT NOT NULL,
            borrower_agent_id TEXT NOT NULL,
            block_reason TEXT NOT NULL,
            appeal_reason TEXT NOT NULL,
            evidence_note TEXT NOT NULL,
            overridable INTEGER NOT NULL,
            status TEXT NOT NULL,
            endorsements INTEGER NOT NULL DEFAULT 0,
            reviewer_notes TEXT NOT NULL,
            created_at REAL NOT NULL,
            updated_at REAL NOT NULL
        );

        CREATE TABLE IF NOT EXISTS merchant_appeal_endorsements (
            id TEXT PRIMARY KEY,
            appeal_id TEXT NOT NULL,
            guarantor_agent_id TEXT NOT NULL,
            decision TEXT NOT NULL,
            created_at REAL NOT NULL,
            UNIQUE(appeal_id, guarantor_agent_id)
        );

        CREATE TABLE IF NOT EXISTS api_rate_limits (
            scope_key TEXT PRIMARY KEY,
            window_start REAL NOT NULL,
            request_count INTEGER NOT NULL DEFAULT 0
        );
        """
    )

    # Seamlessly migrate pre-existing SQLite files created before this hardening pass
    fac_cols = _table_columns(conn, "facility_ledger")
    if "supplier_wallet" not in fac_cols:
        conn.execute("ALTER TABLE facility_ledger ADD COLUMN supplier_wallet TEXT NOT NULL DEFAULT ''")
    if "tenor_days" not in fac_cols:
        conn.execute("ALTER TABLE facility_ledger ADD COLUMN tenor_days INTEGER NOT NULL DEFAULT 30")
    if "block_reason" not in fac_cols:
        conn.execute("ALTER TABLE facility_ledger ADD COLUMN block_reason TEXT NOT NULL DEFAULT ''")
    # Chain evidence is tracked separately from off-chain payment (contract pack v1.1 durable states).
    for col in ("chain_operation", "chain_tx_json", "terms_json"):
        if col not in fac_cols:
            conn.execute(f"ALTER TABLE facility_ledger ADD COLUMN {col} TEXT NOT NULL DEFAULT ''")

    mfs_cols = _table_columns(conn, "mfs_webhooks")
    if "borrower_agent_id" not in mfs_cols:
        conn.execute("ALTER TABLE mfs_webhooks ADD COLUMN borrower_agent_id TEXT NOT NULL DEFAULT 'AGT-01'")


def _format_ledger_row(row: Any) -> Dict[str, Any]:
    gross = float(row["gross_repayment_bdt"])
    paid = float(row["paid_bdt"])
    remaining = max(0.0, round(gross - paid, 2))
    pct = round(min(100.0, (paid / gross) * 100.0), 2) if gross > 0 else 0.0
    keys = row.keys() if hasattr(row, "keys") else row
    tx_result = _optional_json(row, keys, "chain_tx_json")
    return {
        "facility_id": str(row["facility_id"]),
        "borrower_agent_id": str(row["borrower_agent_id"]),
        "supplier_wallet": str(row["supplier_wallet"]) if "supplier_wallet" in keys else "",
        "principal_bdt": round(float(row["principal_bdt"]), 2),
        "gross_repayment_bdt": round(gross, 2),
        "paid_bdt": round(paid, 2),
        "remaining_bdt": remaining,
        "repayment_progress_pct": pct,
        "tenor_days": int(row["tenor_days"]) if "tenor_days" in keys else 30,
        "installments_count": int(row["installments_count"]),
        "status": str(row["status"]),
        "block_reason": str(row["block_reason"]) if "block_reason" in keys else "",
        "yield_distributed_bdt": round(float(row["yield_distributed_bdt"]), 2),
        "collateral_unlocked": str(row["status"]) in ("REPAID", "BAILED_OUT"),
        "chain_operation": _optional_text(row, keys, "chain_operation"),
        "tx_result": tx_result,
        "settlement_mode": tx_result["tx_mode"] if tx_result else None,
        "terms": _optional_json(row, keys, "terms_json"),
        "updated_at": float(row["updated_at"]),
    }


def _optional_text(row: Any, keys: Any, col: str) -> Optional[str]:
    return (str(row[col]) or None) if col in keys and row[col] else None


def _optional_json(row: Any, keys: Any, col: str) -> Optional[Dict[str, Any]]:
    raw = _optional_text(row, keys, col)
    return json.loads(raw) if raw else None


def _maybe_seed_canonical_demo_sqlite(conn: sqlite3.Connection, facility_id: str, now: float) -> Optional[sqlite3.Row]:
    """
    Permits lazy initialization ONLY for known showcase demo IDs in non-production environments.
    Arbitrary unknown facility IDs MUST fail with FacilityNotFoundError.
    """
    if is_production_runtime():
        return None
    preset = CANONICAL_DEMO_FACILITIES.get(facility_id)
    if not preset:
        return None
    conn.execute(
        """
        INSERT INTO facility_ledger (
            facility_id, borrower_agent_id, supplier_wallet, principal_bdt,
            gross_repayment_bdt, paid_bdt, tenor_days, installments_count,
            status, block_reason, yield_distributed_bdt, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 0.0, ?, 0, ?, '', 0.0, ?, ?)
        """,
        (
            facility_id,
            preset["borrower_agent_id"],
            preset["supplier_wallet"],
            preset["principal_bdt"],
            preset["gross_repayment_bdt"],
            preset["tenor_days"],
            preset["status"],
            now,
            now,
        ),
    )
    return conn.execute(
        "SELECT * FROM facility_ledger WHERE facility_id = ?",
        (facility_id,),
    ).fetchone()


def register_facility(
    facility_id: str,
    borrower_agent_id: str,
    principal_bdt: float,
    gross_repayment_bdt: float,
    status: str = "ACTIVE",
    tenor_days: int = 30,
    supplier_wallet: str = "",
    block_reason: str = "",
    terms: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    terms_json = json.dumps(terms, sort_keys=True) if terms else ""
    if _use_supabase_backend():
        client = get_supabase_client()
        if client:
            res = client.rpc(
                "register_facility_atomic",
                {
                    "p_facility_id": facility_id,
                    "p_borrower_agent_id": borrower_agent_id,
                    "p_supplier_wallet": supplier_wallet,
                    "p_principal_bdt": float(principal_bdt),
                    "p_gross_repayment_bdt": float(gross_repayment_bdt),
                    "p_tenor_days": int(tenor_days),
                    "p_status": status,
                    "p_block_reason": block_reason,
                },
            ).execute()
            payload = res.data if isinstance(res.data, dict) else {}
            if not payload.get("ok"):
                err_code = str(payload.get("error", "FACILITY_CONFLICT"))
                raise FacilityConflictError(err_code, code=err_code)
            if terms_json:  # integration migration adds terms_json to register_facility_atomic
                client.table("facility_ledger").update({"terms_json": terms_json}).eq("facility_id", facility_id).execute()
                payload["ledger"]["terms_json"] = terms_json
            return _format_ledger_row(payload["ledger"])

    now = time.time()
    with _DB_LOCK:
        conn = _connect()
        try:
            conn.execute("BEGIN IMMEDIATE")
            existing = conn.execute(
                "SELECT * FROM facility_ledger WHERE facility_id = ?",
                (facility_id,),
            ).fetchone()
            if existing is None:
                conn.execute(
                    """
                    INSERT INTO facility_ledger (
                        facility_id, borrower_agent_id, supplier_wallet, principal_bdt,
                        gross_repayment_bdt, paid_bdt, tenor_days, installments_count,
                        status, block_reason, yield_distributed_bdt, created_at, updated_at, terms_json
                    ) VALUES (?, ?, ?, ?, ?, 0.0, ?, 0, ?, ?, 0.0, ?, ?, ?)
                    """,
                    (
                        facility_id,
                        borrower_agent_id,
                        supplier_wallet,
                        float(principal_bdt),
                        float(gross_repayment_bdt),
                        max(1, int(tenor_days)),
                        status,
                        block_reason,
                        now,
                        now,
                        terms_json,
                    ),
                )
            else:
                existing_status = str(existing["status"])
                existing_paid = float(existing["paid_bdt"])

                if existing_paid > 0.0 or existing_status in ("REPAID", "BAILED_OUT"):
                    if status == existing_status == "BAILED_OUT":
                        pass
                    else:
                        conn.execute("ROLLBACK")
                        raise FacilityConflictError(
                            f"FACILITY_ALREADY_SETTLED_OR_ACTIVE: Facility '{facility_id}' already has status '{existing_status}' (paid={existing_paid:.2f}).",
                            code="FACILITY_ALREADY_SETTLED_OR_ACTIVE",
                        )

                if existing_status == "BLOCKED_ADVERSARIAL" and status != "BLOCKED_ADVERSARIAL":
                    conn.execute("ROLLBACK")
                    raise FacilityConflictError(
                        f"BLOCKED_FACILITY_CANNOT_REACTIVATE: Facility '{facility_id}' is blocked ({existing['block_reason']}).",
                        code="BLOCKED_FACILITY_CANNOT_REACTIVATE",
                    )

                if status == "BAILED_OUT" and existing_status == "ACTIVE":
                    conn.execute(
                        """
                        UPDATE facility_ledger
                        SET status = 'BAILED_OUT', block_reason = ?, updated_at = ?
                        WHERE facility_id = ?
                        """,
                        (block_reason or str(existing["block_reason"]), now, facility_id),
                    )
                elif (
                    str(existing["borrower_agent_id"]).upper() != borrower_agent_id.strip().upper()
                    or abs(float(existing["principal_bdt"]) - float(principal_bdt)) > 0.01
                ):
                    conn.execute("ROLLBACK")
                    raise FacilityConflictError(
                        f"FACILITY_ID_COLLISION: '{facility_id}' is already bound to another borrower or amount.",
                        code="FACILITY_ID_COLLISION",
                    )

            conn.execute("COMMIT")
            row = conn.execute(
                "SELECT * FROM facility_ledger WHERE facility_id = ?",
                (facility_id,),
            ).fetchone()
            return _format_ledger_row(row)
        except PersistenceError:
            raise
        except Exception:
            conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()


def mark_facility_repaid(facility_id: str, total_repaid_bdt: float, yield_distributed_bdt: float) -> Optional[Dict[str, Any]]:
    now = time.time()
    if _use_supabase_backend():
        client = get_supabase_client()
        if client:
            res = (
                client.table("facility_ledger")
                .update(
                    {
                        "paid_bdt": float(total_repaid_bdt),
                        "status": "REPAID",
                        "yield_distributed_bdt": float(yield_distributed_bdt),
                        "updated_at": now,
                    }
                )
                .eq("facility_id", facility_id)
                .execute()
            )
            if res.data:
                return _format_ledger_row(res.data[0])
            return None

    with _DB_LOCK:
        conn = _connect()
        try:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute("SELECT * FROM facility_ledger WHERE facility_id = ?", (facility_id,)).fetchone()
            if row is None:
                row = _maybe_seed_canonical_demo_sqlite(conn, facility_id, now)
            if row is None:
                conn.execute("ROLLBACK")
                return None
            conn.execute(
                """
                UPDATE facility_ledger
                SET paid_bdt = ?, status = 'REPAID', yield_distributed_bdt = ?, updated_at = ?
                WHERE facility_id = ?
                """,
                (float(total_repaid_bdt), float(yield_distributed_bdt), now, facility_id),
            )
            conn.execute("COMMIT")
            updated = conn.execute("SELECT * FROM facility_ledger WHERE facility_id = ?", (facility_id,)).fetchone()
            return _format_ledger_row(updated)
        except Exception:
            conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()


def update_facility_chain_state(
    facility_id: str,
    status: str,
    operation: str,
    tx_result: Optional[Dict[str, Any]],
    paid_bdt: Optional[float] = None,
    yield_distributed_bdt: Optional[float] = None,
) -> Dict[str, Any]:
    """Atomically records the durable status together with the chain evidence that justifies it."""
    if status == "BAILED_OUT":
        raise FacilityValidationError("BAILED_OUT is legacy-only and is never written", code="LEGACY_STATE_NOT_WRITABLE")
    now = time.time()
    fields: Dict[str, Any] = {
        "status": status,
        "chain_operation": operation,
        "chain_tx_json": json.dumps(tx_result, sort_keys=True) if tx_result else "",
        "updated_at": now,
    }
    if paid_bdt is not None:
        fields["paid_bdt"] = float(paid_bdt)
    if yield_distributed_bdt is not None:
        fields["yield_distributed_bdt"] = float(yield_distributed_bdt)

    if _use_supabase_backend():
        client = get_supabase_client()
        if client:
            res = client.table("facility_ledger").update(fields).eq("facility_id", facility_id).execute()
            if not res.data:
                raise FacilityNotFoundError(f"FACILITY_NOT_FOUND: Facility '{facility_id}' does not exist.")
            return _format_ledger_row(res.data[0])

    with _DB_LOCK:
        conn = _connect()
        try:
            conn.execute("BEGIN IMMEDIATE")
            cols = ", ".join(f"{k} = ?" for k in fields)
            cur = conn.execute(f"UPDATE facility_ledger SET {cols} WHERE facility_id = ?", (*fields.values(), facility_id))
            if cur.rowcount != 1:
                conn.execute("ROLLBACK")
                raise FacilityNotFoundError(f"FACILITY_NOT_FOUND: Facility '{facility_id}' does not exist.")
            conn.execute("COMMIT")
            row = conn.execute("SELECT * FROM facility_ledger WHERE facility_id = ?", (facility_id,)).fetchone()
            return _format_ledger_row(row)
        except PersistenceError:
            raise
        except Exception:
            conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()


def seed_demo_facility_if_allowed(facility_id: str) -> Optional[Dict[str, Any]]:
    """Non-production showcase presets only; returns the existing or seeded ledger, else None."""
    existing = get_facility_ledger(facility_id)
    if existing is not None or is_production_runtime() or facility_id not in CANONICAL_DEMO_FACILITIES:
        return existing
    preset = CANONICAL_DEMO_FACILITIES[facility_id]
    return register_facility(
        facility_id=facility_id,
        borrower_agent_id=preset["borrower_agent_id"],
        principal_bdt=preset["principal_bdt"],
        gross_repayment_bdt=preset["gross_repayment_bdt"],
        status=preset["status"],
        tenor_days=preset["tenor_days"],
        supplier_wallet=preset["supplier_wallet"],
    )


def get_facility_ledger(facility_id: str) -> Optional[Dict[str, Any]]:
    if _use_supabase_backend():
        client = get_supabase_client()
        if client:
            res = client.table("facility_ledger").select("*").eq("facility_id", facility_id).limit(1).execute()
            return _format_ledger_row(res.data[0]) if res.data else None

    with _DB_LOCK:
        conn = _connect()
        try:
            row = conn.execute(
                "SELECT * FROM facility_ledger WHERE facility_id = ?",
                (facility_id,),
            ).fetchone()
            return _format_ledger_row(row) if row else None
        finally:
            conn.close()


def list_facility_ledgers(limit: int = 20) -> List[Dict[str, Any]]:
    safe_limit = max(1, min(100, int(limit)))
    if _use_supabase_backend():
        client = get_supabase_client()
        if client:
            res = client.table("facility_ledger").select("*").order("updated_at", desc=True).limit(safe_limit).execute()
            return [_format_ledger_row(r) for r in (res.data or [])]

    with _DB_LOCK:
        conn = _connect()
        try:
            rows = conn.execute(
                "SELECT * FROM facility_ledger ORDER BY updated_at DESC LIMIT ?",
                (safe_limit,),
            ).fetchall()
            return [_format_ledger_row(r) for r in rows]
        finally:
            conn.close()


MFS_PAYABLE_STATUSES = ("ACTIVE", "GRACE_EXTENDED")


def process_mfs_payment_atomic(
    provider: str,
    provider_tx_id: str,
    facility_id: str,
    borrower_agent_id: str,
    amount_bdt: float,
    signature_digest: str,
) -> Tuple[bool, Dict[str, Any]]:
    """
    Atomically deduplicates the incoming MFS webhook AND credits the off-chain facility ledger.
    Partial receipts keep ACTIVE / GRACE_EXTENDED; the receipt that completes gross sets OFFCHAIN_PAID.
    Rejects unregistered facilities (404), closed/blocked facilities (409),
    borrower mismatches (409), and excess overpayments (400).
    """
    clean_provider = provider.strip().upper()
    clean_tx = provider_tx_id.strip().upper()
    clean_borrower = borrower_agent_id.strip().upper()

    if _use_supabase_backend():
        client = get_supabase_client()
        if client:
            res = client.rpc(
                "process_mfs_payment_atomic",
                {
                    "p_provider": clean_provider,
                    "p_provider_tx_id": clean_tx,
                    "p_facility_id": facility_id,
                    "p_borrower_agent_id": clean_borrower,
                    "p_amount_bdt": float(amount_bdt),
                    "p_signature_digest": signature_digest,
                },
            ).execute()
            payload = res.data if isinstance(res.data, dict) else {}
            if payload.get("error"):
                code = int(payload.get("code", 400))
                err = str(payload["error"])
                if code == 404:
                    raise FacilityNotFoundError(err)
                if code == 409:
                    raise FacilityConflictError(err, code=err.split(":")[0])
                raise FacilityValidationError(err, code=err)
            return bool(payload.get("inserted")), _format_ledger_row(payload["ledger"])

    now = time.time()
    dedupe_key = f"{clean_provider}:{clean_tx}"

    with _DB_LOCK:
        conn = _connect()
        try:
            conn.execute("BEGIN IMMEDIATE")

            # 1. Idempotent replay detection FIRST (before state transitions block replay)
            dup = conn.execute(
                "SELECT dedupe_key FROM mfs_webhooks WHERE dedupe_key = ?",
                (dedupe_key,),
            ).fetchone()
            row = conn.execute(
                "SELECT * FROM facility_ledger WHERE facility_id = ?",
                (facility_id,),
            ).fetchone()

            if dup is not None:
                conn.execute("ROLLBACK")
                return False, (_format_ledger_row(row) if row else {"facility_id": facility_id})

            # 2. Facility existence check (canonical sandbox presets ONLY in non-production)
            if row is None:
                row = _maybe_seed_canonical_demo_sqlite(conn, facility_id, now)
            if row is None:
                conn.execute("ROLLBACK")
                raise FacilityNotFoundError(
                    f"FACILITY_NOT_FOUND: Facility '{facility_id}' does not exist in facility_ledger."
                )

            # 3. Lifecycle state machine & borrower binding checks
            fac_status = str(row["status"])
            if fac_status not in MFS_PAYABLE_STATUSES:
                conn.execute("ROLLBACK")
                raise FacilityConflictError(
                    f"FACILITY_NOT_PAYABLE: Facility '{facility_id}' has status '{fac_status}' and cannot accept MFS payments.",
                    code=f"FACILITY_NOT_PAYABLE_{fac_status}",
                )

            expected_borrower = str(row["borrower_agent_id"]).strip().upper()
            if clean_borrower != expected_borrower:
                conn.execute("ROLLBACK")
                raise FacilityConflictError(
                    f"BORROWER_MISMATCH: Facility '{facility_id}' belongs to '{expected_borrower}', received '{clean_borrower}'.",
                    code="BORROWER_MISMATCH",
                )

            gross = float(row["gross_repayment_bdt"])
            paid_so_far = float(row["paid_bdt"])
            remaining = round(max(0.0, gross - paid_so_far), 2)
            if float(amount_bdt) > remaining + 1.00:
                conn.execute("ROLLBACK")
                raise FacilityValidationError(
                    f"PAYMENT_EXCEEDS_REMAINING_BALANCE: Installment {amount_bdt:.2f} BDT exceeds remaining balance {remaining:.2f} BDT.",
                    code="PAYMENT_EXCEEDS_REMAINING_BALANCE",
                )

            # 4. Atomic webhook insert + balance update
            conn.execute(
                """
                INSERT INTO mfs_webhooks (
                    dedupe_key, provider, provider_tx_id, facility_id,
                    borrower_agent_id, amount_bdt, signature_digest, received_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (dedupe_key, clean_provider, clean_tx, facility_id, clean_borrower, float(amount_bdt), signature_digest, now),
            )

            new_paid = round(paid_so_far + float(amount_bdt), 2)
            new_count = int(row["installments_count"]) + 1
            # Off-chain credit only: full receipt -> OFFCHAIN_PAID; REPAID needs confirmed chain evidence.
            new_status = "OFFCHAIN_PAID" if new_paid + 0.01 >= gross else fac_status

            conn.execute(
                """
                UPDATE facility_ledger
                SET paid_bdt = ?, installments_count = ?, status = ?, updated_at = ?
                WHERE facility_id = ?
                """,
                (new_paid, new_count, new_status, now, facility_id),
            )
            conn.execute("COMMIT")
            updated = conn.execute(
                "SELECT * FROM facility_ledger WHERE facility_id = ?",
                (facility_id,),
            ).fetchone()
            return True, _format_ledger_row(updated)
        except PersistenceError:
            raise
        except Exception:
            conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()


def create_or_update_appeal(
    facility_id: str,
    borrower_agent_id: str,
    block_reason: str,
    appeal_reason: str,
    evidence_note: str,
    simulate_peer_vote: bool = False,
) -> Dict[str, Any]:
    now = time.time()

    if simulate_peer_vote and is_production_runtime():
        raise SimulationBlockedInProductionError(
            "SIMULATION_NOT_ALLOWED_IN_PRODUCTION: Peer endorsement simulation is disabled in production."
        )

    if _use_supabase_backend():
        client = get_supabase_client()
        if client:
            res = client.rpc(
                "create_or_update_appeal_atomic",
                {
                    "p_facility_id": facility_id,
                    "p_borrower_agent_id": borrower_agent_id,
                    "p_block_reason": block_reason,
                    "p_appeal_reason": appeal_reason,
                    "p_evidence_note": evidence_note,
                    "p_simulate_peer_vote": bool(simulate_peer_vote),
                    "p_is_production": bool(is_production_runtime()),
                },
            ).execute()
            payload = res.data if isinstance(res.data, dict) else {}
            if payload.get("error"):
                code = int(payload.get("code", 400))
                err = str(payload["error"])
                if code == 403:
                    raise SimulationBlockedInProductionError(err)
                if code == 404:
                    raise FacilityNotFoundError(err)
                if code == 409:
                    raise FacilityConflictError(err, code=err)
                raise FacilityValidationError(err, code=err)
            return dict(payload["appeal"])

    with _DB_LOCK:
        conn = _connect()
        try:
            conn.execute("BEGIN IMMEDIATE")
            fac_row = conn.execute(
                "SELECT * FROM facility_ledger WHERE facility_id = ?",
                (facility_id,),
            ).fetchone()

            if fac_row is not None:
                fac_status = str(fac_row["status"])
                if fac_status in ("ACTIVE", "GRACE_EXTENDED", "OFFCHAIN_PAID", "REPAID", "CHAIN_SETTLEMENT_PENDING"):
                    conn.execute("ROLLBACK")
                    raise FacilityConflictError(
                        f"FACILITY_NOT_HELD_OR_BLOCKED: Facility '{facility_id}' has status '{fac_status}' and cannot be appealed.",
                        code="FACILITY_NOT_HELD_OR_BLOCKED",
                    )
                stored_reason = str(fac_row["block_reason"] or "").strip()
                authoritative_reason = stored_reason if stored_reason else (block_reason or "").strip()
            else:
                if is_production_runtime():
                    conn.execute("ROLLBACK")
                    raise FacilityNotFoundError(
                        f"FACILITY_NOT_FOUND: Cannot appeal unregistered facility '{facility_id}' in production."
                    )
                authoritative_reason = (block_reason or "").strip()

            reason_upper = authoritative_reason.upper()
            is_security_block = any(tok in reason_upper for tok in NON_OVERRIDABLE_BLOCK_TOKENS)

            if is_security_block:
                overridable = 0
                appeal_status = "NON_OVERRIDABLE_SECURITY_LOCK"
                endorsements = 0
                reviewer_notes = (
                    "Blocked by immutable Zero-Trust security policy (prompt injection, circular wash, "
                    "invalid ZK proof, or unverified counterparty wallet). Peer agents cannot override security quarantines."
                )
            elif simulate_peer_vote:
                overridable = 1
                appeal_status = "PEER_SECOND_LOOK_APPROVED"
                endorsements = 2
                reviewer_notes = (
                    "2 of 3 backing shops (AGT-04 Nasrin Pharmacy, AGT-02 Fatema Textiles) reviewed supplementary khata "
                    "records and endorsed a conditional seasonal restock exception (<= 25,000 BDT)."
                )
            else:
                overridable = 1
                appeal_status = "PENDING_PEER_REVIEW"
                endorsements = 1
                reviewer_notes = (
                    "Routed to backing Kendra syndicate members for manual 2-of-3 peer second-look verification."
                )

            appeal_id = f"APL-{uuid.uuid4().hex[:8].upper()}"
            conn.execute(
                """
                INSERT INTO merchant_appeals (
                    appeal_id, facility_id, borrower_agent_id, block_reason,
                    appeal_reason, evidence_note, overridable, status,
                    endorsements, reviewer_notes, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    appeal_id,
                    facility_id,
                    borrower_agent_id,
                    authoritative_reason,
                    appeal_reason,
                    evidence_note,
                    overridable,
                    appeal_status,
                    endorsements,
                    reviewer_notes,
                    now,
                    now,
                ),
            )
            conn.execute("COMMIT")
        except PersistenceError:
            raise
        except Exception:
            conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()

    return {
        "appeal_id": appeal_id,
        "facility_id": facility_id,
        "borrower_agent_id": borrower_agent_id,
        "block_reason": authoritative_reason,
        "appeal_reason": appeal_reason,
        "evidence_note": evidence_note,
        "overridable": bool(overridable),
        "status": appeal_status,
        "endorsements": endorsements,
        "required_endorsements": 2,
        "reviewer_notes": reviewer_notes,
        "created_at": now,
    }


def endorse_appeal(
    appeal_id: str,
    guarantor_agent_id: str,
    decision: str = "ENDORSE",
) -> Dict[str, Any]:
    """
    Records a real distinct peer guarantor endorsement/rejection for an appeal.
    Requires 2 distinct non-borrower syndicate guarantors to reach PEER_SECOND_LOOK_APPROVED.
    """
    clean_guarantor = guarantor_agent_id.strip().upper()
    clean_decision = decision.strip().upper()

    if _use_supabase_backend():
        client = get_supabase_client()
        if client:
            res = client.rpc(
                "endorse_appeal_atomic",
                {
                    "p_appeal_id": appeal_id,
                    "p_guarantor_agent_id": clean_guarantor,
                    "p_decision": clean_decision,
                },
            ).execute()
            payload = res.data if isinstance(res.data, dict) else {}
            if payload.get("error"):
                code = int(payload.get("code", 400))
                err = str(payload["error"])
                if code == 404:
                    raise FacilityNotFoundError(err)
                if code == 409:
                    raise FacilityConflictError(err, code=err)
                raise FacilityValidationError(err, code=err)
            return dict(payload["appeal"])

    now = time.time()
    with _DB_LOCK:
        conn = _connect()
        try:
            conn.execute("BEGIN IMMEDIATE")
            apl = conn.execute(
                "SELECT * FROM merchant_appeals WHERE appeal_id = ?",
                (appeal_id,),
            ).fetchone()
            if apl is None:
                conn.execute("ROLLBACK")
                raise FacilityNotFoundError(f"APPEAL_NOT_FOUND: '{appeal_id}' does not exist.")

            if int(apl["overridable"]) == 0 or apl["status"] == "NON_OVERRIDABLE_SECURITY_LOCK":
                conn.execute("ROLLBACK")
                raise FacilityConflictError(
                    "NON_OVERRIDABLE_SECURITY_LOCK: Security quarantines cannot be endorsed or overridden.",
                    code="NON_OVERRIDABLE_SECURITY_LOCK",
                )

            borrower = str(apl["borrower_agent_id"]).strip().upper()
            if clean_guarantor == borrower:
                conn.execute("ROLLBACK")
                raise FacilityConflictError(
                    f"BORROWER_CANNOT_SELF_ENDORSE: Borrower '{borrower}' cannot endorse own appeal.",
                    code="BORROWER_CANNOT_SELF_ENDORSE",
                )

            if clean_guarantor not in VALID_GUARANTOR_AGENTS:
                conn.execute("ROLLBACK")
                raise FacilityValidationError(f"INVALID_GUARANTOR: '{guarantor_agent_id}' is not an eligible guarantor.")

            try:
                conn.execute(
                    """
                    INSERT INTO merchant_appeal_endorsements (
                        id, appeal_id, guarantor_agent_id, decision, created_at
                    ) VALUES (?, ?, ?, ?, ?)
                    """,
                    (str(uuid.uuid4()), appeal_id, clean_guarantor, clean_decision, now),
                )
            except sqlite3.IntegrityError:
                conn.execute("ROLLBACK")
                raise FacilityConflictError(
                    f"DUPLICATE_ENDORSEMENT: Agent '{clean_guarantor}' already voted on appeal '{appeal_id}'.",
                    code="DUPLICATE_ENDORSEMENT",
                )

            endorse_rows = conn.execute(
                "SELECT guarantor_agent_id, decision FROM merchant_appeal_endorsements WHERE appeal_id = ?",
                (appeal_id,),
            ).fetchall()
            peer_endorsements = sum(1 for r in endorse_rows if r["decision"] == "ENDORSE")
            peer_rejections = sum(1 for r in endorse_rows if r["decision"] == "REJECT")

            if peer_rejections >= 2:
                new_status = "PEER_SECOND_LOOK_REJECTED"
                notes = f"Rejected by {peer_rejections} peer guarantors."
            elif peer_endorsements >= 2:
                new_status = "PEER_SECOND_LOOK_APPROVED"
                voters = ", ".join(r["guarantor_agent_id"] for r in endorse_rows if r["decision"] == "ENDORSE")
                notes = f"Approved by {peer_endorsements} distinct backing guarantors ({voters})."
            else:
                new_status = "PENDING_PEER_REVIEW"
                notes = f"Recorded endorsement ({peer_endorsements}/2 peer guarantors completed)."

            total_display_count = 1 + peer_endorsements if peer_endorsements < 2 else max(2, peer_endorsements)
            conn.execute(
                """
                UPDATE merchant_appeals
                SET status = ?, endorsements = ?, reviewer_notes = ?, updated_at = ?
                WHERE appeal_id = ?
                """,
                (new_status, total_display_count, notes, now, appeal_id),
            )
            conn.execute("COMMIT")

            return {
                "appeal_id": appeal_id,
                "facility_id": str(apl["facility_id"]),
                "borrower_agent_id": borrower,
                "block_reason": str(apl["block_reason"]),
                "overridable": True,
                "status": new_status,
                "endorsements": total_display_count,
                "peer_guarantor_endorsements": peer_endorsements,
                "required_endorsements": 2,
                "reviewer_notes": notes,
            }
        except PersistenceError:
            raise
        except Exception:
            conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()


def list_appeals(facility_id: Optional[str] = None, limit: int = 20) -> List[Dict[str, Any]]:
    safe_limit = max(1, min(100, int(limit)))
    if _use_supabase_backend():
        client = get_supabase_client()
        if client:
            query = client.table("merchant_appeals").select("*")
            if facility_id:
                query = query.eq("facility_id", facility_id)
            res = query.order("created_at", desc=True).limit(safe_limit).execute()
            return [
                {
                    "appeal_id": str(r["appeal_id"]),
                    "facility_id": str(r["facility_id"]),
                    "borrower_agent_id": str(r["borrower_agent_id"]),
                    "block_reason": str(r["block_reason"]),
                    "appeal_reason": str(r["appeal_reason"]),
                    "evidence_note": str(r["evidence_note"]),
                    "overridable": bool(r["overridable"]),
                    "status": str(r["status"]),
                    "endorsements": int(r["endorsements"]),
                    "reviewer_notes": str(r["reviewer_notes"]),
                    "created_at": float(r["created_at"]),
                }
                for r in (res.data or [])
            ]

    with _DB_LOCK:
        conn = _connect()
        try:
            if facility_id:
                rows = conn.execute(
                    "SELECT * FROM merchant_appeals WHERE facility_id = ? ORDER BY created_at DESC LIMIT ?",
                    (facility_id, safe_limit),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT * FROM merchant_appeals ORDER BY created_at DESC LIMIT ?",
                    (safe_limit,),
                ).fetchall()
            return [
                {
                    "appeal_id": str(r["appeal_id"]),
                    "facility_id": str(r["facility_id"]),
                    "borrower_agent_id": str(r["borrower_agent_id"]),
                    "block_reason": str(r["block_reason"]),
                    "appeal_reason": str(r["appeal_reason"]),
                    "evidence_note": str(r["evidence_note"]),
                    "overridable": bool(r["overridable"]),
                    "status": str(r["status"]),
                    "endorsements": int(r["endorsements"]),
                    "reviewer_notes": str(r["reviewer_notes"]),
                    "created_at": float(r["created_at"]),
                }
                for r in rows
            ]
        finally:
            conn.close()


def check_rate_limit_persistent(scope_key: str, limit: int, window_seconds: int) -> Tuple[bool, int]:
    """Atomic distributed rate-limit check across Supabase or SQLite WAL."""
    if _use_supabase_backend():
        client = get_supabase_client()
        if client:
            res = client.rpc(
                "check_rate_limit_atomic",
                {
                    "p_scope_key": scope_key,
                    "p_limit": int(limit),
                    "p_window_seconds": int(window_seconds),
                },
            ).execute()
            payload = res.data if isinstance(res.data, dict) else {}
            return bool(payload.get("allowed", True)), int(payload.get("retry_after", 0))

    now = time.time()
    with _DB_LOCK:
        conn = _connect()
        try:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute(
                "SELECT window_start, request_count FROM api_rate_limits WHERE scope_key = ?",
                (scope_key,),
            ).fetchone()
            if row is None or (now - float(row["window_start"])) >= window_seconds:
                conn.execute(
                    """
                    INSERT INTO api_rate_limits (scope_key, window_start, request_count)
                    VALUES (?, ?, 1)
                    ON CONFLICT(scope_key) DO UPDATE SET window_start = ?, request_count = 1
                    """,
                    (scope_key, now, now),
                )
                conn.execute("COMMIT")
                return True, 0

            count = int(row["request_count"])
            window_start = float(row["window_start"])
            if count >= limit:
                retry_after = max(1, int(window_seconds - (now - window_start)))
                conn.execute("ROLLBACK")
                return False, retry_after

            conn.execute(
                "UPDATE api_rate_limits SET request_count = request_count + 1 WHERE scope_key = ?",
                (scope_key,),
            )
            conn.execute("COMMIT")
            return True, 0
        except Exception:
            conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()


def clear_rate_limits_store() -> None:
    try:
        db_path = get_db_path()
    except PersistenceConfigurationError:
        return
    if not db_path.exists():
        return
    with _DB_LOCK:
        conn = _connect()
        try:
            conn.execute("DELETE FROM api_rate_limits")
        finally:
            conn.close()


def clear_state_for_tests() -> None:
    with _DB_LOCK:
        conn = _connect()
        try:
            conn.execute("DELETE FROM merchant_appeal_endorsements")
            conn.execute("DELETE FROM mfs_webhooks")
            conn.execute("DELETE FROM facility_ledger")
            conn.execute("DELETE FROM merchant_appeals")
            conn.execute("DELETE FROM api_rate_limits")
        finally:
            conn.close()
