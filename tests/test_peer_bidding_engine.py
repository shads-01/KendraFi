"""ADR-0008: the human peer-bidding rate engine and clearing (contract pack rate-table-v1.2)."""
from datetime import date, timedelta

import pytest

from api.core.risk_engine import clear_bids, compute_request_rate, load_rate_table

TABLE = load_rate_table()


def bid(g, share, rate, t=0):
    return {"bid_id": f"b-{g}", "guarantor_id": g, "share_bps": share, "rate_bps": rate, "placed_at": t}


def test_worked_example_locks_at_480_bps():
    ex = TABLE["worked_example"]
    bids = [bid(b["guarantor"], b["share_bps"], b["rate_bps"], i) for i, b in enumerate(ex["bids"])]
    r = clear_bids(ex["amount_bdt"], ex["total_rate_bps"], bids, 1, TABLE)
    assert r["status"] == ex["expected"]["status"]
    assert r["covered_bps"] == ex["expected"]["covered_bps"]
    assert r["weighted_rate_bps"] == ex["expected"]["weighted_rate_bps"]
    assert [b["fee_bdt"] for b in r["bids"]] == ex["expected"]["fees_bdt"]
    assert r["borrower_interest_bdt"] == ex["expected"]["borrower_interest_bdt"]


def test_exactly_the_total_rate_locks_and_one_bps_over_does_not():
    assert clear_bids(10000, 500, [bid("X", 5000, 500), bid("Y", 5000, 500)], 1, TABLE)["status"] == "LOCKED"
    r = clear_bids(10000, 500, [bid("X", 5000, 500), bid("Y", 5000, 502)], 1, TABLE)
    assert r["status"] == "OVER_RATE" and r["next_round_hint"] == {"excess_rate_bps": 1, "ceiling_bps": 500}


def test_deficit_opens_next_round_then_no_deal_after_round_three():
    r = clear_bids(10000, 500, [bid("X", 4000, 300), bid("Y", 5000, 300)], 1, TABLE)
    assert r["status"] == "DEFICIT" and r["next_round_hint"] == {"deficit_bps": 1000}
    assert clear_bids(10000, 500, [bid("X", 4000, 300)], 3, TABLE)["status"] == "NO_DEAL"


def test_final_round_caps_expensive_bids_at_one_ceiling_and_locks():
    # The 2026-12-13 manual run: three rounds over the 4.50% limit used to end in NO_DEAL.
    bids = [bid("R", 1300, 475), bid("F", 600, 25), bid("K", 5100, 1850), bid("N", 3400, 1100)]
    assert clear_bids(10000, 450, bids, 2, TABLE)["next_round_hint"] == {"excess_rate_bps": 856, "ceiling_bps": 477}
    r = clear_bids(10000, 450, bids, 3, TABLE)
    by = {b["guarantor_id"]: b for b in r["bids"]}
    assert r["status"] == "LOCKED" and r["method"] == "FAIR_SPLIT" and r["adjustment"] == {"rate_ceiling_bps": 477}
    assert [(by[g]["accepted_share_bps"], by[g]["bid_rate_bps"], by[g]["rate_bps"]) for g in "FRNK"] == [
        (600, 25, 25), (1300, 475, 475), (3400, 1100, 477), (4700, 1850, 477)]
    assert r["borrower_interest_bdt"] == 449.62 <= 450 and r["borrower_interest_bdt"] == round(sum(b["fee_bdt"] for b in r["bids"]), 2)


def test_final_round_grows_short_cover_pro_rata_under_the_cap():
    r = clear_bids(10000, 500, [bid("X", 3000, 300), bid("Y", 2000, 400), bid("Z", 1000, 500)], 3, TABLE)
    by = {b["guarantor_id"]: b["accepted_share_bps"] for b in r["bids"]}
    assert r["status"] == "LOCKED" and r["adjustment"] == {"shares_scaled_from_bps": 6000}
    assert by == {"X": 5000, "Y": 3333, "Z": 1667} and r["covered_bps"] == 10000
    r = clear_bids(10000, 500, [bid("X", 5000, 300), bid("Y", 1000, 300)], 3, TABLE)
    assert {b["guarantor_id"]: b["accepted_share_bps"] for b in r["bids"]} == {"X": 6000, "Y": 4000}


def test_final_round_with_everything_fitting_keeps_the_bids():
    r = clear_bids(10000, 500, [bid("X", 5000, 400), bid("Y", 5000, 500)], 3, TABLE)
    assert r["status"] == "LOCKED" and r["method"] == "BIDS" and r["adjustment"] is None


def test_oversubscription_takes_cheapest_first_and_trims_the_last():
    r = clear_bids(10000, 500, [bid("X", 6000, 600, 0), bid("Y", 6000, 300, 1), bid("Z", 3000, 400, 2)], 1, TABLE)
    by = {b["guarantor_id"]: b for b in r["bids"]}
    assert (by["Y"]["accepted_share_bps"], by["Z"]["accepted_share_bps"], by["X"]["accepted_share_bps"]) == (6000, 3000, 1000)
    assert r["covered_bps"] == 10000 and r["weighted_rate_bps"] == 360 and r["status"] == "LOCKED"


def test_ties_go_to_the_earlier_bid():
    r = clear_bids(10000, 500, [bid("X", 6000, 400, 5), bid("Y", 6000, 400, 1)], 1, TABLE)
    by = {b["guarantor_id"]: b for b in r["bids"]}
    assert by["Y"]["accepted_share_bps"] == 6000 and by["X"]["accepted_share_bps"] == 4000


@pytest.mark.parametrize("share,rate", [(6001, 300), (499, 300), (5000, 2001), (5000, -1)])
def test_out_of_range_bids_are_rejected(share, rate):
    with pytest.raises(ValueError):
        clear_bids(10000, 500, [bid("X", share, rate)], 1, TABLE)


def test_duplicate_guarantor_is_rejected():
    with pytest.raises(ValueError):
        clear_bids(10000, 500, [bid("X", 5000, 300), bid("X", 5000, 300)], 1, TABLE)


def _statement(days=60, inflow=6000.0, wobble=0.1):
    start = date(2026, 10, 1)
    transfers = []
    for d in range(days):
        day = (start + timedelta(days=d)).isoformat()
        amt = inflow * (1 + (wobble if d % 2 else -wobble))
        transfers.append({"date": day, "direction": "IN", "amount_bdt": round(amt / 2, 2), "counterparty_ref": f"cust-{d % 17:04d}"})
        transfers.append({"date": day, "direction": "IN", "amount_bdt": round(amt / 2, 2), "counterparty_ref": f"cust-{(d * 7) % 23 + 30:04d}"})
        transfers.append({"date": day, "direction": "OUT", "amount_bdt": 1500.0, "counterparty_ref": f"supp-{d % 5:04d}"})
    return {"shop_ref": "shop-test-0001", "c_sub_bdt": 500.0, "transfers": transfers}


def test_rate_is_deterministic_and_explained():
    a = compute_request_rate(_statement(), 10000, 30, "SUP-MEGHNA", TABLE)
    b = compute_request_rate(_statement(), 10000, 30, "SUP-MEGHNA", TABLE)
    assert a == b
    assert a["eligible"], a["reasons"]
    assert a["total_rate_bps"] in {400, 500, 650, 750, 850}
    assert len(a["reasons"]) == 3 and a["inputs_hash"].startswith("0x")


def test_longer_tenor_never_lowers_the_rate():
    short = compute_request_rate(_statement(), 10000, 30, "SUP-MEGHNA", TABLE)
    long = compute_request_rate(_statement(), 10000, 60, "SUP-MEGHNA", TABLE)
    assert short["eligible"] and long["eligible"]
    assert long["total_rate_bps"] == short["total_rate_bps"] + 50


def test_too_short_history_is_not_eligible():
    r = compute_request_rate(_statement(days=10), 10000, 30, "SUP-MEGHNA", TABLE)
    assert r["eligible"] is False and r["total_rate_bps"] is None
