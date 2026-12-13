"""Server installment schedule (useImplement.md §5.6, audit G8): the UI pays exactly what this says is due."""
from api.core.risk_engine import installment_schedule


def test_rows_sum_to_gross_and_last_row_absorbs_rounding():
    s = installment_schedule(100, 3, 1_000.0, 0)
    assert [r["amount_bdt"] for r in s["rows"]] == [33.33, 33.33, 33.34]
    assert [r["due_at"] for r in s["rows"]] == [87_400.0, 173_800.0, 260_200.0]
    assert s["next_due_bdt"] == 33.33 and s["next_due_at"] == 87_400.0


def test_partial_payment_carries_into_the_next_installment():
    s = installment_schedule(100, 3, None, 40)
    assert [r["status"] for r in s["rows"]] == ["PAID", "DUE", "UPCOMING"]
    assert s["next_due_bdt"] == 26.66


def test_fully_paid_or_empty_facility_has_nothing_due():
    assert installment_schedule(100, 3, None, 100)["next_due_bdt"] == 0.0
    assert installment_schedule(0, 15, None, 0) == {"rows": [], "next_due_bdt": 0.0, "next_due_at": None}
