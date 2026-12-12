"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/Icons";
import type { CustomLoanPayload, UiLang } from "@/data/kendraData";

interface SalesHistory {
  fileName: string;
  rowCount: number;
  firstDate: string;
  lastDate: string;
  cSubBdt: number;
  uploadedAt: string;
}

interface Supplier {
  supplier_id: string;
  name: string;
}

interface Extraction {
  supplier_name?: string | null;
  supplier_id?: string | null;
  invoice_number?: string | null;
  invoice_date?: string | null;
  total_amount_bdt?: number | null;
  line_items?: { description: string; quantity?: string | null; line_total_bdt?: number | null }[];
}

interface UploadedInvoice {
  invoiceId: string;
  fileName: string;
  reader: "GEMINI_2_5_FLASH" | "MANUAL";
  readerError: string | null;
  extraction: Extraction | null;
}

const STATEMENT_HEADER = "date,direction,amount,counterparty";
const TENOR_MIN = 7;
const TENOR_MAX = 90;

const ERRORS: Record<string, [string, string]> = {
  statement_missing: ["Choose your statement file.", "স্টেটমেন্ট ফাইল বেছে নিন।"],
  statement_too_large: ["The file is larger than 2 MB.", "ফাইলটি ২ MB-এর বেশি।"],
  statement_not_text: ["Save the statement as a CSV text file.", "স্টেটমেন্টটি CSV ফাইল হিসেবে সেভ করুন।"],
  statement_empty: ["The statement has no rows.", "স্টেটমেন্টে কোনো লেনদেন নেই।"],
  statement_header_missing: [`The first line must be: ${STATEMENT_HEADER}`, `প্রথম লাইন হবে: ${STATEMENT_HEADER}`],
  statement_too_many_rows: ["At most 20,000 rows.", "সর্বোচ্চ ২০,০০০ সারি।"],
  statement_too_short: ["Upload at least 30 days of transactions.", "কমপক্ষে ৩০ দিনের লেনদেন দিন।"],
  statement_too_long: ["Upload at most 180 days.", "সর্বোচ্চ ১৮০ দিনের লেনদেন দিন।"],
  statement_future_date: ["The statement has a date in the future.", "স্টেটমেন্টে ভবিষ্যতের তারিখ আছে।"],
  bad_date: ["Unreadable date", "তারিখ পড়া যায়নি"],
  bad_direction: ["Direction must be IN or OUT", "ধরন IN বা OUT হতে হবে"],
  bad_amount: ["Unreadable amount", "টাকার অঙ্ক পড়া যায়নি"],
  bad_counterparty: ["Missing counterparty", "লেনদেনের পক্ষ নেই"],
  invalid_household_cost: ["Enter your daily household cost in taka.", "দৈনিক সংসার খরচ টাকায় লিখুন।"],
  invoice_missing: ["Choose an invoice photo or PDF.", "রসিদের ছবি বা PDF বেছে নিন।"],
  invoice_too_large: ["The invoice must be at most 4 MB.", "রসিদ সর্বোচ্চ ৪ MB হতে পারে।"],
  invoice_type_not_allowed: ["Upload a JPEG, PNG, WebP or PDF.", "JPEG, PNG, WebP বা PDF দিন।"],
  SHOP_VERIFICATION_PENDING: ["Your shop is still under review.", "আপনার দোকান যাচাই চলছে।"],
};

const say = (code: string, bn: boolean) => (ERRORS[code] ? ERRORS[code][bn ? 1 : 0] : code);

const taka = (n: number) => `৳${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

export function ShopLoanRequest({
  lang,
  disabled,
  onRequestQuote,
}: {
  lang: UiLang;
  disabled: boolean;
  onRequestQuote: (payload: CustomLoanPayload) => void;
}) {
  const bn = lang === "bn";
  const t = (en: string, bnText: string) => (bn ? bnText : en);

  const [history, setHistory] = useState<SalesHistory | null | undefined>(undefined);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [readerOn, setReaderOn] = useState<boolean | null>(null);

  const [statementFile, setStatementFile] = useState<File | null>(null);
  const [householdCost, setHouseholdCost] = useState("");
  const [historyBusy, setHistoryBusy] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [replaceHistory, setReplaceHistory] = useState(false);

  const [invoice, setInvoice] = useState<UploadedInvoice | null>(null);
  const [invoiceBusy, setInvoiceBusy] = useState(false);
  const [invoiceError, setInvoiceError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const invoiceInput = useRef<HTMLInputElement>(null);

  const [supplierId, setSupplierId] = useState("");
  const [amount, setAmount] = useState("");
  const [tenor, setTenor] = useState(30);
  const [note, setNote] = useState("");

  useEffect(() => {
    fetch("/api/shop/sales-history", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => setHistory(b?.history ?? null))
      .catch(() => setHistory(null));
    fetch("/api/shop/suppliers", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => {
        setSuppliers(Array.isArray(b?.suppliers) ? b.suppliers : []);
        setReaderOn(b ? b.invoice_reader === "GEMINI_2_5_FLASH" : null);
      })
      .catch(() => setSuppliers([]));
  }, []);

  const uploadHistory = async () => {
    if (!statementFile) return setHistoryError("statement_missing");
    setHistoryBusy(true);
    setHistoryError(null);
    const form = new FormData();
    form.set("statement", statementFile);
    form.set("c_sub_bdt", householdCost);
    try {
      const res = await fetch("/api/shop/sales-history", { method: "POST", body: form });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        const msg = say(String(body?.error ?? res.status), bn);
        setHistoryError(body?.line ? `${msg} (${t("line", "লাইন")} ${body.line})` : msg);
      } else {
        setHistory(body.history);
        setReplaceHistory(false);
        setStatementFile(null);
      }
    } catch {
      setHistoryError(t("Upload failed. Check your connection.", "আপলোড হয়নি। সংযোগ দেখুন।"));
    }
    setHistoryBusy(false);
  };

  const uploadInvoice = async (file: File) => {
    setInvoiceBusy(true);
    setInvoiceError(null);
    const form = new FormData();
    form.set("invoice", file);
    try {
      const res = await fetch("/api/shop/invoice", { method: "POST", body: form });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setInvoiceError(say(String(body?.error ?? res.status), bn));
      } else {
        const ex: Extraction | null = body.extraction;
        setInvoice({ invoiceId: body.invoiceId, fileName: file.name, reader: body.reader, readerError: body.readerError, extraction: ex });
        setSupplierId(ex?.supplier_id ?? "");
        setAmount(typeof ex?.total_amount_bdt === "number" ? String(ex.total_amount_bdt) : "");
      }
    } catch {
      setInvoiceError(t("Upload failed. Check your connection.", "আপলোড হয়নি। সংযোগ দেখুন।"));
    }
    setInvoiceBusy(false);
  };

  const amountNum = Number(amount);
  const printedTotal = invoice?.extraction?.total_amount_bdt ?? null;
  const amountError =
    amount === "" ? null
      : !Number.isFinite(amountNum) || amountNum < 1000 || amountNum > 500000
        ? t("Between ৳1,000 and ৳500,000.", "৳১,০০০ থেকে ৳৫,০০,০০০ এর মধ্যে।")
        : printedTotal !== null && amountNum > printedTotal
          ? t("More than the invoice total.", "রসিদের মোটের চেয়ে বেশি।")
          : null;
  const ready = !!history && !!invoice && !!supplierId && amount !== "" && !amountError && !disabled;

  const submit = () => {
    if (!ready || !invoice) return;
    onRequestQuote({
      customText: "",
      borrowerAgentId: "AGT-01",
      invoiceId: invoice.invoiceId,
      supplierId,
      amountBdt: amountNum,
      tenorDays: tenor,
      note: note.trim() || undefined,
    });
  };

  const templateHref = `data:text/csv;charset=utf-8,${encodeURIComponent(STATEMENT_HEADER + "\n")}`;
  const showHistoryForm = history === null || replaceHistory;

  return (
    <div className="kf-shoploan" aria-label="Request a loan for your shop">
      {/* 1 · Sales history */}
      <section className={`kf-shoploan-step ${history ? "is-done" : ""}`} aria-labelledby="kf-shoploan-history">
        <div className="kf-shoploan-step-head">
          <span className="kf-shoploan-step-num">{history ? <Icon name="check" size={14} /> : "1"}</span>
          <div>
            <h3 id="kf-shoploan-history" className="kf-shoploan-step-title">{t("Your sales history", "আপনার বিক্রির হিসাব")}</h3>
            <p className="kf-shoploan-step-sub">
              {t("30–180 days of your bKash / Nagad statement. It decides how much you can safely repay.",
                "৩০–১৮০ দিনের বিকাশ / নগদ স্টেটমেন্ট। এটা দেখেই ঠিক হয় কত টাকা নিরাপদে শোধ করতে পারবেন।")}
            </p>
          </div>
        </div>

        {history === undefined && <p className="kf-shoploan-muted">{t("Loading…", "লোড হচ্ছে…")}</p>}

        {history && !replaceHistory && (
          <div className="kf-shoploan-summary" data-testid="sales-history-summary">
            <div><span>{t("Period", "সময়কাল")}</span><strong className="kf-tabular kf-shoploan-range"><span>{history.firstDate}</span> – <span>{history.lastDate}</span></strong></div>
            <div><span>{t("Transactions", "লেনদেন")}</span><strong className="kf-tabular">{history.rowCount.toLocaleString("en-US")}</strong></div>
            <div><span>{t("Daily household cost", "দৈনিক সংসার খরচ")}</span><strong className="kf-tabular">{taka(history.cSubBdt)}</strong></div>
            <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" onClick={() => setReplaceHistory(true)}>
              {t("Upload newer statement", "নতুন স্টেটমেন্ট দিন")}
            </button>
          </div>
        )}

        {showHistoryForm && (
          <div className="kf-shoploan-form">
            <label className="kf-shoploan-field">
              <span>{t("Statement (CSV)", "স্টেটমেন্ট (CSV)")}</span>
              <input type="file" accept=".csv,text/csv" aria-label="Statement CSV"
                onChange={(e) => setStatementFile(e.target.files?.[0] ?? null)} />
            </label>
            <label className="kf-shoploan-field">
              <span>{t("Daily household cost (৳)", "দৈনিক সংসার খরচ (৳)")}</span>
              <input type="number" min={0} inputMode="decimal" className="kf-custom-input" aria-label="Daily household cost"
                value={householdCost} onChange={(e) => setHouseholdCost(e.target.value)} />
            </label>
            <p className="kf-shoploan-muted">
              {t("Columns:", "কলাম:")} <code>{STATEMENT_HEADER}</code> ·{" "}
              <a href={templateHref} download="kendrafi-statement-template.csv">{t("Blank template", "ফাঁকা টেমপ্লেট")}</a>
            </p>
            {historyError && <p className="kf-shoploan-error" role="alert">{historyError}</p>}
            <div className="kf-shoploan-actions">
              {replaceHistory && (
                <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" onClick={() => setReplaceHistory(false)}>
                  {t("Cancel", "বাতিল")}
                </button>
              )}
              <button type="button" className="kf-btn kf-btn--primary kf-btn--sm" disabled={historyBusy || householdCost === ""}
                onClick={uploadHistory}>
                <Icon name="ledger" size={15} />
                <span>{historyBusy ? t("Checking…", "যাচাই হচ্ছে…") : t("Save sales history", "হিসাব সংরক্ষণ করুন")}</span>
              </button>
            </div>
          </div>
        )}
      </section>

      {/* 2 · Supplier invoice */}
      <section className={`kf-shoploan-step ${invoice ? "is-done" : ""}`} aria-labelledby="kf-shoploan-invoice">
        <div className="kf-shoploan-step-head">
          <span className="kf-shoploan-step-num">{invoice ? <Icon name="check" size={14} /> : "2"}</span>
          <div>
            <h3 id="kf-shoploan-invoice" className="kf-shoploan-step-title">{t("Supplier invoice", "পাইকারের রসিদ")}</h3>
            <p className="kf-shoploan-step-sub">
              {readerOn === false
                ? t("Upload the invoice; the AI reader is off on this server, so you type the details.",
                  "রসিদ দিন; এই সার্ভারে AI রিডার বন্ধ, তাই তথ্য নিজে লিখুন।")
                : t("Upload a photo or PDF. AI reads it; you check every field before anything is signed.",
                  "ছবি বা PDF দিন। AI পড়বে; সই করার আগে আপনি প্রতিটি তথ্য যাচাই করবেন।")}
            </p>
          </div>
        </div>

        <button
          type="button"
          className={`kf-shoploan-drop ${dragging ? "is-dragging" : ""} ${invoice ? "has-file" : ""}`}
          disabled={invoiceBusy || disabled}
          onClick={() => invoiceInput.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            const f = e.dataTransfer.files?.[0];
            if (f) void uploadInvoice(f);
          }}
        >
          <Icon name={invoiceBusy ? "scan" : invoice ? "receipt" : "box"} size={22} />
          <span>
            {invoiceBusy
              ? t("Reading your invoice…", "রসিদ পড়া হচ্ছে…")
              : invoice
                ? `${invoice.fileName} · ${t("replace", "বদলান")}`
                : t("Drop the invoice here or choose a file", "রসিদ এখানে ছাড়ুন বা ফাইল বেছে নিন")}
          </span>
          <small>JPEG · PNG · WebP · PDF · ≤ 4 MB</small>
        </button>
        <input ref={invoiceInput} type="file" hidden aria-label="Invoice file" accept="image/jpeg,image/png,image/webp,application/pdf"
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void uploadInvoice(f); }} />
        {invoiceError && <p className="kf-shoploan-error" role="alert">{invoiceError}</p>}

        {invoice && (
          <div className="kf-shoploan-invoice" data-testid="invoice-fields">
            <span className={`kf-badge ${invoice.reader === "GEMINI_2_5_FLASH" ? "kf-badge--info" : "kf-badge--neutral"}`}>
              {invoice.reader === "GEMINI_2_5_FLASH"
                ? t("Read by Gemini 2.5 Flash · check every field", "Gemini 2.5 Flash পড়েছে · প্রতিটি তথ্য যাচাই করুন")
                : t("Not read by AI · enter the details", "AI পড়েনি · তথ্য লিখুন")}
            </span>
            {invoice.extraction && (
              <dl className="kf-shoploan-summary">
                <div><span>{t("Seller on invoice", "রসিদের বিক্রেতা")}</span><strong>{invoice.extraction.supplier_name ?? "—"}</strong></div>
                <div><span>{t("Invoice no.", "রসিদ নং")}</span><strong className="kf-tabular">{invoice.extraction.invoice_number ?? "—"}</strong></div>
                <div><span>{t("Date", "তারিখ")}</span><strong className="kf-tabular">{invoice.extraction.invoice_date ?? "—"}</strong></div>
                <div><span>{t("Printed total", "ছাপা মোট")}</span><strong className="kf-tabular">{printedTotal !== null ? taka(printedTotal) : "—"}</strong></div>
              </dl>
            )}
            {!!invoice.extraction?.line_items?.length && (
              <ul className="kf-shoploan-items">
                {invoice.extraction.line_items.map((item, i) => (
                  <li key={i}>
                    <span>{item.description}{item.quantity ? ` · ${item.quantity}` : ""}</span>
                    <span className="kf-tabular">{typeof item.line_total_bdt === "number" ? taka(item.line_total_bdt) : ""}</span>
                  </li>
                ))}
              </ul>
            )}
            <label className="kf-shoploan-field">
              <span>{t("Pay this registered supplier", "এই নিবন্ধিত পাইকারকে পরিশোধ")}</span>
              <select className="kf-custom-input" aria-label="Supplier" value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
                <option value="">{t("Choose the supplier on the invoice", "রসিদের পাইকার বেছে নিন")}</option>
                {suppliers.map((s) => <option key={s.supplier_id} value={s.supplier_id}>{s.name} · {s.supplier_id}</option>)}
              </select>
            </label>
            {invoice.extraction && !invoice.extraction.supplier_id && (
              <p className="kf-shoploan-muted">
                {t("The seller did not match a KYB-registered supplier. Loans pay registered suppliers only.",
                  "বিক্রেতা নিবন্ধিত পাইকারের সাথে মেলেনি। ঋণ শুধু নিবন্ধিত পাইকারকে পরিশোধ হয়।")}
              </p>
            )}
          </div>
        )}
      </section>

      {/* 3 · Terms */}
      <section className="kf-shoploan-step" aria-labelledby="kf-shoploan-terms">
        <div className="kf-shoploan-step-head">
          <span className="kf-shoploan-step-num">3</span>
          <div>
            <h3 id="kf-shoploan-terms" className="kf-shoploan-step-title">{t("Loan terms", "ঋণের শর্ত")}</h3>
            <p className="kf-shoploan-step-sub">
              {t("The quote shows the exact repayment from your own sales. Nothing is signed until you hold to sign.",
                "কোটে আপনার নিজের বিক্রি থেকে ঠিক কত শোধ করতে হবে দেখাবে। চেপে ধরে সই না করা পর্যন্ত কিছুই হবে না।")}
            </p>
          </div>
        </div>
        <div className="kf-shoploan-grid">
          <label className="kf-shoploan-field">
            <span>{t("Amount (৳)", "পরিমাণ (৳)")}</span>
            <input type="number" min={1000} max={500000} inputMode="decimal" className="kf-custom-input kf-tabular"
              aria-label="Loan amount" value={amount} onChange={(e) => setAmount(e.target.value)} />
            {amountError && <small className="kf-shoploan-error">{amountError}</small>}
          </label>
          <label className="kf-shoploan-field">
            <span>{t("Repay in", "শোধের সময়")} <strong className="kf-tabular">{tenor} {t("days", "দিন")}</strong></span>
            <input type="range" min={TENOR_MIN} max={TENOR_MAX} step={1} aria-label="Repayment days"
              value={tenor} onChange={(e) => setTenor(Number(e.target.value))} />
          </label>
        </div>
        <label className="kf-shoploan-field">
          <span>{t("Note for your backers (optional)", "জামিনদারদের জন্য নোট (ঐচ্ছিক)")}</span>
          <textarea className="kf-custom-input" rows={2} maxLength={300} aria-label="Note for backers"
            value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        <div className="kf-shoploan-actions">
          {!history && history !== undefined && (
            <span className="kf-shoploan-muted">{t("Add your sales history first.", "আগে বিক্রির হিসাব দিন।")}</span>
          )}
          <button type="button" className="kf-btn kf-btn--primary" disabled={!ready} onClick={submit}>
            <Icon name="arrowRight" size={16} />
            <span>{disabled ? t("Checking…", "যাচাই হচ্ছে…") : t("Get my quote", "আমার কোট দেখুন")}</span>
          </button>
        </div>
      </section>
    </div>
  );
}
