"""A signed-in shop's own MFS statement as risk evidence, and the Gemini invoice reader (no network)."""
import json
from datetime import date, timedelta

import pytest

from api.core import perception_sandbox
from api.core.perception_sandbox import InvoiceReaderError, read_invoice_document
from api.core.quote import QuoteError, build_quote, verify_quote
from api.core.risk_engine import evidence_from_statement


def statement(days: int = 60, c_sub: float = 1500.0) -> dict:
    start = date(2026, 9, 1)
    transfers = []
    for d in range(days):
        day = (start + timedelta(days=d)).isoformat()
        for k in range(6):  # six different customers pay every day
            transfers.append({"date": day, "direction": "IN", "amount_bdt": 1200.0 + 37 * ((d * 7 + k) % 11),
                              "counterparty_ref": f"cust-{(d + k) % 23:04d}"})
        transfers.append({"date": day, "direction": "OUT", "amount_bdt": 2100.0 + 13 * (d % 5),
                          "counterparty_ref": "supplier-meghna"})
    return {"shop_ref": "shop-0123456789abcdef", "c_sub_bdt": c_sub, "transfers": transfers}


REQUEST = "Invoice INV-77 from Meghna Group: 20 bags rice. Total 30000 BDT. Repay in 30 days."


def test_statement_becomes_one_cashflow_row_per_day_and_one_edge_per_transfer():
    ev = evidence_from_statement(statement(45))
    assert len(ev["cashflows"]) == 45
    assert len(ev["mfs_graph"]) == 45 * 7
    assert ev["borrower_wallet"] == "shop-0123456789abcdef"
    first = ev["cashflows"][0]
    assert first["net_flow_bdt"] == pytest.approx(first["inflow_bdt"] - first["outflow_bdt"])


def test_short_statement_yields_no_evidence_so_the_quote_fails_closed():
    assert evidence_from_statement(statement(10))["cashflows"] == []
    out = build_quote(REQUEST, "AGT-01", "MEGHNA-01", 30000.0, 30, statement=statement(10))
    assert out["status"] == "INSUFFICIENT_EVIDENCE"
    assert "quote_hash" not in out


def test_quote_uses_the_shop_statement_and_pins_only_its_root():
    s = statement(60)
    out = build_quote(REQUEST, "AGT-01", "MEGHNA-01", 30000.0, 30, statement=s)
    assert out["status"] == "QUOTED", out
    inputs = out["quote"]["inputs"]
    assert inputs["evidence_root"] == out["risk_report"]["data_root_hex"]
    assert "transfers" not in json.dumps(out)  # private rows never go back to the browser
    # The same statement verifies; none, or a different one, does not.
    assert verify_quote(out["quote"], out["quote_hash"], statement=s)["evidence_root"] == inputs["evidence_root"]
    with pytest.raises(QuoteError):
        verify_quote(out["quote"], out["quote_hash"])
    with pytest.raises(QuoteError):
        verify_quote(out["quote"], out["quote_hash"], statement=statement(60, c_sub=1600.0))


def test_shop_dscr_differs_from_the_sandbox_agent():
    shop = build_quote(REQUEST, "AGT-01", "MEGHNA-01", 30000.0, 30, statement=statement(60))
    sandbox = build_quote(REQUEST, "AGT-01", "MEGHNA-01", 30000.0, 30)
    assert shop["quote"]["terms"]["dscr"] != sandbox["quote"]["terms"]["dscr"]
    assert sandbox["quote"]["inputs"]["evidence_root"] is None


def test_invoice_reader_without_a_key_is_unavailable(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "")
    with pytest.raises(InvoiceReaderError) as err:
        read_invoice_document("image/png", b"\x89PNG....")
    assert err.value.code == "INVOICE_READER_UNAVAILABLE" and err.value.status_code == 503


def test_invoice_reader_rejects_other_file_types(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "test-key-0123456789")
    with pytest.raises(InvoiceReaderError) as err:
        read_invoice_document("text/html", b"<html>")
    assert err.value.code == "INVOICE_TYPE_UNSUPPORTED"


class _Resp:
    status_code = 200

    def __init__(self, fields):
        self._fields = fields

    def json(self):
        return {"candidates": [{"content": {"parts": [{"text": json.dumps(self._fields)}]}}]}


def _fake_client(fields, seen):
    class Client:
        def __init__(self, *a, **k):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def post(self, url, json=None, headers=None):
            seen.update(url=url, headers=headers, body=json)
            return _Resp(fields)

    return Client


def test_invoice_reader_cleans_untrusted_fields(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "test-key-0123456789")
    seen: dict = {}
    fields = {"supplier_name": "Meghna Group", "supplier_id": "MEGHNA-01", "invoice_number": "INV-77",
              "invoice_date": "2026-11-30", "total_amount_bdt": "৩০,০০০",
              "line_items": [{"description": "Miniket rice", "quantity": "20 bags", "unit_price_bdt": 1500,
                              "line_total_bdt": 30000}, {"description": ""}],
              "raw_text": "Meghna Group ... Total 30,000"}
    monkeypatch.setattr(perception_sandbox.httpx, "Client", _fake_client(fields, seen))
    out = read_invoice_document("image/png", b"\x89PNG....")
    assert out["supplier_id"] == "MEGHNA-01"
    assert out["total_amount_bdt"] == 30000.0  # Bangla digits as printed, not computed
    assert len(out["line_items"]) == 1
    assert seen["headers"]["x-goog-api-key"] == "test-key-0123456789"  # key in a header, not the URL
    assert "key=" not in seen["url"]


def test_invoice_reader_drops_an_unregistered_supplier_id(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "test-key-0123456789")
    fields = {"supplier_name": "Unknown Traders", "supplier_id": "EVIL-99", "invoice_date": "30/11/2026"}
    monkeypatch.setattr(perception_sandbox.httpx, "Client", _fake_client(fields, {}))
    out = read_invoice_document("application/pdf", b"%PDF-1.4")
    assert out["supplier_id"] is None and out["invoice_date"] is None
