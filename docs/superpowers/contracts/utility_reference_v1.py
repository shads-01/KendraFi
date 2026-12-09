"""Frozen v1.1 reference for shared economic math and hashing (fixture-only).

Lead 3 implements the production version in api/core/risk_engine.py and must match this
byte-for-byte on the contract-pack fixtures. Lead 2 never copies this math: it takes a
UtilityFn by injection and uses this module only in its tests. Do not edit in a lead branch.
"""
from __future__ import annotations

import json
from decimal import ROUND_HALF_UP, Decimal

TOKEN_DECIMALS = 18
CENT = Decimal("0.01")


def money(x) -> Decimal:
    return Decimal(str(x)).quantize(CENT, rounding=ROUND_HALF_UP)


def bdt_to_minor(bdt) -> int:
    return int(money(bdt) * 10**TOKEN_DECIMALS)


def compute_utility_breakdown(agent_id, alpha, gross_repayment, tenor_days, peer_yield_apr_bps,
                              pd, recovery_rate, volatility_cost_bdt, enforceable_benefit_bdt=0):
    a = Decimal(str(alpha))
    if a == 0:
        zero = 0.0
        return {"cash_yield_bdt": zero, "expected_loss_bdt": zero, "volatility_cost_bdt": zero,
                "enforceable_benefit_bdt": zero, "expected_cash_utility_bdt": zero}
    gross = Decimal(str(gross_repayment))
    stake = money(a * gross)
    cash = money(a * gross * Decimal(peer_yield_apr_bps) / 10000 * Decimal(tenor_days) / 365)
    loss = money(Decimal(str(pd)) * (1 - Decimal(str(recovery_rate))) * stake)
    vol = money(volatility_cost_bdt)
    benefit = money(enforceable_benefit_bdt)
    return {"cash_yield_bdt": float(cash), "expected_loss_bdt": float(loss), "volatility_cost_bdt": float(vol),
            "enforceable_benefit_bdt": float(benefit),
            "expected_cash_utility_bdt": float(cash - loss - vol + benefit)}


def guarantor_stakes(alphas, gross_repayment) -> list[float]:
    """Stakes in BDT; the last listed guarantor absorbs the rounding remainder."""
    gross = money(gross_repayment)
    stakes = [money(Decimal(str(a)) * gross) for a in alphas[:-1]]
    stakes.append(gross - sum(stakes, Decimal(0)))
    return [float(s) for s in stakes]


def canonical_json(obj) -> str:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def risk_report_hash(report: dict) -> str:
    from web3 import Web3  # already a runtime dependency (api/requirements.txt)

    return "0x" + Web3.keccak(text=canonical_json(report)).hex().removeprefix("0x")
