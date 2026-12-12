"""
Borrower quote and consent binding (useImplement.md §5.3.3–5.3.4).

A quote is a dry run of the same deterministic stages the live run uses — Tier 0 perception,
the parallel firewall and the Tier 2 risk report — with no CNP, no signatures and no chain.
Its terms are pinned and signed with the internal HMAC secret, so a quote is stateless (works on
serverless) yet cannot be edited in the browser. Executing a quote re-derives the terms and refuses
any difference, and the facility id is derived from the quote hash, so one quote is one facility.

All money values come from the risk engine via the FSM nodes: no arithmetic happens here.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import time
from typing import Any, Dict, Optional

from api.core.syndicate_fsm import FSMState, node_deterministic_audit, node_intent_perception
from api.core.zerotrust_guard import get_hmac_secret

QUOTE_TTL_SEC = 15 * 60
_HMAC_DOMAIN = b"kendrafi/quote/v1|"


class QuoteError(ValueError):
    def __init__(self, code: str, message: str, status_code: int = 409):
        super().__init__(f"{code}: {message}")
        self.code = code
        self.status_code = status_code


def _numbers_as_float(obj: Any) -> Any:
    """JavaScript round-trips 25000.0 as 25000; sign every number in one form so the HMAC survives."""
    if isinstance(obj, dict):
        return {k: _numbers_as_float(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_numbers_as_float(v) for v in obj]
    if isinstance(obj, (int, float)) and not isinstance(obj, bool):
        return float(obj)
    return obj


def _canonical(obj: Any) -> bytes:
    return json.dumps(_numbers_as_float(obj), sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def sign_quote(quote: Dict[str, Any]) -> str:
    digest = hmac.new(get_hmac_secret().encode("utf-8"), _HMAC_DOMAIN + _canonical(quote), hashlib.sha256)
    return "0x" + digest.hexdigest()


def facility_id_for(quote_hash: str) -> str:
    return "INV-Q-" + quote_hash.removeprefix("0x")[:16].upper()


def _dry_run(inputs: Dict[str, Any], statement: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    state: Dict[str, Any] = {
        "scenario": "CUSTOM_LIVE",
        "facility_id": "QUOTE-DRY-RUN",
        "invoice_payload": {"is_custom_live": True, **inputs, "borrower_statement": statement},
        "fsm_trace": [FSMState.IDLE_MONITORING.value],
    }
    state = dict(node_intent_perception(state))  # type: ignore[arg-type]
    if state.get("status") == "PERCEPTION_PASSED":
        state = dict(node_deterministic_audit(state))  # type: ignore[arg-type]
    return state


def _terms(state: Dict[str, Any]) -> Dict[str, Any]:
    intent = state.get("extracted_intent") or {}
    return {
        "borrower_agent_id": intent.get("borrower_agent_id"),
        "supplier_id": intent.get("supplier_id"),
        "supplier_wallet": intent.get("supplier_wallet"),
        "principal_bdt": state.get("principal_bdt"),
        "tenor_days": state.get("tenor_days"),
        "gross_repayment_bdt": state.get("gross_repayment_bdt"),
        "net_supplier_payout_bdt": state.get("net_supplier_payout_bdt"),
        "dscr": state.get("dscr"),
    }


def build_quote(raw_text: str, borrower_agent_id: str, supplier_id: Optional[str] = None,
                amount_bdt: Optional[float] = None, tenor_days: Optional[int] = None,
                now: Optional[int] = None, statement: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """Quote a request. A held or blocked request returns its reason and no quote_hash.

    ``statement`` is a signed-in shop's own MFS statement (from the BFF, never the browser). Only its evidence
    root is pinned in the quote, so the private cash flows never travel to the browser and back."""
    inputs = {"raw_text": raw_text, "borrower_agent_id": borrower_agent_id, "supplier_id": supplier_id,
              "amount_bdt": amount_bdt, "tenor_days": tenor_days}
    state = _dry_run(inputs, statement)
    report = state.get("risk_report")
    log = state.get("intercept_log")
    common = {
        "perception_source": state.get("perception_source"),
        "extracted_intent": state.get("extracted_intent"),
        "intercept_logs": state.get("intercept_logs") or ([log] if log else []),
        "risk_report": report,
    }
    if state.get("status") != "AUDIT_AND_ZK_VERIFIED":
        return {"status": state.get("status"), "block_reason": state.get("error"), **common}

    terms = _terms(state)
    # Pin what perception extracted, so executing the quote cannot re-read the text differently.
    pinned = {**inputs, "supplier_id": terms["supplier_id"], "amount_bdt": terms["principal_bdt"],
              "tenor_days": terms["tenor_days"],
              "evidence_root": (report or {}).get("data_root_hex") if statement is not None else None}
    issued = int(time.time() if now is None else now)
    quote = {"inputs": pinned, "terms": terms, "issued_at": issued, "expires_at": issued + QUOTE_TTL_SEC}
    return {"status": "QUOTED", "quote": quote, "quote_hash": sign_quote(quote), **common}


def verify_quote(quote: Dict[str, Any], quote_hash: str, now: Optional[int] = None,
                 statement: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """Return the pinned inputs of an authentic, unexpired quote whose terms still re-derive exactly."""
    if not isinstance(quote, dict) or not isinstance(quote_hash, str):
        raise QuoteError("QUOTE_INVALID", "quote and quote_hash are required", 400)
    if not hmac.compare_digest(sign_quote(quote), quote_hash):
        raise QuoteError("QUOTE_SIGNATURE_INVALID", "the quote was not issued by this server or was edited", 400)
    if int(time.time() if now is None else now) >= int(quote.get("expires_at", 0)):
        raise QuoteError("QUOTE_EXPIRED", "ask for a new quote", 409)
    inputs = dict(quote["inputs"])
    expected_root = inputs.get("evidence_root")
    if (statement is None) != (expected_root is None):
        raise QuoteError("QUOTE_TERMS_CHANGED", "this quote was issued for a different borrower's evidence", 409)
    state = _dry_run(inputs, statement)
    root = (state.get("risk_report") or {}).get("data_root_hex")
    if (state.get("status") != "AUDIT_AND_ZK_VERIFIED" or _terms(state) != quote["terms"]
            or (expected_root is not None and root != expected_root)):
        raise QuoteError("QUOTE_TERMS_CHANGED", "the terms no longer match what you agreed to", 409)
    return inputs
