"""
tests/test_database_security_hardening.py
Verifies PostgreSQL SECURITY DEFINER least-privilege hardening, search_path safety,
RLS enforcement on all operational tables, and Supabase RPC routing parity.
"""

from __future__ import annotations

import re
from pathlib import Path
from unittest.mock import MagicMock, patch

from api.core import persistence

ROOT = Path(__file__).resolve().parent.parent
MIGRATIONS_DIR = ROOT / "supabase" / "migrations"


def _all_supabase_sql() -> str:
    files = sorted(MIGRATIONS_DIR.glob("*.sql"))
    assert files, "Expected supabase migrations"
    return "\n\n".join(f.read_text(encoding="utf-8") for f in files)


def test_every_security_definer_function_sets_immutable_search_path_and_revokes_public():
    """
    Every SECURITY DEFINER function defined across supabase migrations must:
    1) Have an explicit `SET search_path = ...` (via CREATE OR REPLACE or ALTER FUNCTION).
    2) Have `REVOKE ALL ON FUNCTION ... FROM PUBLIC, anon, authenticated`.
    3) Have `GRANT EXECUTE ON FUNCTION ... TO service_role` (unless trigger-only).
    """
    sql = _all_supabase_sql()

    # Extract every CREATE [OR REPLACE] FUNCTION name(...) ... SECURITY DEFINER block
    fn_names = re.findall(
        r"CREATE\s+OR\s+REPLACE\s+FUNCTION\s+(?:public\.)?([a-zA-Z0-9_]+)\s*\(",
        sql,
        flags=re.IGNORECASE,
    )
    assert len(fn_names) >= 6, f"Expected >= 6 functions, found: {fn_names}"

    for fn in fn_names:
        # Either defined with SET search_path or hardened via ALTER FUNCTION ... SET search_path
        has_inline_search_path = re.search(
            rf"CREATE\s+OR\s+REPLACE\s+FUNCTION\s+(?:public\.)?{fn}\b.*?SET\s+search_path\s*=",
            sql,
            flags=re.IGNORECASE | re.DOTALL,
        )
        has_alter_search_path = re.search(
            rf"ALTER\s+FUNCTION\s+(?:public\.)?{fn}\s*\([^)]*\)\s*SET\s+search_path\s*=",
            sql,
            flags=re.IGNORECASE,
        )
        assert has_inline_search_path or has_alter_search_path, (
            f"SECURITY DEFINER function '{fn}' lacks explicit SET search_path"
        )

        if fn == "raise_immutability_exception":
            # Trigger function cannot be called via RPC directly
            continue

        assert re.search(
            rf"REVOKE\s+ALL\s+ON\s+FUNCTION\s+(?:public\.)?{fn}\s*\([^)]*\)\s+FROM\s+PUBLIC\s*,\s*anon\s*,\s*authenticated",
            sql,
            flags=re.IGNORECASE,
        ), f"Function '{fn}' missing REVOKE ALL ... FROM PUBLIC, anon, authenticated"

        assert re.search(
            rf"GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+(?:public\.)?{fn}\s*\([^)]*\)\s+TO\s+service_role",
            sql,
            flags=re.IGNORECASE,
        ), f"Function '{fn}' missing GRANT EXECUTE ... TO service_role"

        # Ensure anon/authenticated are NEVER granted EXECUTE on privileged RPCs
        assert not re.search(
            rf"GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+(?:public\.)?{fn}\s*\([^)]*\)\s+TO\s+(?:PUBLIC|anon|authenticated)",
            sql,
            flags=re.IGNORECASE,
        ), f"Function '{fn}' illegally grants EXECUTE to PUBLIC/anon/authenticated"


def test_sensitive_tables_enforce_force_rls_and_revoke_public_privileges():
    """
    Sensitive operational & private tables must enforce ENABLE + FORCE ROW LEVEL SECURITY
    and explicitly revoke default table privileges from PUBLIC, anon, and authenticated.
    """
    sql = _all_supabase_sql()
    sensitive_tables = [
        "facility_ledger",
        "mfs_webhooks",
        "merchant_appeals",
        "merchant_appeal_endorsements",
        "api_rate_limits",
        "relayer_nonce_lock",
        "merchant_private_cashflows",
    ]
    for table in sensitive_tables:
        assert re.search(
            rf"ALTER\s+TABLE\s+(?:public\.)?{table}\s+ENABLE\s+ROW\s+LEVEL\s+SECURITY",
            sql,
            flags=re.IGNORECASE,
        ), f"Table '{table}' missing ENABLE ROW LEVEL SECURITY"

        assert re.search(
            rf"ALTER\s+TABLE\s+(?:public\.)?{table}\s+FORCE\s+ROW\s+LEVEL\s+SECURITY",
            sql,
            flags=re.IGNORECASE,
        ), f"Table '{table}' missing FORCE ROW LEVEL SECURITY"

        assert re.search(
            rf"REVOKE\s+ALL\s+ON\s+TABLE\s+(?:public\.)?{table}\s+FROM\s+PUBLIC\s*,\s*anon\s*,\s*authenticated",
            sql,
            flags=re.IGNORECASE,
        ), f"Table '{table}' missing REVOKE ALL ... FROM PUBLIC, anon, authenticated"


def test_supabase_appeal_and_endorse_delegate_without_touching_sqlite(monkeypatch):
    """
    When Supabase backend is active, create_or_update_appeal, endorse_appeal, and list_appeals
    must execute via Supabase RPC/PostgREST without opening any local SQLite connection.
    """
    mock_client = MagicMock()

    def _rpc_side_effect(fn_name, params):
        res_obj = MagicMock()
        if fn_name == "create_or_update_appeal_atomic":
            res_obj.execute.return_value = MagicMock(
                data={
                    "ok": True,
                    "appeal": {
                        "appeal_id": "APL-SUPA0001",
                        "facility_id": params["p_facility_id"],
                        "borrower_agent_id": params["p_borrower_agent_id"],
                        "block_reason": "TIER2_INSUFFICIENT_DSCR",
                        "overridable": True,
                        "status": "PENDING_PEER_REVIEW",
                        "endorsements": 1,
                        "required_endorsements": 2,
                        "reviewer_notes": "Routed to peers.",
                    },
                }
            )
        elif fn_name == "endorse_appeal_atomic":
            res_obj.execute.return_value = MagicMock(
                data={
                    "ok": True,
                    "appeal": {
                        "appeal_id": params["p_appeal_id"],
                        "facility_id": "INV-SUPA-01",
                        "borrower_agent_id": "AGT-01",
                        "block_reason": "TIER2_INSUFFICIENT_DSCR",
                        "overridable": True,
                        "status": "PEER_SECOND_LOOK_APPROVED",
                        "endorsements": 2,
                        "peer_guarantor_endorsements": 2,
                        "required_endorsements": 2,
                        "reviewer_notes": "Approved by 2 distinct backing guarantors.",
                    },
                }
            )
        return res_obj

    mock_client.rpc.side_effect = _rpc_side_effect
    mock_query = MagicMock()
    mock_query.select.return_value = mock_query
    mock_query.eq.return_value = mock_query
    mock_query.order.return_value = mock_query
    mock_query.limit.return_value = mock_query
    mock_query.execute.return_value = MagicMock(data=[])
    mock_client.table.return_value = mock_query

    with patch.object(persistence, "_use_supabase_backend", return_value=True), \
         patch.object(persistence, "get_supabase_client", return_value=mock_client), \
         patch.object(persistence, "_connect", side_effect=AssertionError("SQLite must NOT be opened in Supabase mode")):
        created = persistence.create_or_update_appeal(
            "INV-SUPA-01", "AGT-01", "TIER2_INSUFFICIENT_DSCR", "Need seasonal stock", "Khata", False
        )
        assert created["appeal_id"] == "APL-SUPA0001"
        assert created["status"] == "PENDING_PEER_REVIEW"

        endorsed = persistence.endorse_appeal("APL-SUPA0001", "AGT-04", "ENDORSE")
        assert endorsed["status"] == "PEER_SECOND_LOOK_APPROVED"
        assert endorsed["peer_guarantor_endorsements"] == 2

        listed = persistence.list_appeals("INV-SUPA-01")
        assert listed == []
