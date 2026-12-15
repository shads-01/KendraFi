"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/Icons";
import type { CustomLoanPayload, UiLang } from "@/data/kendraData";
import { StatusBadge, useGuarantees } from "@/components/GuaranteesScreen";
import RATE_TABLE from "../../docs/superpowers/contracts/rate-table-v1.2.json";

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

interface RequestDoc {
  id: string;
  fileName: string;
}

interface CommunityShop {
  id: string;
  shopName: string;
  ownerName: string;
  shopAddress: string;
  isYou: boolean;
}

const MAX_DOCS = 5;
// ADR-0008: group size comes from the contract pack's rate table.
const { min_guarantors: MIN_GUARANTORS, max_guarantors: MAX_GUARANTORS } = RATE_TABLE.bidding;
const PURPOSE_MIN = 5;
const STATEMENT_HEADER = "date,direction,amount,counterparty";
const TENOR_MIN = 7;
const TENOR_MAX = 90;

const ERRORS: Record<string, [string, string]> = {
  open_request_exists: ["You already have an open request. Finish or cancel it on Peer backing first.", "আপনার একটি অনুরোধ এখনো খোলা। আগে জামিন পাতায় সেটা শেষ বা বাতিল করুন।"],
  NOT_ELIGIBLE: ["The rate engine cannot price this request:", "রেট ইঞ্জিন এই অনুরোধের রেট দিতে পারেনি:"],
  already_pending: ["You already asked one of these shops and they have not answered yet.", "এই দোকানগুলোর একটিকে আগেই বলেছেন, এখনো উত্তর দেয়নি।"],
  guarantor_not_available: ["One of the chosen shops can no longer guarantee.", "বেছে নেওয়া একটি দোকান এখন জামিন দিতে পারবে না।"],
  invalid_guarantors: [`Pick ${MIN_GUARANTORS}–${MAX_GUARANTORS} neighbour shops.`, `${MIN_GUARANTORS}–${MAX_GUARANTORS}টি প্রতিবেশী দোকান বেছে নিন।`],
  rate_engine_unavailable: ["The rate engine is not reachable. Try again.", "রেট ইঞ্জিনে পৌঁছানো যায়নি। আবার চেষ্টা করুন।"],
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
  document_missing: ["Choose a file.", "ফাইল বেছে নিন।"],
  document_too_large: ["Each document must be at most 4 MB.", "প্রতিটি ডকুমেন্ট সর্বোচ্চ ৪ MB।"],
  document_type_not_allowed: ["Upload a JPEG, PNG or PDF.", "JPEG, PNG বা PDF দিন।"],
  document_daily_limit: ["Too many uploads today. Try again tomorrow.", "আজ অনেক আপলোড হয়েছে। কাল আবার চেষ্টা করুন।"],
  too_many_pending: ["At most 4 open guarantee requests.", "একসাথে সর্বোচ্চ ৪টি খোলা অনুরোধ।"],
  invalid_message: ["Say what the money is for first.", "আগে লিখুন টাকা কী কাজে লাগবে।"],
  SHOP_VERIFICATION_PENDING: ["Your shop is still under review.", "আপনার দোকান যাচাই চলছে।"],
  SHOP_VERIFICATION_REJECTED: ["Your shop documents were not accepted.", "আপনার দোকানের ডকুমেন্ট গ্রহণ করা হয়নি।"],
  SHOP_SUSPENDED: ["Your shop is suspended. New loan requests are paused.", "আপনার দোকান স্থগিত। নতুন ঋণের অনুরোধ বন্ধ।"],
  ABOVE_LOAN_CEILING: ["This is above your loan ceiling for this cycle. Repay on time to raise it.", "এই চক্রে আপনার ঋণসীমার চেয়ে বেশি। সময়মতো শোধ করলে সীমা বাড়বে।"],
  LOAN_BLOCKED_AFTER_DEFAULT: ["New loans are blocked after a default.", "খেলাপি হওয়ার পর নতুন ঋণ বন্ধ।"],
  guarantor_not_in_group: ["You are in a group: pick guarantors from your group.", "আপনি একটি দলে আছেন: দলের সদস্যদের মধ্য থেকে জামিনদার বেছে নিন।"],
};

const say = (code: string, bn: boolean) => (ERRORS[code] ? ERRORS[code][bn ? 1 : 0] : code);

const taka = (n: number) => `৳${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

export function ShopLoanRequest({
  lang,
  disabled,
  onRequestQuote,
  onLoanRequestCreated,
}: {
  lang: UiLang;
  disabled: boolean;
  onRequestQuote: (payload: CustomLoanPayload) => void;
  /** ADR-0008: the request went to the neighbours; open its bidding room. */
  onLoanRequestCreated?: (id: string) => void;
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
  const [docs, setDocs] = useState<RequestDoc[]>([]);
  const [docsBusy, setDocsBusy] = useState(false);
  const [docsError, setDocsError] = useState<string | null>(null);
  const docsInput = useRef<HTMLInputElement>(null);

  // 4 · guarantors: neighbour shops of the same community, asked through /api/guarantees
  const [neighbours, setNeighbours] = useState<CommunityShop[] | null>(null);
  const [groupName, setGroupName] = useState<string | null>(null);
  const [ceiling, setCeiling] = useState<{ bdt: number; cycle: number; next: number } | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [askBusy, setAskBusy] = useState(false);
  const [askError, setAskError] = useState<string | null>(null);
  const [askReasons, setAskReasons] = useState<string[]>([]);
  const { lists: guarantees, reload: reloadGuarantees } = useGuarantees();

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
    // ADR-0009: a shop in an ACTIVE group borrows with its group; the engine's loan ceiling is shown by the amount.
    Promise.all([
      fetch("/api/team/community", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch("/api/groups", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]).then(([b, g]) => {
      const shops = Array.isArray(b?.shops) ? (b.shops as CommunityShop[]).filter((x) => !x.isYou) : [];
      const group = g?.group?.status === "ACTIVE" ? (g.group as { name: string; members: { id: string; status: string }[] }) : null;
      setGroupName(group?.name ?? null);
      setCeiling(typeof g?.ceiling?.ceiling_bdt === "number" ? { bdt: g.ceiling.ceiling_bdt, cycle: g.ceiling.cycle, next: g.ceiling.next_if_on_time_bdt } : null);
      setNeighbours(group ? shops.filter((x) => group.members.some((m) => m.id === x.id && m.status === "ACTIVE")) : shops);
    });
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
        // The owner's own amount wins; the invoice total only fills an empty field.
        if (typeof ex?.total_amount_bdt === "number") setAmount((a) => a || String(ex.total_amount_bdt));
      }
    } catch {
      setInvoiceError(t("Upload failed. Check your connection.", "আপলোড হয়নি। সংযোগ দেখুন।"));
    }
    setInvoiceBusy(false);
  };

  const uploadDocs = async (files: File[]) => {
    const room = MAX_DOCS - docs.length;
    if (files.length > room) setDocsError(t(`At most ${MAX_DOCS} documents.`, `সর্বোচ্চ ${MAX_DOCS}টি ডকুমেন্ট।`));
    else setDocsError(null);
    setDocsBusy(true);
    for (const file of files.slice(0, room)) {
      const form = new FormData();
      form.set("document", file);
      try {
        const res = await fetch("/api/shop/documents", { method: "POST", body: form });
        const body = await res.json().catch(() => null);
        if (!res.ok) {
          setDocsError(`${file.name}: ${say(String(body?.error ?? res.status), bn)}`);
          break;
        }
        setDocs((d) => [...d, { id: body.document.id, fileName: body.document.fileName }]);
      } catch {
        setDocsError(t("Upload failed. Check your connection.", "আপলোড হয়নি। সংযোগ দেখুন।"));
        break;
      }
    }
    setDocsBusy(false);
  };

  const amountNum = Number(amount);

  // Latest request per neighbour, so each row shows where that shop stands.
  const latestFor = (shopId: string) => guarantees?.sent.find((g) => g.guarantor.shopId === shopId);
  const togglePick = (id: string) =>
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length < MAX_GUARANTORS ? [...p, id] : p));
  const printedTotal = invoice?.extraction?.total_amount_bdt ?? null;
  const amountError =
    amount === "" ? null
      : !Number.isFinite(amountNum) || amountNum < 1000 || amountNum > 500000
        ? t("Between ৳1,000 and ৳500,000.", "৳১,০০০ থেকে ৳৫,০০,০০০ এর মধ্যে।")
        : printedTotal !== null && amountNum > printedTotal
          ? t("More than the invoice total.", "রসিদের মোটের চেয়ে বেশি।")
          : null;
  const purposeOk = note.trim().length >= PURPOSE_MIN;
  const ready = !!history && !!invoice && !!supplierId && purposeOk && amount !== "" && !amountError && !docsBusy && !disabled;
  const groupOk = picked.length >= MIN_GUARANTORS && picked.length <= MAX_GUARANTORS;

  // ADR-0008: the request goes to the chosen neighbours, who bid share % + rate % under the engine's total rate.
  const sendToNeighbours = async () => {
    if (!ready || !groupOk || !invoice) return;
    setAskBusy(true);
    setAskError(null);
    setAskReasons([]);
    try {
      const res = await fetch("/api/loan-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          invoice_id: invoice.invoiceId,
          supplier_id: supplierId,
          amount_bdt: amountNum,
          tenor_days: tenor,
          note: note.trim(),
          document_ids: docs.map((d) => d.id),
          guarantor_ids: picked,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setAskError(say(String(body?.error ?? res.status), bn));
        if (Array.isArray(body?.reasons)) setAskReasons(body.reasons);
      } else {
        setPicked([]);
        await reloadGuarantees();
        onLoanRequestCreated?.(body.request.id);
      }
    } catch {
      setAskError(t("Could not reach the server.", "সার্ভারে পৌঁছানো যায়নি।"));
    }
    setAskBusy(false);
  };

  const submit = () => {
    if (!ready || !invoice) return;
    onRequestQuote({
      customText: "",
      borrowerAgentId: "AGT-01",
      invoiceId: invoice.invoiceId,
      supplierId,
      amountBdt: amountNum,
      tenorDays: tenor,
      note: note.trim(),
      documentIds: docs.map((d) => d.id),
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

      {/* 2 · The request: what the money is for, how much, how long */}
      <section className="kf-shoploan-step" aria-labelledby="kf-shoploan-terms">
        <div className="kf-shoploan-step-head">
          <span className="kf-shoploan-step-num">2</span>
          <div>
            <h3 id="kf-shoploan-terms" className="kf-shoploan-step-title">{t("Your request", "আপনার অনুরোধ")}</h3>
            <p className="kf-shoploan-step-sub">
              {t("Say what the money is for. Your backers read this; the amount always comes from the box below.",
                "টাকা কী কাজে লাগবে লিখুন। জামিনদাররা এটা পড়বেন; টাকার অঙ্ক সবসময় নিচের ঘর থেকেই নেওয়া হয়।")}
            </p>
          </div>
        </div>
        <label className="kf-shoploan-field">
          <span>{t("What do you need the money for?", "টাকা কী কাজে লাগবে?")}</span>
          <textarea className="kf-custom-input" rows={3} maxLength={300} aria-label="What the money is for"
            placeholder={t("e.g. Restock 20 bags of rice before Eid", "যেমন: ঈদের আগে ২০ বস্তা চাল কিনব")}
            value={note} onChange={(e) => setNote(e.target.value)} />
          <small className="kf-shoploan-muted kf-tabular">{note.length}/300</small>
        </label>
        <div className="kf-shoploan-grid">
          <label className="kf-shoploan-field">
            <span>{t("Amount you need (৳)", "কত টাকা দরকার (৳)")}</span>
            <input type="number" min={1000} max={500000} inputMode="decimal" className="kf-custom-input kf-tabular"
              aria-label="Loan amount" value={amount} onChange={(e) => setAmount(e.target.value)} />
            {amountError && <small className="kf-shoploan-error">{amountError}</small>}
            {ceiling && (
              <small className={Number(amount) > ceiling.bdt ? "kf-shoploan-error" : "kf-shoploan-muted"} data-testid="loan-ceiling">
                {t(`Loan cycle ${ceiling.cycle}: up to ${taka(ceiling.bdt)}. Repay on time and the next ceiling is ${taka(ceiling.next)}.`,
                  `ঋণ চক্র ${ceiling.cycle}: সর্বোচ্চ ${taka(ceiling.bdt)}। সময়মতো শোধ করলে পরের সীমা ${taka(ceiling.next)}।`)}
              </small>
            )}
          </label>
          <label className="kf-shoploan-field">
            <span>{t("Repay in", "শোধের সময়")} <strong className="kf-tabular">{tenor} {t("days", "দিন")}</strong></span>
            <input type="range" min={TENOR_MIN} max={TENOR_MAX} step={1} aria-label="Repayment days"
              value={tenor} onChange={(e) => setTenor(Number(e.target.value))} />
          </label>
        </div>
      </section>

      {/* 3 · Documents: the AI-read supplier invoice, then anything else that supports the request */}
      <section className={`kf-shoploan-step ${invoice ? "is-done" : ""}`} aria-labelledby="kf-shoploan-invoice">
        <div className="kf-shoploan-step-head">
          <span className="kf-shoploan-step-num">{invoice ? <Icon name="check" size={14} /> : "3"}</span>
          <div>
            <h3 id="kf-shoploan-invoice" className="kf-shoploan-step-title">{t("Documents", "ডকুমেন্ট")}</h3>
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

        <div className="kf-shoploan-field">
          <span>{t("Other documents (optional)", "অন্যান্য ডকুমেন্ট (ঐচ্ছিক)")}</span>
          <p className="kf-shoploan-muted">
            {t("Trade licence, past receipts or anything that supports your request. Up to 5 files, JPEG · PNG · PDF · ≤ 4 MB each.",
              "ট্রেড লাইসেন্স, আগের রসিদ বা অনুরোধের পক্ষে যেকোনো কাগজ। সর্বোচ্চ ৫টি ফাইল, JPEG · PNG · PDF · প্রতিটি ≤ ৪ MB।")}
          </p>
          {docs.length > 0 && (
            <ul className="kf-shoploan-docs" data-testid="request-documents">
              {docs.map((d) => (
                <li key={d.id}>
                  <span>{d.fileName}</span>
                  <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" aria-label={`Remove ${d.fileName}`}
                    onClick={() => setDocs((all) => all.filter((x) => x.id !== d.id))}>
                    {t("Remove", "সরান")}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="kf-shoploan-actions">
            <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" disabled={docsBusy || disabled || docs.length >= MAX_DOCS}
              onClick={() => docsInput.current?.click()}>
              <Icon name="fileText" size={15} />
              <span>{docsBusy ? t("Uploading…", "আপলোড হচ্ছে…") : t("Add documents", "ডকুমেন্ট যোগ করুন")}</span>
            </button>
          </div>
          <input ref={docsInput} type="file" hidden multiple aria-label="Other documents" accept="image/jpeg,image/png,application/pdf"
            onChange={(e) => { const f = Array.from(e.target.files ?? []); e.target.value = ""; if (f.length) void uploadDocs(f); }} />
          {docsError && <p className="kf-shoploan-error" role="alert">{docsError}</p>}
        </div>
      </section>

      {/* 4 · Guarantors: ask neighbour shops to back this loan */}
      <section className="kf-shoploan-step" aria-labelledby="kf-shoploan-guarantors">
        <div className="kf-shoploan-step-head">
          <span className="kf-shoploan-step-num">4</span>
          <div>
            <h3 id="kf-shoploan-guarantors" className="kf-shoploan-step-title">{t("Ask neighbours to guarantee", "প্রতিবেশীদের কাছে জামিন চান")}</h3>
            <p className="kf-shoploan-step-sub">
              {t(`Pick ${MIN_GUARANTORS}–${MAX_GUARANTORS} shops from your community. Those who agree bid how much of the amount they will guarantee and the rate they want; a rule-based engine sets the total rate their bids must fit under.`,
                `আপনার কমিউনিটির ${MIN_GUARANTORS}–${MAX_GUARANTORS}টি দোকান বেছে নিন। যাঁরা রাজি হবেন তাঁরা কত অংশের জামিন দেবেন আর কত রেট চান তা দর দেবেন; নিয়মভিত্তিক ইঞ্জিন মোট রেট ঠিক করে, দর তার মধ্যে থাকতে হবে।`)}
            </p>
          </div>
        </div>

        {groupName && (
          <p className="kf-shoploan-muted" data-testid="group-guarantors-note">
            {t(`You are in the group "${groupName}": your guarantors come from your group.`, `আপনি "${groupName}" দলে আছেন: জামিনদার হবেন দলের সদস্যরা।`)}
          </p>
        )}
        {neighbours === null ? (
          <p className="kf-shoploan-muted">{t("Loading shops…", "দোকান লোড হচ্ছে…")}</p>
        ) : neighbours.length === 0 ? (
          <p className="kf-shoploan-muted">{t("No other shops in your community yet.", "আপনার কমিউনিটিতে এখনো অন্য দোকান নেই।")}</p>
        ) : (
          <ul className="kf-guarantor-picker" data-testid="guarantor-picker">
            {neighbours.map((n) => {
              const latest = latestFor(n.id);
              const open = latest?.status === "PENDING";
              const checked = picked.includes(n.id);
              return (
                <li key={n.id} className={checked ? "is-picked" : ""}>
                  <label>
                    <input type="checkbox" checked={checked} disabled={open || (!checked && picked.length >= MAX_GUARANTORS) || askBusy}
                      onChange={() => togglePick(n.id)} aria-label={`Ask ${n.shopName}`} />
                    <span className="kf-guarantor-who">
                      <strong>{n.shopName}</strong>
                      <small>{n.ownerName} · {n.shopAddress}</small>
                    </span>
                  </label>
                  {latest && <StatusBadge status={latest.status} bn={bn} />}
                </li>
              );
            })}
          </ul>
        )}

        {askError && (
          <div className="kf-shoploan-error" role="alert">
            {askError}
            {askReasons.length > 0 && <ul>{askReasons.map((r) => <li key={r}>{r}</li>)}</ul>}
          </div>
        )}
        <p className="kf-shoploan-muted kf-tabular" role="status">
          {t(`${picked.length} of ${MIN_GUARANTORS}–${MAX_GUARANTORS} chosen`, `${MIN_GUARANTORS}–${MAX_GUARANTORS}টির মধ্যে ${picked.length}টি বেছে নেওয়া হয়েছে`)}
        </p>
      </section>

      <div className="kf-shoploan-actions">
        {!history && history !== undefined && (
          <span className="kf-shoploan-muted">{t("Add your sales history first.", "আগে বিক্রির হিসাব দিন।")}</span>
        )}
        <button type="button" className="kf-btn kf-btn--secondary" disabled={!ready} onClick={submit}
          title={t("The AI backers quote at once (guided protocol)", "AI জামিনদাররা সাথে সাথে কোট দেয়")}>
          <Icon name="bolt" size={16} />
          <span>{disabled ? t("Checking…", "যাচাই হচ্ছে…") : t("Instant AI quote", "তাৎক্ষণিক AI কোট")}</span>
        </button>
        <button type="button" className="kf-btn kf-btn--primary" disabled={!ready || !groupOk || askBusy}
          onClick={() => void sendToNeighbours()} data-testid="send-to-neighbours">
          <Icon name="users" size={16} />
          <span>
            {askBusy
              ? t("Sending…", "পাঠানো হচ্ছে…")
              : picked.length
                ? t(`Send to ${picked.length} neighbours for bidding`, `${picked.length}টি প্রতিবেশীর কাছে দরের জন্য পাঠান`)
                : t("Send to neighbours for bidding", "প্রতিবেশীদের কাছে দরের জন্য পাঠান")}
          </span>
        </button>
      </div>
    </div>
  );
}
