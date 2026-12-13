# -*- coding: utf-8 -*-
"""
KendraFi FastAPI Serverless Application Entrypoint
=================================================
Location: api/index.py

Exposes zero-trust authenticated REST endpoints for the KendraFi cooperative syndicate:
- POST /api/kendra/execute : Executes 5-state LangGraph FSM with multi-round CNP negotiation.
- POST /api/kendra/repay   : Triggers simulated 30-day post-lending MFS sweep & Bangla voice-bot nudge.
- POST /api/kendra/bailout : Triggers emergency autonomous monsoon flash bailout.
- GET  /api/kendra/state   : Returns current system state and cached trace data.
- GET  /api/health         : Health check endpoint for monitoring.
"""

from __future__ import annotations

import asyncio
import base64
import binascii
import os
import time
import uuid
from contextlib import asynccontextmanager
from typing import Any, Dict, List, Optional
import httpx
from fastapi import Depends, FastAPI, Header, HTTPException, Request, Response, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException
from pydantic import BaseModel, Field

from api.core.risk_engine import (clear_bids, compute_request_rate, group_fund_cover, loan_ceiling,
                                  peer_default_settlement, peer_exposure, peer_repayment_plan,
                                  savings_deposit_split)
from api.core.schemas import (
    BorrowerStatement,
    minor_to_bdt,
    ExecuteScenarioRequest,
    QuoteRequest,
    RepaymentSweepRequest,
    DefaultSweepRequest,
    ReconcileRequest,
    FlashBailoutRequest,
    MFSWebhookRequest,
    MerchantAppealRequest,
    EndorseAppealRequest,
)
from api.core.mfs_provider import SimulatedMFSProvider
from api.core.mfs_security import (
    build_mfs_canonical_message,
    get_mfs_provider_secret,
)
from api.core.persistence import (
    FacilityNotFoundError,
    FacilityValidationError,
    PersistenceError,
    process_mfs_payment_atomic,
    create_or_update_appeal,
    endorse_appeal,
    list_appeals,
    list_facility_ledgers,
    get_facility_ledger,
    get_storage_diagnostics,
    validate_storage_configuration,
)
import hashlib
from api.core.zerotrust_guard import (
    verify_zerotrust_headers,
    get_supabase_client,
    is_production_runtime,
)
from api.agents.chain_gateway import OfflineSimulationGateway, select_chain_gateway
from api.core.attestations import issue_sandbox_weather_attestation
from api.core.quote import QuoteError, build_quote, facility_id_for, verify_quote
from api.core.perception_sandbox import InvoiceReaderError, _gemini_key, known_suppliers, read_invoice_document
from api.core.syndicate_fsm import SyndicateFSMRunner, facility_matures_at
from api.core.rate_limit import rate_limit
from api.core.logging_mw import StructuredLoggingMiddleware


def validate_production_security() -> None:
    """
    Enforces that bypass flags, default secrets, or ephemeral serverless SQLite
    are strictly prohibited in production (KENDRA_ENV=production or VERCEL_ENV=production).
    """
    if is_production_runtime():
        is_bypass = os.getenv("TEST_BYPASS_AUTH", "").lower() in ("true", "1")
        if is_bypass:
            raise RuntimeError(
                "CRITICAL_SECURITY_ERROR: TEST_BYPASS_AUTH cannot be enabled in production"
            )
        secret = os.getenv("ZEROTRUST_INTERNAL_HMAC_SECRET", "").strip()
        if not secret or secret == "change-me-32-bytes":
            raise RuntimeError(
                "CRITICAL_SECURITY_ERROR: ZEROTRUST_INTERNAL_HMAC_SECRET is missing or invalid in production"
            )
        if not get_mfs_provider_secret("BKASH"):
            raise RuntimeError(
                "CRITICAL_SECURITY_ERROR: MFS_WEBHOOK_SECRET or MFS_<PROVIDER>_WEBHOOK_SECRET must be configured in production"
            )
        validate_storage_configuration()


@asynccontextmanager
async def lifespan(app: FastAPI):
    validate_production_security()
    yield


app = FastAPI(
    title="KendraFi Core Protocol API",
    description="Zero-Trust Multi-Agent Cooperative Risk and Programmable B2B Escrow Protocol",
    version="1.0.0",
    lifespan=lifespan,
)

# Structured JSON request logging middleware (stdout log stream with X-Request-ID)
app.add_middleware(StructuredLoggingMiddleware)


class VercelPyPrefixMiddleware:
    """Vercel rewrite /api/py/:path* -> /api/index.py passes the ORIGINAL path
    (/api/py/api/...) to the ASGI app; strip the prefix so FastAPI routes match.
    Registered via add_middleware so `app` remains a bare FastAPI instance for
    the Vercel Python builder's app detection. Auth unaffected: HMAC is over
    body+timestamp, not path."""

    PREFIX = "/api/py"

    def __init__(self, asgi):
        self._asgi = asgi

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http" and scope.get("path", "").startswith(self.PREFIX + "/"):
            scope = dict(scope)
            stripped = scope["path"][len(self.PREFIX):]
            scope["path"] = stripped
            if "raw_path" in scope:
                scope["raw_path"] = stripped.encode("utf-8")
        await self._asgi(scope, receive, send)


app.add_middleware(VercelPyPrefixMiddleware)

# Enable CORS with explicit origins from environment
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        origin.strip()
        for origin in os.getenv("KENDRA_ALLOWED_ORIGINS", "http://localhost:3000").split(",")
        if origin.strip()
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(StarletteHTTPException)
async def http_exception_handler(request: Request, exc: StarletteHTTPException):
    return JSONResponse(
        status_code=exc.status_code,
        content={"error": {"code": exc.status_code, "message": exc.detail}},
        headers=getattr(exc, "headers", None) or {},
    )


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    return JSONResponse(
        status_code=status.HTTP_400_BAD_REQUEST,
        content={"error": {"code": status.HTTP_400_BAD_REQUEST, "message": str(exc)}},
    )


@app.exception_handler(QuoteError)
async def quote_exception_handler(request: Request, exc: QuoteError):
    return JSONResponse(
        status_code=exc.status_code,
        content={"error": {"code": exc.status_code, "reason": exc.code, "message": str(exc)}},
    )


@app.exception_handler(PersistenceError)
async def persistence_exception_handler(request: Request, exc: PersistenceError):
    return JSONResponse(
        status_code=exc.status_code,
        content={"error": {"code": exc.status_code, "reason": exc.code, "message": str(exc)}},
    )

# AA worker + relayer when AA_WORKER_URL / WORKER_HMAC_SECRET are set; otherwise labelled offline simulation.
runner = SyndicateFSMRunner(chain_gateway=select_chain_gateway())
mfs_provider = SimulatedMFSProvider()  # explicitly simulated until real provider credentials exist


# ==============================================================================
# ZERO-TRUST AUTHENTICATION HELPER
# ==============================================================================

async def authenticate_zerotrust_request(
    request: Request,
    x_zerotrust_signature: Optional[str] = Header(None, alias="X-ZeroTrust-Signature"),
    x_zerotrust_timestamp: Optional[str] = Header(None, alias="X-ZeroTrust-Timestamp"),
) -> None:
    """
    Enforces HMAC-SHA256 signature verification and 30-second anti-replay window.
    Bypasses authentication in local development if explicitly allowed or test runner flag is set.
    """
    # Refuse to run bypass or unconfigured secret in production (fail-closed)
    secret = os.getenv("ZEROTRUST_INTERNAL_HMAC_SECRET", "").strip()
    is_production = is_production_runtime()
    is_bypass = os.getenv("TEST_BYPASS_AUTH", "").lower() in ("true", "1")

    if is_production:
        if is_bypass:
            raise RuntimeError(
                "CRITICAL_SECURITY_ERROR: TEST_BYPASS_AUTH cannot be enabled in production"
            )
        if not secret or secret == "change-me-32-bytes":
            raise RuntimeError(
                "CRITICAL_SECURITY_ERROR: ZEROTRUST_INTERNAL_HMAC_SECRET is missing or invalid in production"
            )
    elif is_bypass or not secret:
        return

    body_bytes = await request.body()
    body_str = body_bytes.decode("utf-8")

    is_valid, error_msg = verify_zerotrust_headers(
        signature=x_zerotrust_signature,
        timestamp=x_zerotrust_timestamp,
        body=body_str,
    )

    # For GET / HEAD requests where body is empty, accept signature over empty JSON object "{}" as well
    if not is_valid and request.method in ("GET", "HEAD") and not body_str:
        is_valid_alt, _ = verify_zerotrust_headers(
            signature=x_zerotrust_signature,
            timestamp=x_zerotrust_timestamp,
            body="{}",
        )
        if is_valid_alt:
            is_valid = True
            error_msg = ""

    if not is_valid:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=f"Zero-Trust Gateway Intercept: {error_msg}",
        )


# ==============================================================================
# DATABASE CONNECTIVITY MONITORING (PART 14)
# ==============================================================================

async def check_supabase_health(timeout_seconds: float = 2.0) -> bool:
    """
    Pings Supabase with a 2-second timeout via REST API HEAD request.
    Returns True if reachable and responding with HTTP status < 500, False otherwise.
    In hermetic local test runs, respects TEST_MOCK_DB_HEALTH or test bypass flags
    unless FORCE_DB_HEALTH_FAIL is explicitly set.
    """
    if os.getenv("FORCE_DB_HEALTH_FAIL", "").lower() in ("true", "1"):
        return False

    if os.getenv("TEST_MOCK_DB_HEALTH", "").lower() in ("true", "1") or os.getenv("TEST_BYPASS_AUTH", "").lower() in ("true", "1"):
        return True

    url = os.getenv("SUPABASE_URL") or os.getenv("NEXT_PUBLIC_SUPABASE_URL")
    key = (
        os.getenv("SUPABASE_SERVICE_ROLE_KEY")
        or os.getenv("SUPABASE_SECRET_KEY")
        or os.getenv("SUPABASE_PUBLISHABLE_KEY")
        or os.getenv("NEXT_PUBLIC_SUPABASE_ANON_KEY")
    )
    if not url or not key:
        return False

    try:
        clean_url = url.rstrip("/")
        headers = {
            "apikey": key,
            "Authorization": f"Bearer {key}",
        }
        async with httpx.AsyncClient(timeout=timeout_seconds) as client:
            resp = await client.head(f"{clean_url}/rest/v1/", headers=headers)
            if resp.status_code == 405:
                resp = await client.get(f"{clean_url}/rest/v1/", headers=headers)
            return resp.status_code < 500
    except Exception:
        return False


# ==============================================================================
# API ROUTE HANDLERS
# ==============================================================================

@app.get("/api/health")
async def health_check(request: Request):
    """
    Health check endpoint verifying process integrity, Supabase DB reachability,
    and durable serverless storage readiness.
    """
    request_id = getattr(request.state, "request_id", None) or uuid.uuid4().hex[:12]
    db_ok = await check_supabase_health(timeout_seconds=2.0)
    storage_diag = get_storage_diagnostics()
    healthy = db_ok and bool(storage_diag["serverless_safe"])

    status_code = status.HTTP_200_OK if healthy else status.HTTP_503_SERVICE_UNAVAILABLE
    content = {
        "status": "healthy" if healthy else "unhealthy",
        "service": "kendra-core-engine",
        "version": "1.0.0",
        "components": {
            "db": "ok" if db_ok else "fail",
            **storage_diag,
        },
        "request_id": request_id,
    }
    return JSONResponse(status_code=status_code, content=content)


@app.get("/api/health/live")
async def liveness_probe():
    """Lightweight process liveness probe for load balancers and container runners."""
    return {"status": "live"}


@app.post("/api/kendra/quote", dependencies=[Depends(rate_limit("quote", limit=30, per_seconds=60))])
async def quote_request(
    payload: QuoteRequest,
    request: Request,
    x_zerotrust_signature: Optional[str] = Header(None, alias="X-ZeroTrust-Signature"),
    x_zerotrust_timestamp: Optional[str] = Header(None, alias="X-ZeroTrust-Timestamp"),
):
    """Terms the owner sees before consenting (useImplement.md §5.3.3). Nothing is created or signed."""
    await authenticate_zerotrust_request(request, x_zerotrust_signature, x_zerotrust_timestamp)
    statement = payload.borrower_statement.model_dump() if payload.borrower_statement else None
    return build_quote(payload.custom_text, payload.borrower_agent_id, payload.supplier_id,
                       payload.amount_bdt, payload.tenor_days, statement=statement)


class RateQuoteRequest(BaseModel):
    """ADR-0008: the total rate a human-bid request's bids must fit under, from the shop's own statement."""
    borrower_statement: BorrowerStatement
    amount_bdt: float = Field(..., ge=1000.0, le=500000.0)
    tenor_days: int = Field(..., ge=7, le=90)
    supplier_id: str = Field(..., pattern=r"^[A-Z0-9-]{2,64}$")


class HumanBid(BaseModel):
    bid_id: str = Field(..., min_length=1, max_length=64)
    guarantor_id: str = Field(..., min_length=1, max_length=64)
    share_bps: int = Field(..., ge=0, le=10000)
    rate_bps: int = Field(..., ge=0, le=10000)
    placed_at: float = Field(..., ge=0)


class ClearBidsRequest(BaseModel):
    amount_bdt: float = Field(..., ge=1000.0, le=500000.0)
    total_rate_bps: int = Field(..., ge=0, le=10000)
    round: int = Field(..., ge=1, le=10)
    bids: List[HumanBid] = Field(default_factory=list, max_length=8)


@app.post("/api/kendra/rate-quote", dependencies=[Depends(rate_limit("rate_quote", limit=30, per_seconds=60))])
async def rate_quote(
    payload: RateQuoteRequest,
    request: Request,
    x_zerotrust_signature: Optional[str] = Header(None, alias="X-ZeroTrust-Signature"),
    x_zerotrust_timestamp: Optional[str] = Header(None, alias="X-ZeroTrust-Timestamp"),
):
    """Rule-based total rate (rate-table v1.2) with its reasons. Nothing is stored here."""
    await authenticate_zerotrust_request(request, x_zerotrust_signature, x_zerotrust_timestamp)
    return compute_request_rate(payload.borrower_statement.model_dump(), payload.amount_bdt, payload.tenor_days,
                                payload.supplier_id)


@app.post("/api/kendra/clear-bids", dependencies=[Depends(rate_limit("clear_bids", limit=120, per_seconds=60))])
async def clear_human_bids(
    payload: ClearBidsRequest,
    request: Request,
    x_zerotrust_signature: Optional[str] = Header(None, alias="X-ZeroTrust-Signature"),
    x_zerotrust_timestamp: Optional[str] = Header(None, alias="X-ZeroTrust-Timestamp"),
):
    """Clear one round of neighbour bids. Pure function: the BFF stores the outcome."""
    await authenticate_zerotrust_request(request, x_zerotrust_signature, x_zerotrust_timestamp)
    try:
        return clear_bids(payload.amount_bdt, payload.total_rate_bps, [b.model_dump() for b in payload.bids],
                          payload.round)
    except ValueError as exc:
        return JSONResponse(status_code=400, content={"error": {"code": 400, "reason": "BID_INVALID", "message": str(exc)}})


class AcceptedShare(BaseModel):
    guarantor_id: str = Field(..., min_length=1, max_length=64)
    accepted_share_bps: int = Field(..., ge=1, le=10000)
    fee_bdt: float = Field(..., ge=0, le=500000.0)


class PeerRepaymentPlanRequest(BaseModel):
    amount_bdt: float = Field(..., ge=1000.0, le=500000.0)
    tenor_days: int = Field(..., ge=7, le=90)
    accepted: List[AcceptedShare] = Field(..., min_length=1, max_length=8)
    paid_bdt: float = Field(0.0, ge=0, le=1_000_000.0)
    start_ts: Optional[float] = Field(None, ge=0)
    now_ts: Optional[float] = Field(None, ge=0)
    payment_bdt: Optional[float] = Field(None, gt=0, le=1_000_000.0)


class ExposureItem(BaseModel):
    loan_request_id: str = Field(..., min_length=1, max_length=64)
    stage: str = Field(..., pattern=r"^[A-Z_]{2,24}$")
    stake_bdt: float = Field(0.0, ge=0, le=500000.0)
    at_risk_bdt: float = Field(0.0, ge=0, le=500000.0)
    fee_bdt: float = Field(0.0, ge=0, le=500000.0)
    fee_earned_bdt: float = Field(0.0, ge=0, le=500000.0)


class PeerExposureRequest(BaseModel):
    items: List[ExposureItem] = Field(default_factory=list, max_length=200)
    statement: Optional[BorrowerStatement] = None


@app.post("/api/kendra/peer-repayment-plan", dependencies=[Depends(rate_limit("peer_plan", limit=240, per_seconds=60))])
async def peer_repayment_plan_endpoint(
    payload: PeerRepaymentPlanRequest,
    request: Request,
    x_zerotrust_signature: Optional[str] = Header(None, alias="X-ZeroTrust-Signature"),
    x_zerotrust_timestamp: Optional[str] = Header(None, alias="X-ZeroTrust-Timestamp"),
):
    """Repayment split, fees earned, money at risk and default preview for an agreed neighbour loan (ADR-0008)."""
    await authenticate_zerotrust_request(request, x_zerotrust_signature, x_zerotrust_timestamp)
    try:
        return peer_repayment_plan(payload.amount_bdt, [a.model_dump() for a in payload.accepted], payload.tenor_days,
                                   payload.paid_bdt, payload.start_ts, payload.now_ts,
                                   payment_bdt=payload.payment_bdt)
    except ValueError as exc:
        return JSONResponse(status_code=400, content={"error": {"code": 400, "reason": "PLAN_INVALID", "message": str(exc)}})


class PeerDefaultRequest(BaseModel):
    amount_bdt: float = Field(..., ge=1000.0, le=500000.0)
    tenor_days: int = Field(..., ge=7, le=90)
    accepted: List[AcceptedShare] = Field(..., min_length=1, max_length=8)
    paid_bdt: float = Field(0.0, ge=0, le=1_000_000.0)
    guarantor_balances_bdt: Dict[str, float] = Field(default_factory=dict, max_length=8)
    borrower_balance_bdt: float = Field(0.0, ge=0, le=100_000_000.0)


@app.post("/api/kendra/peer-default", dependencies=[Depends(rate_limit("peer_default", limit=60, per_seconds=60))])
async def peer_default_endpoint(
    payload: PeerDefaultRequest,
    request: Request,
    x_zerotrust_signature: Optional[str] = Header(None, alias="X-ZeroTrust-Signature"),
    x_zerotrust_timestamp: Optional[str] = Header(None, alias="X-ZeroTrust-Timestamp"),
):
    """Guarantee call and borrower fine for a defaulted neighbour loan (rate table ``default``, ADR-0008)."""
    await authenticate_zerotrust_request(request, x_zerotrust_signature, x_zerotrust_timestamp)
    if any(v < 0 for v in payload.guarantor_balances_bdt.values()):
        return JSONResponse(status_code=400, content={"error": {"code": 400, "reason": "DEFAULT_INVALID", "message": "balances must not be negative"}})
    try:
        return peer_default_settlement(payload.amount_bdt, [a.model_dump() for a in payload.accepted], payload.tenor_days,
                                       payload.paid_bdt, payload.guarantor_balances_bdt, payload.borrower_balance_bdt)
    except ValueError as exc:
        return JSONResponse(status_code=400, content={"error": {"code": 400, "reason": "DEFAULT_INVALID", "message": str(exc)}})


class SavingsSplitRequest(BaseModel):
    amount_bdt: float = Field(..., gt=0, le=1_000_000.0)


class LoanCeilingRequest(BaseModel):
    outcomes: List[str] = Field(default_factory=list, max_length=500)


class GroupFundCoverRequest(BaseModel):
    arrears_bdt: float = Field(..., gt=0, le=1_000_000.0)
    fund_balance_bdt: float = Field(..., ge=0, le=100_000_000.0)


def _grameen_error(reason: str, exc: ValueError) -> JSONResponse:
    return JSONResponse(status_code=400, content={"error": {"code": 400, "reason": reason, "message": str(exc)}})


@app.post("/api/kendra/savings-split", dependencies=[Depends(rate_limit("savings_split", limit=120, per_seconds=60))])
async def savings_split_endpoint(
    payload: SavingsSplitRequest,
    request: Request,
    x_zerotrust_signature: Optional[str] = Header(None, alias="X-ZeroTrust-Signature"),
    x_zerotrust_timestamp: Optional[str] = Header(None, alias="X-ZeroTrust-Timestamp"),
):
    """Split one weekly savings deposit into personal savings and the group fund (ADR-0009)."""
    await authenticate_zerotrust_request(request, x_zerotrust_signature, x_zerotrust_timestamp)
    try:
        return savings_deposit_split(payload.amount_bdt)
    except ValueError as exc:
        return _grameen_error("SAVINGS_INVALID", exc)


@app.post("/api/kendra/loan-ceiling", dependencies=[Depends(rate_limit("loan_ceiling", limit=240, per_seconds=60))])
async def loan_ceiling_endpoint(
    payload: LoanCeilingRequest,
    request: Request,
    x_zerotrust_signature: Optional[str] = Header(None, alias="X-ZeroTrust-Signature"),
    x_zerotrust_timestamp: Optional[str] = Header(None, alias="X-ZeroTrust-Timestamp"),
):
    """Progressive lending: the next loan ceiling from the shop's past loan outcomes (ADR-0009)."""
    await authenticate_zerotrust_request(request, x_zerotrust_signature, x_zerotrust_timestamp)
    try:
        return loan_ceiling(payload.outcomes)
    except ValueError as exc:
        return _grameen_error("CEILING_INVALID", exc)


@app.post("/api/kendra/group-fund-cover", dependencies=[Depends(rate_limit("fund_cover", limit=60, per_seconds=60))])
async def group_fund_cover_endpoint(
    payload: GroupFundCoverRequest,
    request: Request,
    x_zerotrust_signature: Optional[str] = Header(None, alias="X-ZeroTrust-Signature"),
    x_zerotrust_timestamp: Optional[str] = Header(None, alias="X-ZeroTrust-Timestamp"),
):
    """How much of a member's arrears the group fund pays now (ADR-0009)."""
    await authenticate_zerotrust_request(request, x_zerotrust_signature, x_zerotrust_timestamp)
    try:
        return group_fund_cover(payload.arrears_bdt, payload.fund_balance_bdt)
    except ValueError as exc:
        return _grameen_error("COVER_INVALID", exc)


@app.post("/api/kendra/peer-exposure", dependencies=[Depends(rate_limit("peer_exposure", limit=60, per_seconds=60))])
async def peer_exposure_endpoint(
    payload: PeerExposureRequest,
    request: Request,
    x_zerotrust_signature: Optional[str] = Header(None, alias="X-ZeroTrust-Signature"),
    x_zerotrust_timestamp: Optional[str] = Header(None, alias="X-ZeroTrust-Timestamp"),
):
    """Totals of one shop's guarantee stakes, money at risk and fees (figures are engine outputs)."""
    await authenticate_zerotrust_request(request, x_zerotrust_signature, x_zerotrust_timestamp)
    try:
        return peer_exposure([i.model_dump() for i in payload.items],
                             payload.statement.model_dump() if payload.statement else None)
    except ValueError as exc:
        return JSONResponse(status_code=400, content={"error": {"code": 400, "reason": "EXPOSURE_INVALID", "message": str(exc)}})


class InvoiceReadRequest(BaseModel):
    mime_type: str = Field(..., max_length=40)
    data_base64: str = Field(..., min_length=8, max_length=5_600_000)


@app.post("/api/kendra/invoice/read", dependencies=[Depends(rate_limit("invoice_read", limit=12, per_seconds=60))])
async def read_invoice(
    payload: InvoiceReadRequest,
    request: Request,
    x_zerotrust_signature: Optional[str] = Header(None, alias="X-ZeroTrust-Signature"),
    x_zerotrust_timestamp: Optional[str] = Header(None, alias="X-ZeroTrust-Timestamp"),
):
    """Tier-0 invoice reading (Gemini vision): untrusted fields for the owner to confirm. Nothing is stored here."""
    await authenticate_zerotrust_request(request, x_zerotrust_signature, x_zerotrust_timestamp)
    try:
        data = base64.b64decode(payload.data_base64, validate=True)
    except (binascii.Error, ValueError):
        return JSONResponse(status_code=400, content={"error": {"code": 400, "reason": "INVOICE_DATA_INVALID"}})
    try:
        fields = await asyncio.to_thread(read_invoice_document, payload.mime_type, data)
    except InvoiceReaderError as exc:
        return JSONResponse(status_code=exc.status_code,
                            content={"error": {"code": exc.status_code, "reason": exc.code, "message": str(exc)}})
    return {**fields, "known_suppliers": known_suppliers()}


@app.get("/api/kendra/suppliers", dependencies=[Depends(rate_limit("state", limit=60, per_seconds=60))])
async def list_suppliers(
    request: Request,
    x_zerotrust_signature: Optional[str] = Header(None, alias="X-ZeroTrust-Signature"),
    x_zerotrust_timestamp: Optional[str] = Header(None, alias="X-ZeroTrust-Timestamp"),
):
    """KYB-whitelisted suppliers a loan can pay, and whether the AI invoice reader is configured."""
    await authenticate_zerotrust_request(request, x_zerotrust_signature, x_zerotrust_timestamp)
    return {"suppliers": known_suppliers(), "invoice_reader": "GEMINI_2_5_FLASH" if _gemini_key() else "UNAVAILABLE"}


@app.post("/api/kendra/execute", dependencies=[Depends(rate_limit("execute", limit=10, per_seconds=60))])
async def execute_scenario(
    payload: ExecuteScenarioRequest,
    request: Request,
    x_zerotrust_signature: Optional[str] = Header(None, alias="X-ZeroTrust-Signature"),
    x_zerotrust_timestamp: Optional[str] = Header(None, alias="X-ZeroTrust-Timestamp"),
):
    """
    Executes the 5-state LangGraph FSM with multi-round CNP negotiation for preset scenarios
    or CUSTOM_LIVE unseen Bangla/English invoice inputs.
    """
    await authenticate_zerotrust_request(request, x_zerotrust_signature, x_zerotrust_timestamp)
    if payload.quote is not None or payload.quote_hash is not None:
        # Owner consent: execute exactly the quoted terms, once.
        statement = payload.borrower_statement.model_dump() if payload.borrower_statement else None
        inputs = verify_quote(payload.quote or {}, payload.quote_hash or "", statement=statement)
        facility_id = facility_id_for(payload.quote_hash or "")
        # shortcut: check-then-run can race for one quote_hash; add a unique insert when quotes go multi-instance.
        if get_facility_ledger(facility_id) is not None:
            raise QuoteError("QUOTE_ALREADY_USED", f"facility {facility_id} already exists for this quote")
        result = runner.run_scenario("CUSTOM_LIVE",
                                     custom_payload={"is_custom_live": True, **inputs, "borrower_statement": statement},
                                     facility_id=facility_id)
        return {**result, "consent": {"quote_hash": payload.quote_hash, "consented_at": int(time.time())}}
    custom_payload = None
    if payload.scenario == "CUSTOM_LIVE" or payload.custom_text or payload.amount_bdt is not None:
        custom_payload = {
            "is_custom_live": True,
            "raw_text": payload.custom_text
            or f"Restock request for {payload.amount_bdt or 45000} BDT ({payload.tenor_days or 30} days)",
            "borrower_agent_id": payload.borrower_agent_id or "AGT-01",
            "supplier_id": payload.supplier_id,
            "amount_bdt": payload.amount_bdt,
            "tenor_days": payload.tenor_days,
            "borrower_statement": payload.borrower_statement.model_dump() if payload.borrower_statement else None,
        }
    result = runner.run_scenario(payload.scenario, custom_payload=custom_payload)
    return result


@app.post("/api/kendra/mfs-webhook", dependencies=[Depends(rate_limit("mfs_webhook", limit=30, per_seconds=60))])
async def ingest_mfs_repayment_webhook(
    payload: MFSWebhookRequest,
    request: Request,
    x_zerotrust_signature: Optional[str] = Header(None, alias="X-ZeroTrust-Signature"),
    x_zerotrust_timestamp: Optional[str] = Header(None, alias="X-ZeroTrust-Timestamp"),
    x_mfs_signature: Optional[str] = Header(None, alias="X-MFS-Signature"),
    x_mfs_timestamp: Optional[str] = Header(None, alias="X-MFS-Timestamp"),
):
    """
    Cryptographically signed & persistently idempotent bKash / Nagad / Rocket webhook adapter.
    Verifies external MFS provider HMAC-SHA256 signatures, persists replay protection in ACID SQLite,
    updates partial/full repayment facility balances, and unlocks peer collateral upon payoff.
    """
    await authenticate_zerotrust_request(request, x_zerotrust_signature, x_zerotrust_timestamp)

    sig_valid, sig_err = mfs_provider.verify_receipt(
        payload.provider,
        payload.provider_tx_id,
        payload.facility_id,
        payload.amount_bdt,
        x_mfs_signature,
        x_mfs_timestamp,
    )
    if not sig_valid:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=f"MFS Provider Signature Intercept: {sig_err}",
        )

    canonical = build_mfs_canonical_message(
        provider=payload.provider,
        provider_tx_id=payload.provider_tx_id,
        facility_id=payload.facility_id,
        amount_bdt=payload.amount_bdt,
        timestamp=x_mfs_timestamp or "0",
    )
    sig_digest = hashlib.sha256(canonical.encode("utf-8")).hexdigest()

    inserted, ledger_row = process_mfs_payment_atomic(
        provider=payload.provider,
        provider_tx_id=payload.provider_tx_id,
        facility_id=payload.facility_id,
        borrower_agent_id=payload.borrower_agent_id,
        amount_bdt=payload.amount_bdt,
        signature_digest=sig_digest,
    )
    if not inserted:
        return {
            "status": "ALREADY_PROCESSED_IDEMPOTENT",
            "webhook_status": "ALREADY_PROCESSED_IDEMPOTENT",
            "provider": payload.provider,
            "provider_tx_id": payload.provider_tx_id,
            "facility_id": payload.facility_id,
            "ledger": ledger_row,
        }

    if ledger_row.get("status") == "OFFCHAIN_PAID":
        # Two ledgers: the MFS credit is durable; the chain repayment is submitted (or reconciled) once.
        sweep_res = runner.run_repayment_sweep(
            facility_id=payload.facility_id,
            amount_bdt=float(ledger_row["paid_bdt"]),
            from_mfs_webhook=True,
        )
        return {
            "webhook_status": "MFS_RECEIPT_CREDITED",
            "offchain_status": "OFFCHAIN_PAID",
            "provider": payload.provider,
            "provider_tx_id": payload.provider_tx_id,
            "msisdn_masked": payload.msisdn_masked,
            "simulated_provider": mfs_provider.simulated,
            **sweep_res,
        }

    return {
        "webhook_status": "MFS_INSTALLMENT_RECORDED",
        "status": ledger_row["status"],
        "provider": payload.provider,
        "provider_tx_id": payload.provider_tx_id,
        "msisdn_masked": payload.msisdn_masked,
        "simulated_provider": mfs_provider.simulated,
        "facility_id": payload.facility_id,
        "ledger": ledger_row,
    }


@app.get("/api/kendra/ledger", dependencies=[Depends(rate_limit("ledger", limit=60, per_seconds=60))])
async def get_credit_ledger(
    request: Request,
    facility_id: Optional[str] = None,
    x_zerotrust_signature: Optional[str] = Header(None, alias="X-ZeroTrust-Signature"),
    x_zerotrust_timestamp: Optional[str] = Header(None, alias="X-ZeroTrust-Timestamp"),
):
    """Durable facility state for reload rehydration (removed in 8138683; the BFF and UI depend on it)."""
    await authenticate_zerotrust_request(request, x_zerotrust_signature, x_zerotrust_timestamp)
    if facility_id:
        row = get_facility_ledger(facility_id)
        if row is None:
            raise FacilityNotFoundError(f"FACILITY_NOT_FOUND: Facility '{facility_id}' does not exist.")
        matures_at = facility_matures_at(row) if row.get("tenor_days") else None
        return {"facility": {**row, "matures_at": matures_at}, "appeals": list_appeals(facility_id=facility_id)}
    return {"facilities": list_facility_ledgers(limit=25), "appeals": list_appeals(limit=25)}


@app.post("/api/kendra/appeal", dependencies=[Depends(rate_limit("appeal", limit=20, per_seconds=60))])
async def submit_merchant_appeal(
    payload: MerchantAppealRequest,
    request: Request,
    x_zerotrust_signature: Optional[str] = Header(None, alias="X-ZeroTrust-Signature"),
    x_zerotrust_timestamp: Optional[str] = Header(None, alias="X-ZeroTrust-Timestamp"),
):
    """
    Shopkeeper appeal & neighborhood peer second-look endpoint.
    Borderline cashflow holds may receive 2-of-3 peer guarantor review; security blocks remain non-overridable.
    """
    await authenticate_zerotrust_request(request, x_zerotrust_signature, x_zerotrust_timestamp)
    return create_or_update_appeal(
        facility_id=payload.facility_id,
        borrower_agent_id=payload.borrower_agent_id,
        block_reason=payload.block_reason,
        appeal_reason=payload.appeal_reason,
        evidence_note=payload.evidence_note,
        simulate_peer_vote=payload.simulate_peer_vote,
    )


@app.post("/api/kendra/appeal/endorse", dependencies=[Depends(rate_limit("appeal", limit=30, per_seconds=60))])
async def endorse_merchant_appeal(
    payload: EndorseAppealRequest,
    request: Request,
    x_zerotrust_signature: Optional[str] = Header(None, alias="X-ZeroTrust-Signature"),
    x_zerotrust_timestamp: Optional[str] = Header(None, alias="X-ZeroTrust-Timestamp"),
):
    """
    Records a distinct peer guarantor endorsement/rejection for an open financial-hold appeal.
    Requires 2 distinct backing guarantors (different from borrower).
    """
    await authenticate_zerotrust_request(request, x_zerotrust_signature, x_zerotrust_timestamp)
    return endorse_appeal(
        appeal_id=payload.appeal_id,
        guarantor_agent_id=payload.guarantor_agent_id,
        decision=payload.decision,
    )


@app.get("/api/kendra/appeals", dependencies=[Depends(rate_limit("appeals", limit=60, per_seconds=60))])
async def get_merchant_appeals(
    request: Request,
    facility_id: Optional[str] = None,
    x_zerotrust_signature: Optional[str] = Header(None, alias="X-ZeroTrust-Signature"),
    x_zerotrust_timestamp: Optional[str] = Header(None, alias="X-ZeroTrust-Timestamp"),
):
    """Lists persisted shopkeeper appeals and second-look review outcomes."""
    await authenticate_zerotrust_request(request, x_zerotrust_signature, x_zerotrust_timestamp)
    return {"appeals": list_appeals(facility_id=facility_id)}


@app.post("/api/kendra/repay", dependencies=[Depends(rate_limit("repay", limit=30, per_seconds=60))])
async def execute_repayment_sweep(
    payload: RepaymentSweepRequest,
    request: Request,
    x_zerotrust_signature: Optional[str] = Header(None, alias="X-ZeroTrust-Signature"),
    x_zerotrust_timestamp: Optional[str] = Header(None, alias="X-ZeroTrust-Timestamp"),
):
    """
    Executes the 30-day post-lending simulated MFS sales sweep, triggers Bangla voice-bot
    nudge telemetry, unlocks peer stakes, and pays the 1.0% APR micro-guarantee yield.
    """
    await authenticate_zerotrust_request(request, x_zerotrust_signature, x_zerotrust_timestamp)
    result = runner.run_repayment_sweep(
        facility_id=payload.facility_id,
        amount_bdt=payload.amount_bdt,
    )
    return result


@app.post("/api/kendra/default", dependencies=[Depends(rate_limit("default", limit=10, per_seconds=60))])
async def execute_default_liquidation(
    payload: DefaultSweepRequest,
    request: Request,
    x_zerotrust_signature: Optional[str] = Header(None, alias="X-ZeroTrust-Signature"),
    x_zerotrust_timestamp: Optional[str] = Header(None, alias="X-ZeroTrust-Timestamp"),
):
    """
    Internal (HMAC) trigger for the scheduled default sweep: liquidates one facility past maturity + grace.
    On-chain liquidation is permissionless after maturity, so the authenticated caller only chooses when it runs.
    """
    await authenticate_zerotrust_request(request, x_zerotrust_signature, x_zerotrust_timestamp)
    return runner.run_default_sweep(payload.facility_id)


@app.post("/api/kendra/reconcile", dependencies=[Depends(rate_limit("reconcile", limit=30, per_seconds=60))])
async def reconcile_chain_submission(
    payload: ReconcileRequest,
    request: Request,
    x_zerotrust_signature: Optional[str] = Header(None, alias="X-ZeroTrust-Signature"),
    x_zerotrust_timestamp: Optional[str] = Header(None, alias="X-ZeroTrust-Timestamp"),
):
    """
    Internal (HMAC) trigger for the scheduled reconciler: resolves a pending submission by its hash, or an
    unanswered one by its idempotency key. Never resubmits; a facility with nothing pending is returned as is.
    """
    await authenticate_zerotrust_request(request, x_zerotrust_signature, x_zerotrust_timestamp)
    if get_facility_ledger(payload.facility_id) is None:
        raise FacilityNotFoundError(f"FACILITY_NOT_FOUND: Facility '{payload.facility_id}' does not exist.")
    return runner.reconcile_pending(payload.facility_id)


@app.post("/api/kendra/bailout", dependencies=[Depends(rate_limit("bailout", limit=10, per_seconds=60))])
async def execute_flash_bailout(
    payload: FlashBailoutRequest,
    request: Request,
    x_zerotrust_signature: Optional[str] = Header(None, alias="X-ZeroTrust-Signature"),
    x_zerotrust_timestamp: Optional[str] = Header(None, alias="X-ZeroTrust-Timestamp"),
):
    """
    Deprecated route name: requests the one-shot 14-day monsoon grace extension on an ACTIVE facility.
    The signed weather attestation is verified off-chain before the relayer call. Collateral stays locked.
    """
    await authenticate_zerotrust_request(request, x_zerotrust_signature, x_zerotrust_timestamp)
    attestation = payload.weather_attestation
    source = "CALLER_SUPPLIED"
    if attestation is None and payload.use_sandbox_attestor:
        attestation = issue_sandbox_weather_attestation(payload.facility_id)
        source = "SANDBOX_TEST_ISSUER"
        if attestation is None:
            raise FacilityValidationError(
                "SANDBOX_ATTESTOR_DISABLED_IN_PRODUCTION: no production weather oracle exists yet.",
                code="SANDBOX_ATTESTOR_DISABLED_IN_PRODUCTION",
            )
    result = runner.run_monsoon_grace(
        facility_id=payload.facility_id,
        weather_attestation=attestation,
        reason=payload.trigger_reason,
    )
    return {**result, "attestation_source": source}


@app.get("/api/kendra/environment", dependencies=[Depends(rate_limit("state", limit=60, per_seconds=60))])
async def get_environment(
    request: Request,
    x_zerotrust_signature: Optional[str] = Header(None, alias="X-ZeroTrust-Signature"),
    x_zerotrust_timestamp: Optional[str] = Header(None, alias="X-ZeroTrust-Timestamp"),
):
    """What this deployment really is, so every screen can label its evidence (useImplement.md §5.13).
    Names and modes only: never a key, URL secret or address that is not public."""
    await authenticate_zerotrust_request(request, x_zerotrust_signature, x_zerotrust_timestamp)
    offline = isinstance(runner.chain_gateway, OfflineSimulationGateway)
    production = is_production_runtime()
    return {
        "production": production,
        "chain_mode": "OFFLINE_SIMULATION" if offline else "AA_WORKER",
        "mfs_mode": "MFS_SANDBOX" if mfs_provider.simulated else "MFS_LIVE",
        "weather_attestor": "NONE" if production else "SANDBOX_TEST_ISSUER",
        "perception": "GEMINI" if os.getenv("GEMINI_API_KEY", "").strip() else "RULE_BASED_BANGLA_PARSER",
    }


@app.get("/api/kendra/state", dependencies=[Depends(rate_limit("state", limit=60, per_seconds=60))])
async def get_system_state(
    request: Request,
    x_zerotrust_signature: Optional[str] = Header(None, alias="X-ZeroTrust-Signature"),
    x_zerotrust_timestamp: Optional[str] = Header(None, alias="X-ZeroTrust-Timestamp"),
):
    """Current state from the durable ledger: the latest facility and its signed quorum (none before any run)."""
    await authenticate_zerotrust_request(request, x_zerotrust_signature, x_zerotrust_timestamp)
    latest = (list_facility_ledgers(limit=1) or [None])[0]
    terms = (latest or {}).get("terms") or {}
    stakes = {g.lower(): int(st) for g, st in zip(terms.get("guarantors") or [], terms.get("guarantor_stakes") or [])}
    return {
        "status": "OPERATIONAL",
        "current_facility": latest,
        "guarantor_quorum": [
            {"agent_id": aid, "alpha_star": alpha,
             "stake_bdt": minor_to_bdt(stakes[runner.policies[aid].account_address.lower()])}
            for aid, alpha in (terms.get("allocations") or {}).items()
        ],
        "agent_mandates": [
            {"agent_id": p.agent_id, "max_alpha_bps": p.max_alpha_bps, "min_yield_apr_bps": p.min_yield_apr_bps,
             "max_cv": p.max_cv, "account_address": p.account_address, "observed_cv": p.observed_cv}
            for p in runner.policies.values()
        ],
        "macro_parameters": {
            "apr": 12.50,
            "wholesaler_mdr_fee": 1.50,
            "peer_yield_apr": 1.00,
            "max_alpha_cap": 40.0,
        },
    }
