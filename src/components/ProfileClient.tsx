"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@/components/Icons";
import { download, taka } from "@/components/PeerSettlement";

// The signed-in shop's own profile: a 3D wallet card (test ledger), money moves, history, profile edits, password,
// and KYB document re-uploads. Every amount shown comes from the server; nothing is computed here but display.

type Lang = "en" | "bn";
type Tab = "wallet" | "profile" | "security" | "documents";
type Action = "topup" | "cashout" | "transfer";
type Channel = "BKASH" | "NAGAD" | "ROCKET" | "UPAY";

type Entry = {
  id: string;
  kind: "TOPUP" | "CASHOUT" | "TRANSFER_IN" | "TRANSFER_OUT" | "LOAN_IN" | "SUPPLIER_OUT" | "REPAY_OUT" | "FEE_IN" | "GUARANTEE_CALL" | "FINE_OUT" | "FINE_IN" | "SAVINGS_OUT" | "SAVINGS_IN" | "FUND_REPAY_OUT";
  direction: "IN" | "OUT";
  amountBdt: number;
  balanceAfterBdt: number;
  channel: Channel | null;
  msisdn: string | null;
  counterparty: string | null;
  loanRequestId: string | null;
  reference: string;
  note: string | null;
  createdAt: string;
};
type WalletData = {
  hasShop: boolean;
  wallet?: { cardNumber: string; balanceBdt: number; openedAt: string; mode: string };
  totals?: { inBdt: number; outBdt: number; count: number };
  entries?: Entry[];
  nextCursor?: string | null;
  rules?: { channels: Channel[]; minTxBdt: number; maxTxBdt: number };
};
type Doc = {
  kind: "TRADE_LICENCE" | "NID_FRONT" | "NID_BACK";
  uploaded: boolean;
  status: "PENDING_REVIEW" | "VERIFIED" | "REJECTED" | null;
  fileName?: string | null;
  mimeType?: string;
  sizeBytes?: number;
  uploadedAt?: string;
  reviewNote?: string | null;
};
type ProfileData = {
  account: { email: string; name: string | null; role: string; organization: string };
  canEditShop: boolean;
  shop: {
    fullName: string; dateOfBirth: string; shopName: string; community: string; shopAddress: string; mfsNumber: string;
    nidMasked: string; tradeLicenceNumber: string; status: string; reviewNote: string | null; createdAt: string;
  } | null;
  documents: Doc[];
  communities: { id: string; en: string; bn: string }[];
};

const CHANNEL: Record<Channel, { name: string; bn: string; color: string }> = {
  BKASH: { name: "bKash", bn: "বিকাশ", color: "#E2136E" },
  NAGAD: { name: "Nagad", bn: "নগদ", color: "#F6921E" },
  ROCKET: { name: "Rocket", bn: "রকেট", color: "#8C3494" },
  UPAY: { name: "Upay", bn: "উপায়", color: "#1F64AE" },
};

const DOC_NAME: Record<Doc["kind"], { en: string; bn: string }> = {
  TRADE_LICENCE: { en: "Trade licence", bn: "ট্রেড লাইসেন্স" },
  NID_FRONT: { en: "NID — front", bn: "এনআইডি — সামনে" },
  NID_BACK: { en: "NID — back", bn: "এনআইডি — পেছনে" },
};

const ERR: Record<string, { en: string; bn: string }> = {
  invalid_amount: { en: "Enter an amount between the limits, up to 2 decimals.", bn: "সীমার মধ্যে টাকার পরিমাণ লিখুন (২ দশমিক পর্যন্ত)।" },
  invalid_msisdn: { en: "Enter a valid 11-digit mobile number (01XXXXXXXXX).", bn: "সঠিক ১১ সংখ্যার মোবাইল নম্বর দিন (01XXXXXXXXX)।" },
  invalid_channel: { en: "Choose a payment service.", bn: "একটি পেমেন্ট সার্ভিস বেছে নিন।" },
  insufficient_balance: { en: "Your wallet balance is too low for this.", bn: "ওয়ালেটে যথেষ্ট টাকা নেই।" },
  invalid_recipient: { en: "Enter a 16-digit wallet number or an email address.", bn: "১৬ সংখ্যার ওয়ালেট নম্বর বা ইমেইল দিন।" },
  recipient_not_found: { en: "No verified shop has that wallet number or email.", bn: "এই ওয়ালেট নম্বর বা ইমেইলে কোনো যাচাইকৃত দোকান নেই।" },
  self_transfer: { en: "You cannot send money to your own wallet.", bn: "নিজের ওয়ালেটে টাকা পাঠানো যায় না।" },
  SHOP_VERIFICATION_PENDING: { en: "Your shop must be verified to move money.", bn: "টাকা লেনদেনের জন্য দোকান যাচাইকৃত হতে হবে।" },
  SHOP_VERIFICATION_REJECTED: { en: "Your shop documents were not accepted. Money moves are closed.", bn: "দোকানের ডকুমেন্ট গ্রহণ করা হয়নি। টাকা লেনদেন বন্ধ।" },
  SHOP_SUSPENDED: { en: "Your shop is suspended. New commitments are paused; repayments continue.", bn: "দোকান স্থগিত। নতুন দায় বন্ধ; কিস্তি পরিশোধ চলবে।" },
  forbidden: { en: "Your role cannot do this. Ask the shop owner.", bn: "আপনার ভূমিকায় এটি করা যায় না। দোকানের মালিককে বলুন।" },
  unauthenticated: { en: "Your session has ended — please sign in again.", bn: "আপনার সেশন শেষ হয়েছে — আবার সাইন ইন করুন।" },
  wrong_current_password: { en: "The current password is not right.", bn: "বর্তমান পাসওয়ার্ড সঠিক নয়।" },
  weak_password: { en: "Use 8–72 characters, mixing letters and numbers.", bn: "৮–৭২ অক্ষর দিন, অক্ষর ও সংখ্যা মিলিয়ে।" },
  same_password: { en: "The new password must be different.", bn: "নতুন পাসওয়ার্ড আগেরটি থেকে আলাদা হতে হবে।" },
  update_failed: { en: "The password could not be changed. Try again.", bn: "পাসওয়ার্ড বদলানো যায়নি। আবার চেষ্টা করুন।" },
  document_too_large: { en: "The file is larger than 5 MB.", bn: "ফাইলটি ৫ এমবির বেশি।" },
  document_type_not_allowed: { en: "Upload a JPG, PNG or PDF.", bn: "JPG, PNG বা PDF দিন।" },
  document_missing: { en: "Choose a file first.", bn: "আগে একটি ফাইল বেছে নিন।" },
  invalid_name: { en: "Name must be 2–80 characters.", bn: "নাম ২–৮০ অক্ষরের হতে হবে।" },
  invalid_shop_name: { en: "Shop name must be 2–100 characters.", bn: "দোকানের নাম ২–১০০ অক্ষরের হতে হবে।" },
  invalid_shop_address: { en: "Address must be 2–120 characters.", bn: "ঠিকানা ২–১২০ অক্ষরের হতে হবে।" },
  invalid_mfs_number: { en: "Enter a valid 11-digit mobile number.", bn: "সঠিক ১১ সংখ্যার মোবাইল নম্বর দিন।" },
  network: { en: "Could not reach the server. Check your connection.", bn: "সার্ভারে পৌঁছানো যায়নি। সংযোগ দেখুন।" },
};
const errText = (code: string, bn: boolean) => (ERR[code] ? (bn ? ERR[code].bn : ERR[code].en) : bn ? `কিছু একটা ভুল হয়েছে (${code})।` : `Something went wrong (${code}).`);

async function call(url: string, init?: RequestInit) {
  try {
    const res = await fetch(url, { cache: "no-store", ...init });
    const json = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, json };
  } catch {
    return { ok: false, status: 0, json: { error: "network" } };
  }
}
const postJson = (url: string, body: unknown, method = "POST") =>
  call(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

const groups = (n: string) => n.replace(/(\d{4})(?=\d)/g, "$1 ");
function initials(name: string | null | undefined, email: string) {
  const parts = ((name ?? "").trim() || email.split("@")[0]).split(/[\s._-]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}
const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `k-${Date.now()}-${Math.random().toString(36).slice(2)}`);

// ---------------------------------------------------------------- 3D card

function WalletCard3D({ w, holder, shopName, verified, bn }: {
  w: NonNullable<WalletData["wallet"]>; holder: string; shopName: string; verified: boolean; bn: boolean;
}) {
  const t = (en: string, b: string) => (bn ? b : en);
  const ref = useRef<HTMLDivElement>(null);
  const [flipped, setFlipped] = useState(false);
  const frame = useRef(0);

  const onMove = (e: React.PointerEvent) => {
    const el = ref.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const r = el.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      el.style.setProperty("--rx", `${(0.5 - y) * 18}deg`);
      el.style.setProperty("--ry", `${(x - 0.5) * 22}deg`);
      el.style.setProperty("--gx", `${x * 100}%`);
      el.style.setProperty("--gy", `${y * 100}%`);
    });
  };
  const onLeave = () => {
    cancelAnimationFrame(frame.current);
    ref.current?.style.setProperty("--rx", "0deg");
    ref.current?.style.setProperty("--ry", "0deg");
  };

  return (
    <div className="kf-pf-stage" onPointerMove={onMove} onPointerLeave={onLeave}>
      <div className="kf-pf-orbit" aria-hidden="true">
        {Array.from({ length: 8 }, (_, i) => <span key={i} style={{ "--i": i } as React.CSSProperties}>৳</span>)}
      </div>
      <div
        ref={ref}
        className={`kf-pf-card${flipped ? " is-flipped" : ""}`}
        role="button"
        tabIndex={0}
        aria-pressed={flipped}
        aria-label={t("Wallet card — press to flip", "ওয়ালেট কার্ড — উল্টাতে চাপুন")}
        onClick={() => setFlipped((f) => !f)}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), setFlipped((f) => !f))}
        data-testid="wallet-card"
      >
        <div className="kf-pf-card-inner">
          <div className="kf-pf-face kf-pf-front">
            <span className="kf-pf-glare" aria-hidden="true" />
            <div className="kf-pf-row">
              <span className="kf-pf-brand">Kendra<b>Fi</b> <small>{t("Wallet", "ওয়ালেট")}</small></span>
              <span className="kf-pf-test">{t("TEST LEDGER", "টেস্ট লেজার")}</span>
            </div>
            <div className="kf-pf-chip" aria-hidden="true"><i /><i /><i /></div>
            <div className="kf-pf-balance">
              <small>{t("Balance", "ব্যালেন্স")}</small>
              <strong className="kf-tabular" data-testid="wallet-balance">{taka(w.balanceBdt)}</strong>
            </div>
            <div className="kf-pf-number kf-tabular">•••• •••• •••• {w.cardNumber.slice(-4)}</div>
            <div className="kf-pf-row kf-pf-foot">
              <span><small>{t("Holder", "ধারক")}</small>{holder}</span>
              {verified && <span className="kf-pf-verified"><Icon name="check" size={12} />{t("Verified", "যাচাইকৃত")}</span>}
            </div>
          </div>
          <div className="kf-pf-face kf-pf-rear">
            <span className="kf-pf-stripe" aria-hidden="true" />
            <dl>
              <div><dt>{t("Wallet number", "ওয়ালেট নম্বর")}</dt><dd className="kf-tabular">{groups(w.cardNumber)}</dd></div>
              <div><dt>{t("Shop", "দোকান")}</dt><dd>{shopName}</dd></div>
              <div><dt>{t("Opened", "চালু")}</dt><dd className="kf-tabular">{new Date(w.openedAt).toLocaleDateString(bn ? "bn-BD" : "en-GB")}</dd></div>
            </dl>
            <p>{t("Share this number to receive money from another shop. Test ledger — no real money moves.", "অন্য দোকান থেকে টাকা পেতে এই নম্বর দিন। টেস্ট লেজার — আসল টাকা লেনদেন হয় না।")}</p>
          </div>
        </div>
      </div>
      <p className="kf-pf-hint">{t("Move the pointer to tilt · press to flip", "পয়েন্টার নাড়ুন কাত করতে · চাপুন উল্টাতে")}</p>
    </div>
  );
}

// ---------------------------------------------------------------- money moves

function MoveDialog({ action, bn, rules, defaultMsisdn, onClose, onDone }: {
  action: Action; bn: boolean; rules: NonNullable<WalletData["rules"]>; defaultMsisdn: string;
  onClose: () => void; onDone: () => void;
}) {
  const t = (en: string, b: string) => (bn ? b : en);
  const [channel, setChannel] = useState<Channel>("BKASH");
  const [msisdn, setMsisdn] = useState(defaultMsisdn);
  const [amount, setAmount] = useState("");
  const [to, setTo] = useState("");
  const [note, setNote] = useState("");
  const [recipient, setRecipient] = useState<{ shopName: string; cardLast4: string } | null>(null);
  const [step, setStep] = useState<"form" | "confirm" | "done">("form");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<Entry | null>(null);
  const key = useMemo(newKey, []);
  const dialog = useRef<HTMLDivElement>(null);

  useEffect(() => {
    dialog.current?.querySelector<HTMLElement>("button, input")?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const title = action === "topup" ? t("Add money", "টাকা যোগ করুন") : action === "cashout" ? t("Cash out", "ক্যাশ আউট") : t("Send to a shop", "অন্য দোকানে পাঠান");
  const value = Number(amount);
  const amountErr = amount === "" ? null
    : !/^\d+(\.\d{1,2})?$/.test(amount.trim()) || value < rules.minTxBdt || value > rules.maxTxBdt ? "invalid_amount" : null;

  const review = async () => {
    setErr(null);
    if (amount === "" || amountErr) return setErr("invalid_amount");
    if (action === "transfer") {
      setBusy(true);
      const r = await call(`/api/wallet/recipient?q=${encodeURIComponent(to.trim())}`);
      setBusy(false);
      if (!r.ok) return setErr(String(r.json.error ?? "error"));
      setRecipient(r.json.recipient);
    } else if (!/^(\+?880|0)?1[3-9]\d{8}$/.test(msisdn.replace(/[\s-]/g, ""))) return setErr("invalid_msisdn");
    setStep("confirm");
  };

  const submit = async () => {
    setBusy(true);
    setErr(null);
    const r = action === "transfer"
      ? await postJson("/api/wallet/transfer", { to: to.trim(), amountBdt: value, note, idempotencyKey: key })
      : await postJson(`/api/wallet/${action}`, { channel, msisdn, amountBdt: value, idempotencyKey: key });
    setBusy(false);
    if (!r.ok) return setErr(String(r.json.error ?? "error"));
    setReceipt(r.json.entry);
    setStep("done");
    onDone();
  };

  return (
    <div className="kf-pf-modal" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={dialog} className="kf-pf-dialog" role="dialog" aria-modal="true" aria-labelledby="move-title" data-testid={`move-${action}`}>
        <div className="kf-pf-dialog-head">
          <h2 id="move-title">{title}</h2>
          <button type="button" className="kf-pf-x" onClick={onClose} aria-label={t("Close", "বন্ধ")}>×</button>
        </div>

        {step === "form" && (
          <>
            {action !== "transfer" ? (
              <>
                <span className="kf-meta-label">{action === "topup" ? t("From", "থেকে") : t("To", "যেখানে")}</span>
                <div className="kf-pf-channels" role="radiogroup" aria-label={t("Payment service", "পেমেন্ট সার্ভিস")}>
                  {rules.channels.map((c) => (
                    <button key={c} type="button" role="radio" aria-checked={channel === c}
                      className={`kf-pf-channel${channel === c ? " is-on" : ""}`} style={{ "--ch": CHANNEL[c].color } as React.CSSProperties}
                      onClick={() => setChannel(c)} data-testid={`channel-${c}`}>
                      <span className="kf-pf-channel-dot" aria-hidden="true">{CHANNEL[c].name[0]}</span>
                      {bn ? CHANNEL[c].bn : CHANNEL[c].name}
                    </button>
                  ))}
                </div>
                <label className="kf-shoploan-field">
                  <span>{t(`${CHANNEL[channel].name} number`, `${CHANNEL[channel].bn} নম্বর`)}</span>
                  <input className="kf-custom-input" inputMode="tel" autoComplete="tel" value={msisdn} onChange={(e) => setMsisdn(e.target.value)} placeholder="01XXXXXXXXX" />
                </label>
              </>
            ) : (
              <>
                <label className="kf-shoploan-field">
                  <span>{t("Wallet number or email", "ওয়ালেট নম্বর বা ইমেইল")}</span>
                  <input className="kf-custom-input" value={to} onChange={(e) => setTo(e.target.value)} placeholder="9xxx xxxx xxxx xxxx" data-testid="transfer-to" />
                </label>
                <label className="kf-shoploan-field">
                  <span>{t("Note (optional)", "নোট (ঐচ্ছিক)")}</span>
                  <input className="kf-custom-input" maxLength={140} value={note} onChange={(e) => setNote(e.target.value)} />
                </label>
              </>
            )}
            <label className="kf-shoploan-field">
              <span>{t(`Amount (৳${rules.minTxBdt}–৳${rules.maxTxBdt.toLocaleString("en-IN")})`, `পরিমাণ (৳${rules.minTxBdt}–৳${rules.maxTxBdt.toLocaleString("en-IN")})`)}</span>
              <input className="kf-custom-input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)}
                aria-invalid={!!amountErr} data-testid="move-amount" />
              <div className="kf-pf-quick">
                {[500, 1000, 5000, 10000].map((q) => (
                  <button key={q} type="button" className="kf-pf-chipbtn" onClick={() => setAmount(String(q))}>{taka(q)}</button>
                ))}
              </div>
            </label>
            <div className="kf-shoploan-actions">
              <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" onClick={onClose}>{t("Cancel", "বাতিল")}</button>
              <button type="button" className="kf-btn kf-btn--primary kf-btn--sm" disabled={busy} onClick={() => void review()} data-testid="move-review">
                {busy ? t("Checking…", "যাচাই হচ্ছে…") : t("Review", "যাচাই করুন")}
              </button>
            </div>
          </>
        )}

        {step === "confirm" && (
          <>
            <dl className="kf-pf-summary">
              <div><dt>{t("Amount", "পরিমাণ")}</dt><dd className="kf-tabular">{taka(value)}</dd></div>
              {action === "transfer" && recipient ? (
                <div><dt>{t("To", "প্রাপক")}</dt><dd>{recipient.shopName} · •••• {recipient.cardLast4}</dd></div>
              ) : (
                <div><dt>{action === "topup" ? t("From", "থেকে") : t("To", "যেখানে")}</dt><dd>{bn ? CHANNEL[channel].bn : CHANNEL[channel].name} · {msisdn}</dd></div>
              )}
              {note && action === "transfer" && <div><dt>{t("Note", "নোট")}</dt><dd>{note}</dd></div>}
            </dl>
            <p className="kf-shoploan-muted">
              {action === "transfer"
                ? t("Money leaves your wallet at once. This cannot be undone.", "টাকা সঙ্গে সঙ্গে আপনার ওয়ালেট থেকে যাবে। এটি ফেরানো যাবে না।")
                : t("Simulated in the test ledger: no request goes to the payment service and no real money moves.", "টেস্ট লেজারে সিমুলেশন: পেমেন্ট সার্ভিসে কোনো অনুরোধ যায় না, আসল টাকা লেনদেন হয় না।")}
            </p>
            <div className="kf-shoploan-actions">
              <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" disabled={busy} onClick={() => setStep("form")}>{t("Back", "পেছনে")}</button>
              <button type="button" className="kf-btn kf-btn--primary kf-btn--sm" disabled={busy} onClick={() => void submit()} data-testid="move-confirm">
                <Icon name="check" size={15} /><span>{busy ? t("Working…", "হচ্ছে…") : t(`Confirm ${taka(value)}`, `${taka(value)} নিশ্চিত`)}</span>
              </button>
            </div>
          </>
        )}

        {step === "done" && receipt && (
          <div className="kf-pf-done" role="status" data-testid="move-done">
            <span className="kf-pf-done-icon" aria-hidden="true"><Icon name="check" size={28} /></span>
            <strong>{t("Done", "সম্পন্ন")} · {taka(receipt.amountBdt)}</strong>
            <span className="kf-tabular">{t("New balance", "নতুন ব্যালেন্স")}: {taka(receipt.balanceAfterBdt)}</span>
            <code>{receipt.reference}</code>
            <button type="button" className="kf-btn kf-btn--primary kf-btn--sm" onClick={onClose}>{t("Close", "বন্ধ")}</button>
          </div>
        )}

        {err && <p className="kf-shoploan-error" role="alert">{errText(err, bn)}</p>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- history

function entryText(e: Entry, bn: boolean) {
  const ch = e.channel ? (bn ? CHANNEL[e.channel].bn : CHANNEL[e.channel].name) : "";
  const t = (en: string, b: string) => (bn ? b : en);
  switch (e.kind) {
    case "TOPUP": return t(`Added from ${ch} ${e.msisdn ?? ""}`, `${ch} ${e.msisdn ?? ""} থেকে যোগ`);
    case "CASHOUT": return t(`Cash out to ${ch} ${e.msisdn ?? ""}`, `${ch} ${e.msisdn ?? ""}-এ ক্যাশ আউট`);
    case "TRANSFER_IN": return t(`Received from ${e.counterparty ?? "a shop"}`, `${e.counterparty ?? "একটি দোকান"} থেকে পেয়েছেন`);
    case "TRANSFER_OUT": return t(`Sent to ${e.counterparty ?? "a shop"}`, `${e.counterparty ?? "একটি দোকান"}-এ পাঠিয়েছেন`);
    case "LOAN_IN": return t("Neighbour loan received", "প্রতিবেশী ঋণ পেয়েছেন");
    case "SUPPLIER_OUT": return t(`Loan paid on to supplier ${e.note ?? ""}`, `ঋণের টাকা পাইকার ${e.note ?? ""}-কে`);
    case "REPAY_OUT": return t("Loan repayment", "ঋণের কিস্তি");
    case "FEE_IN": return t(`Backing fee from ${e.counterparty ?? "a loan"}`, `${e.counterparty ?? "একটি ঋণ"} থেকে জামিনের আয়`);
    case "GUARANTEE_CALL": return t(`Guarantee called: ${e.counterparty ?? "a loan"} defaulted`, `জামিন কর্তন: ${e.counterparty ?? "একটি ঋণ"} খেলাপি`);
    case "FINE_OUT": return t("Default fine", "খেলাপি জরিমানা");
    case "SAVINGS_OUT": return t("Weekly savings", "সাপ্তাহিক সঞ্চয়");
    case "SAVINGS_IN": return t("Savings withdrawn", "সঞ্চয় তোলা");
    case "FUND_REPAY_OUT": return t("Group fund advance paid back", "দলের তহবিলে অগ্রিম ফেরত");
    case "FINE_IN": return t(`Share of ${e.counterparty ?? "the borrower"}'s default fine`, `${e.counterparty ?? "ঋণগ্রহীতা"}-এর জরিমানার অংশ`);
  }
}
const KIND_ICON: Record<Entry["kind"], string> = {
  TOPUP: "↓", CASHOUT: "↑", TRANSFER_IN: "⇣", TRANSFER_OUT: "⇡", LOAN_IN: "৳", SUPPLIER_OUT: "→", REPAY_OUT: "↺", FEE_IN: "★", GUARANTEE_CALL: "!", FINE_OUT: "!", FINE_IN: "+", SAVINGS_OUT: "⇢", SAVINGS_IN: "⇠", FUND_REPAY_OUT: "↺",
};

function History({ entries, bn, more, onMore, loadingMore }: { entries: Entry[]; bn: boolean; more: boolean; onMore: () => void; loadingMore: boolean }) {
  const t = (en: string, b: string) => (bn ? b : en);
  const [filter, setFilter] = useState<"ALL" | "IN" | "OUT" | "LOAN">("ALL");
  const shown = entries.filter((e) =>
    filter === "ALL" ? true : filter === "LOAN" ? !!e.loanRequestId : e.direction === filter);
  const csv = () => {
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const rows = [["date", "kind", "direction", "amount_bdt", "balance_after_bdt", "channel", "counterparty", "reference", "note"],
      ...entries.map((e) => [e.createdAt, e.kind, e.direction, e.amountBdt.toFixed(2), e.balanceAfterBdt.toFixed(2), e.channel ?? "", e.counterparty ?? "", e.reference, e.note ?? ""])];
    download("kendrafi-wallet-history.csv", rows.map((r) => r.map(esc).join(",")).join("\n"), "text/csv;charset=utf-8");
  };
  return (
    <section className="kf-pf-panel" aria-labelledby="hist-title" data-testid="wallet-history">
      <div className="kf-pf-panel-head">
        <h2 id="hist-title">{t("Transaction history", "লেনদেনের ইতিহাস")}</h2>
        <div className="kf-pf-filters" role="group" aria-label={t("Filter", "ছাঁকুন")}>
          {([["ALL", t("All", "সব")], ["IN", t("Money in", "জমা")], ["OUT", t("Money out", "খরচ")], ["LOAN", t("Loans", "ঋণ")]] as const).map(([k, label]) => (
            <button key={k} type="button" className={`kf-pf-chipbtn${filter === k ? " is-on" : ""}`} aria-pressed={filter === k} onClick={() => setFilter(k)}>{label}</button>
          ))}
          <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" onClick={csv} disabled={!entries.length}>CSV</button>
        </div>
      </div>
      {shown.length === 0 ? (
        <p className="kf-shoploan-muted" data-testid="wallet-empty">
          {entries.length ? t("Nothing matches this filter.", "এই ছাঁকনিতে কিছু নেই।") : t("No transactions yet. Add money to get started.", "এখনো কোনো লেনদেন নেই। শুরু করতে টাকা যোগ করুন।")}
        </p>
      ) : (
        <ul className="kf-pf-entries">
          {shown.map((e) => (
            <li key={e.id} className={`kf-pf-entry is-${e.direction.toLowerCase()}`} data-testid="wallet-entry" data-kind={e.kind}>
              <span className="kf-pf-entry-icon" aria-hidden="true" style={e.channel ? ({ "--ch": CHANNEL[e.channel].color } as React.CSSProperties) : undefined}>{KIND_ICON[e.kind]}</span>
              <div className="kf-pf-entry-main">
                <strong>{entryText(e, bn)}</strong>
                <small className="kf-tabular">{new Date(e.createdAt).toLocaleString(bn ? "bn-BD" : "en-GB")} · {e.reference}{e.kind === "TRANSFER_OUT" || e.kind === "TRANSFER_IN" ? (e.note ? ` · “${e.note}”` : "") : ""}</small>
              </div>
              <div className="kf-pf-entry-amt">
                <strong className="kf-tabular">{e.direction === "IN" ? "+" : "−"}{taka(e.amountBdt)}</strong>
                <small className="kf-tabular">{t("Bal", "ব্যা")} {taka(e.balanceAfterBdt)}</small>
              </div>
            </li>
          ))}
        </ul>
      )}
      {more && (
        <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" onClick={onMore} disabled={loadingMore}>
          {loadingMore ? t("Loading…", "লোড হচ্ছে…") : t("Show older", "আরও পুরনো")}
        </button>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- profile, security, documents

function ProfileForm({ p, bn, onSaved }: { p: ProfileData; bn: boolean; onSaved: () => void }) {
  const t = (en: string, b: string) => (bn ? b : en);
  const [form, setForm] = useState({
    name: p.account.name ?? "",
    shopName: p.shop?.shopName ?? "",
    shopAddress: p.shop?.shopAddress ?? "",
    mfsNumber: p.shop?.mfsNumber ?? "",
  });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const community = p.communities.find((c) => c.id === p.shop?.community);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    setFields({});
    const body: Record<string, string> = { name: form.name };
    if (p.shop && p.canEditShop) Object.assign(body, { shopName: form.shopName, shopAddress: form.shopAddress, mfsNumber: form.mfsNumber });
    const r = await postJson("/api/profile", body, "PATCH");
    setBusy(false);
    if (r.ok) {
      setMsg({ ok: true, text: t("Saved.", "সংরক্ষিত হয়েছে।") });
      onSaved();
    } else {
      setFields(r.json.fields ?? {});
      setMsg({ ok: false, text: errText(Object.values(r.json.fields ?? {})[0] as string ?? String(r.json.error), bn) });
    }
  };
  const field = (key: keyof typeof form, label: string, disabled = false, extra?: React.InputHTMLAttributes<HTMLInputElement>) => (
    <label className="kf-shoploan-field">
      <span>{label}</span>
      <input className="kf-custom-input" value={form[key]} disabled={disabled} aria-invalid={!!fields[key]}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })} {...extra} />
      {fields[key] && <small className="kf-text-danger">{errText(fields[key], bn)}</small>}
    </label>
  );

  return (
    <div className="kf-pf-grid2">
      <form className="kf-pf-panel" onSubmit={save} data-testid="profile-form">
        <h2>{t("Edit profile", "প্রোফাইল সম্পাদনা")}</h2>
        {field("name", t("Display name", "প্রদর্শিত নাম"), false, { maxLength: 80, autoComplete: "name" })}
        {p.shop && (
          <>
            {field("shopName", t("Shop name", "দোকানের নাম"), !p.canEditShop, { maxLength: 100 })}
            {field("shopAddress", t("Shop address", "দোকানের ঠিকানা"), !p.canEditShop, { maxLength: 120 })}
            {field("mfsNumber", t("Mobile wallet number (bKash/Nagad)", "মোবাইল ওয়ালেট নম্বর (বিকাশ/নগদ)"), !p.canEditShop, { inputMode: "tel" })}
          </>
        )}
        {p.shop && !p.canEditShop && <p className="kf-shoploan-muted">{t("Only the owner or an admin can change shop details.", "শুধু মালিক বা অ্যাডমিন দোকানের তথ্য বদলাতে পারেন।")}</p>}
        <div className="kf-shoploan-actions">
          <button type="submit" className="kf-btn kf-btn--primary kf-btn--sm" disabled={busy} data-testid="profile-save">{busy ? t("Saving…", "সংরক্ষণ হচ্ছে…") : t("Save changes", "পরিবর্তন সংরক্ষণ")}</button>
        </div>
        {msg && <p className={msg.ok ? "kf-text-valid" : "kf-shoploan-error"} role={msg.ok ? "status" : "alert"}>{msg.text}</p>}
      </form>

      <section className="kf-pf-panel" aria-labelledby="id-title">
        <h2 id="id-title">{t("Identity (verified by documents)", "পরিচয় (ডকুমেন্ট দিয়ে যাচাই)")}</h2>
        <dl className="kf-pf-dl">
          <div><dt>{t("Email", "ইমেইল")}</dt><dd>{p.account.email}</dd></div>
          <div><dt>{t("Organization", "প্রতিষ্ঠান")}</dt><dd>{p.account.organization}</dd></div>
          <div><dt>{t("Role", "ভূমিকা")}</dt><dd>{p.account.role}</dd></div>
          {p.shop && (
            <>
              <div><dt>{t("Full name", "পুরো নাম")}</dt><dd>{p.shop.fullName}</dd></div>
              <div><dt>{t("Date of birth", "জন্ম তারিখ")}</dt><dd className="kf-tabular">{p.shop.dateOfBirth}</dd></div>
              <div><dt>{t("NID", "এনআইডি")}</dt><dd className="kf-tabular">{p.shop.nidMasked}</dd></div>
              <div><dt>{t("Trade licence", "ট্রেড লাইসেন্স")}</dt><dd className="kf-tabular">{p.shop.tradeLicenceNumber}</dd></div>
              <div><dt>{t("Community", "কমিউনিটি")}</dt><dd>{community ? (bn ? community.bn : community.en) : p.shop.community}</dd></div>
              <div><dt>{t("Registered", "নিবন্ধন")}</dt><dd className="kf-tabular">{new Date(p.shop.createdAt).toLocaleDateString(bn ? "bn-BD" : "en-GB")}</dd></div>
            </>
          )}
        </dl>
        <p className="kf-shoploan-muted">{t("To correct these, re-upload your documents; an admin reviews the change.", "এগুলো ঠিক করতে ডকুমেন্ট আবার আপলোড করুন; অ্যাডমিন পরিবর্তন যাচাই করবেন।")}</p>
      </section>
    </div>
  );
}

function PasswordForm({ bn }: { bn: boolean }) {
  const t = (en: string, b: string) => (bn ? b : en);
  const [cur, setCur] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const strength = [next.length >= 8, /[a-z]/i.test(next) && /\d/.test(next), next.length >= 12, /[^a-z0-9]/i.test(next)].filter(Boolean).length;
  const mismatch = again !== "" && again !== next;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mismatch) return;
    setBusy(true);
    setMsg(null);
    const r = await postJson("/api/profile/password", { currentPassword: cur, newPassword: next });
    setBusy(false);
    if (r.ok) {
      setCur(""); setNext(""); setAgain("");
      setMsg({ ok: true, text: t("Password changed.", "পাসওয়ার্ড বদলেছে।") });
    } else setMsg({ ok: false, text: errText(String(r.json.error), bn) });
  };
  const type = show ? "text" : "password";
  return (
    <form className="kf-pf-panel kf-pf-narrow" onSubmit={submit} data-testid="password-form">
      <h2>{t("Change password", "পাসওয়ার্ড বদলান")}</h2>
      <label className="kf-shoploan-field"><span>{t("Current password", "বর্তমান পাসওয়ার্ড")}</span>
        <input className="kf-custom-input" type={type} autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} required /></label>
      <label className="kf-shoploan-field"><span>{t("New password", "নতুন পাসওয়ার্ড")}</span>
        <input className="kf-custom-input" type={type} autoComplete="new-password" minLength={8} maxLength={72} value={next} onChange={(e) => setNext(e.target.value)} required />
        <span className="kf-pf-strength" data-level={strength} aria-hidden="true"><i /><i /><i /><i /></span>
        <small className="kf-shoploan-muted">{t("At least 8 characters; mix letters, numbers and a symbol.", "কমপক্ষে ৮ অক্ষর; অক্ষর, সংখ্যা ও চিহ্ন মেশান।")}</small></label>
      <label className="kf-shoploan-field"><span>{t("Repeat new password", "নতুন পাসওয়ার্ড আবার")}</span>
        <input className="kf-custom-input" type={type} autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} aria-invalid={mismatch} required />
        {mismatch && <small className="kf-text-danger">{t("The passwords do not match.", "পাসওয়ার্ড মেলেনি।")}</small>}</label>
      <label className="kf-pf-check"><input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> {t("Show passwords", "পাসওয়ার্ড দেখান")}</label>
      <div className="kf-shoploan-actions">
        <button type="submit" className="kf-btn kf-btn--primary kf-btn--sm" disabled={busy || mismatch || !cur || next.length < 8}>{busy ? t("Changing…", "বদলানো হচ্ছে…") : t("Change password", "পাসওয়ার্ড বদলান")}</button>
      </div>
      {msg && <p className={msg.ok ? "kf-text-valid" : "kf-shoploan-error"} role={msg.ok ? "status" : "alert"}>{msg.text}</p>}
    </form>
  );
}

function DocStatus({ d, bn }: { d: Doc; bn: boolean }) {
  const t = (en: string, b: string) => (bn ? b : en);
  if (!d.uploaded) return <span className="kf-badge kf-badge--danger">{t("Missing", "নেই")}</span>;
  if (d.status === "VERIFIED") return <span className="kf-badge kf-badge--valid">✓ {t("Verified", "যাচাইকৃত")}</span>;
  if (d.status === "REJECTED") return <span className="kf-badge kf-badge--danger">{t("Not accepted", "গৃহীত হয়নি")}</span>;
  return <span className="kf-badge kf-badge--warn">{t("Awaiting admin review", "অ্যাডমিন যাচাইয়ের অপেক্ষায়")}</span>;
}

function Documents({ p, bn, onChanged }: { p: ProfileData; bn: boolean; onChanged: () => void }) {
  const t = (en: string, b: string) => (bn ? b : en);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: string; ok: boolean; text: string } | null>(null);

  const upload = async (kind: Doc["kind"], file: File | undefined) => {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) return setMsg({ kind, ok: false, text: errText("document_too_large", bn) });
    const body = new FormData();
    body.set("kind", kind);
    body.set("document", file);
    setBusy(kind);
    setMsg(null);
    const r = await call("/api/profile/documents", { method: "POST", body });
    setBusy(null);
    if (r.ok) {
      setMsg({ kind, ok: true, text: t("Uploaded. An admin will review it.", "আপলোড হয়েছে। অ্যাডমিন যাচাই করবেন।") });
      onChanged();
    } else setMsg({ kind, ok: false, text: errText(String(r.json.error), bn) });
  };

  return (
    <section className="kf-pf-panel" aria-labelledby="docs-title" data-testid="documents">
      <h2 id="docs-title">{t("Verification documents", "যাচাইয়ের ডকুমেন্ট")}</h2>
      <p className="kf-shoploan-muted">
        {t("Re-upload a document if it changed or was not accepted. The new file replaces the old one and waits for an admin to review it; your shop stays active meanwhile.",
          "ডকুমেন্ট বদলালে বা গৃহীত না হলে আবার আপলোড করুন। নতুন ফাইল পুরনোটির জায়গা নেবে এবং অ্যাডমিন যাচাইয়ের অপেক্ষায় থাকবে; এর মধ্যে আপনার দোকান সক্রিয় থাকবে।")}
      </p>
      <div className="kf-pf-docs">
        {p.documents.map((d) => (
          <article key={d.kind} className="kf-pf-doc" data-testid="doc-card" data-kind={d.kind} data-status={d.status ?? "MISSING"}>
            <div className="kf-pf-doc-head">
              <Icon name="fileText" size={20} />
              <strong>{bn ? DOC_NAME[d.kind].bn : DOC_NAME[d.kind].en}</strong>
            </div>
            <DocStatus d={d} bn={bn} />
            {d.uploaded && (
              <small className="kf-shoploan-muted kf-tabular">
                {d.fileName ?? d.mimeType} · {Math.max(1, Math.round((d.sizeBytes ?? 0) / 1024))} KB · {new Date(d.uploadedAt!).toLocaleDateString(bn ? "bn-BD" : "en-GB")}
              </small>
            )}
            {d.reviewNote && <p className="kf-pf-note">{t("Reviewer", "যাচাইকারী")}: {d.reviewNote}</p>}
            <div className="kf-shoploan-actions">
              {d.uploaded && p.canEditShop && (
                <a className="kf-btn kf-btn--secondary kf-btn--sm" href={`/api/profile/documents/${d.kind}`} target="_blank" rel="noopener noreferrer">{t("View", "দেখুন")}</a>
              )}
              {p.canEditShop && (
                <label className="kf-btn kf-btn--primary kf-btn--sm kf-pf-file">
                  {busy === d.kind ? t("Uploading…", "আপলোড হচ্ছে…") : d.uploaded ? t("Re-upload", "আবার আপলোড") : t("Upload", "আপলোড")}
                  <input type="file" accept="image/jpeg,image/png,application/pdf" disabled={busy !== null}
                    onChange={(e) => { void upload(d.kind, e.target.files?.[0]); e.target.value = ""; }} aria-label={`${DOC_NAME[d.kind].en} file`} />
                </label>
              )}
            </div>
            {msg?.kind === d.kind && <p className={msg.ok ? "kf-text-valid" : "kf-shoploan-error"} role={msg.ok ? "status" : "alert"}>{msg.text}</p>}
          </article>
        ))}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- page

export default function ProfileClient({ initialLang, initialTab, initialAction }: { initialLang: Lang; initialTab: Tab; initialAction: Action | null }) {
  const [lang, setLang] = useState<Lang>(initialLang);
  const [tab, setTab] = useState<Tab>(initialTab);
  const [action, setAction] = useState<Action | null>(initialAction);
  const [profile, setProfile] = useState<ProfileData | null>(null);
  const [wallet, setWallet] = useState<WalletData | null>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bn = lang === "bn";
  const t = (en: string, b: string) => (bn ? b : en);

  const loadProfile = useCallback(async () => {
    const r = await call("/api/profile");
    if (r.ok) setProfile(r.json);
    else setError(String(r.json.error ?? r.status));
  }, []);
  const loadWallet = useCallback(async () => {
    const r = await call("/api/wallet");
    if (!r.ok) return setError(String(r.json.error ?? r.status));
    setWallet(r.json);
    setEntries(r.json.entries ?? []);
    setCursor(r.json.nextCursor ?? null);
  }, []);
  useEffect(() => { void loadProfile(); void loadWallet(); }, [loadProfile, loadWallet]);

  // Keep the URL in step so a reload (or the Add money link from Step 4) lands on the same place.
  useEffect(() => {
    const u = new URL(window.location.href);
    u.searchParams.set("lang", lang);
    u.searchParams.set("tab", tab);
    if (action) u.searchParams.set("action", action); else u.searchParams.delete("action");
    window.history.replaceState(null, "", u);
    document.documentElement.lang = lang;
  }, [lang, tab, action]);

  const more = async () => {
    if (!cursor) return;
    setLoadingMore(true);
    const r = await call(`/api/wallet?cursor=${cursor}`);
    setLoadingMore(false);
    if (r.ok) {
      setEntries((prev) => [...prev, ...(r.json.entries ?? [])]);
      setCursor(r.json.nextCursor ?? null);
    }
  };

  const verified = profile?.shop?.status === "APPROVED";
  const docsVerified = profile ? profile.documents.every((d) => d.status === "VERIFIED") : false;
  const docsPending = profile?.documents.filter((d) => d.uploaded && d.status === "PENDING_REVIEW").length ?? 0;
  const email = profile?.account.email ?? "";
  const holder = profile?.shop?.fullName ?? profile?.account.name ?? email.split("@")[0];
  const canMove = profile?.canEditShop && verified;

  const TABS: [Tab, string][] = [
    ["wallet", t("Wallet", "ওয়ালেট")],
    ["profile", t("Profile", "প্রোফাইল")],
    ["security", t("Security", "নিরাপত্তা")],
    ["documents", t("Documents", "ডকুমেন্ট")],
  ];

  return (
    <main className="kf-pf" lang={lang}>
      {profile?.shop?.status === "SUSPENDED" ? (
        <p className="kf-custom-note" role="status" data-testid="shop-suspended">
          {lang === "bn"
            ? "আপনার দোকান স্থগিত। নতুন ঋণের অনুরোধ, বিড ও স্বাক্ষর বন্ধ; কিস্তি পরিশোধ চলবে।"
            : "Your shop is suspended. New loan requests, bids and signatures are paused; repayments continue."}
        </p>
      ) : null}
      <div className="kf-pf-bg" aria-hidden="true"><i /><i /><i /></div>
      <header className="kf-pf-top">
        <Link href="/" className="kf-pf-back"><Icon name="arrowRight" size={16} /><span>{t("Back to dashboard", "ড্যাশবোর্ডে ফিরুন")}</span></Link>
        <div className="kf-pf-lang" role="group" aria-label="Language">
          <button type="button" aria-pressed={lang === "en"} className={lang === "en" ? "is-on" : ""} onClick={() => setLang("en")}>EN</button>
          <button type="button" aria-pressed={lang === "bn"} className={lang === "bn" ? "is-on" : ""} onClick={() => setLang("bn")}>বাং</button>
        </div>
      </header>

      {error && (
        <p className="kf-shoploan-error" role="alert" data-testid="profile-error">
          {errText(error === "401" ? "unauthenticated" : error, bn)} {error === "unauthenticated" || error === "401" ? <a href="/login">{t("Sign in", "সাইন ইন")}</a> : null}
        </p>
      )}

      <section className="kf-pf-hero">
        <div className="kf-pf-id">
          <span className="kf-pf-avatar" aria-hidden="true">{profile ? initials(profile.account.name, email) : "…"}</span>
          <div>
            <h1 data-testid="profile-name">{profile ? (profile.account.name || profile.shop?.shopName || email.split("@")[0]) : t("Loading…", "লোড হচ্ছে…")}</h1>
            <p className="kf-pf-sub">{email}{profile?.shop ? ` · ${profile.shop.shopName}` : ""}</p>
            <div className="kf-pf-badges">
              {profile?.shop && (verified
                ? <span className="kf-badge kf-badge--valid" data-testid="shop-verified">✓ {t("Verified shop", "যাচাইকৃত দোকান")}</span>
                : <span className="kf-badge kf-badge--warn">{t("Shop verification pending", "দোকান যাচাই চলছে")}</span>)}
              {profile?.shop && (docsVerified
                ? <span className="kf-badge kf-badge--valid">✓ {t("Documents verified", "ডকুমেন্ট যাচাইকৃত")}</span>
                : docsPending > 0 && <span className="kf-badge kf-badge--warn">{t(`${docsPending} document${docsPending === 1 ? "" : "s"} awaiting review`, `${docsPending}টি ডকুমেন্ট যাচাইয়ের অপেক্ষায়`)}</span>)}
              {profile && <span className="kf-badge kf-badge--neutral">{profile.account.role}</span>}
            </div>
          </div>
        </div>

        {wallet?.wallet && profile ? (
          <div className="kf-pf-wallet">
            <WalletCard3D w={wallet.wallet} holder={holder} shopName={profile.shop?.shopName ?? ""} verified={verified} bn={bn} />
            <div className="kf-pf-wallet-side">
              <div className="kf-pf-stats">
                <div><small>{t("Money in", "মোট জমা")}</small><strong className="kf-tabular kf-text-valid">{taka(wallet.totals?.inBdt ?? 0)}</strong></div>
                <div><small>{t("Money out", "মোট খরচ")}</small><strong className="kf-tabular">{taka(wallet.totals?.outBdt ?? 0)}</strong></div>
                <div><small>{t("Transactions", "লেনদেন")}</small><strong className="kf-tabular">{wallet.totals?.count ?? 0}</strong></div>
              </div>
              <div className="kf-pf-actions">
                {([["topup", t("Add money", "টাকা যোগ"), "↓"], ["cashout", t("Cash out", "ক্যাশ আউট"), "↑"], ["transfer", t("Send", "পাঠান"), "⇄"]] as const).map(([a, label, sym]) => (
                  <button key={a} type="button" className="kf-pf-action" disabled={!canMove} onClick={() => setAction(a)} data-testid={`action-${a}`}>
                    <span aria-hidden="true">{sym}</span>{label}
                  </button>
                ))}
              </div>
              {!canMove && profile.shop && (
                <p className="kf-shoploan-muted">{!verified ? t("Money moves open once the shop is verified.", "দোকান যাচাই হলে লেনদেন চালু হবে।") : t("Only the owner or an admin can move money.", "শুধু মালিক বা অ্যাডমিন লেনদেন করতে পারেন।")}</p>
              )}
              <p className="kf-pf-sandbox">
                <Icon name="shield" size={14} />
                {t("Test ledger: bKash, Nagad, Rocket and Upay are simulated. No real money moves. Neighbour loans land here and go straight to the supplier; repayments come from here; backing fees arrive here.",
                  "টেস্ট লেজার: বিকাশ, নগদ, রকেট ও উপায় সিমুলেশন। আসল টাকা লেনদেন হয় না। প্রতিবেশী ঋণ এখানে এসে সরাসরি পাইকারের কাছে যায়; কিস্তি এখান থেকে কাটে; জামিনের আয় এখানে আসে।")}
              </p>
            </div>
          </div>
        ) : wallet && !wallet.hasShop ? (
          <p className="kf-pf-panel">{t("Register your shop to open a wallet.", "ওয়ালেট খুলতে দোকান নিবন্ধন করুন।")} <a href="/signup">{t("Register", "নিবন্ধন")}</a></p>
        ) : !error && (
          <div className="kf-pf-skeleton" aria-busy="true" aria-label={t("Loading wallet", "ওয়ালেট লোড হচ্ছে")} />
        )}
      </section>

      <nav className="kf-pf-tabs" role="tablist" aria-label={t("Profile sections", "প্রোফাইলের অংশ")}>
        {TABS.map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? "is-on" : ""} onClick={() => setTab(k)} data-testid={`tab-${k}`}>{label}</button>
        ))}
      </nav>

      <div role="tabpanel">
        {tab === "wallet" && wallet?.wallet && (
          <History entries={entries} bn={bn} more={!!cursor} onMore={() => void more()} loadingMore={loadingMore} />
        )}
        {tab === "profile" && profile && <ProfileForm key={JSON.stringify(profile.shop) + profile.account.name} p={profile} bn={bn} onSaved={() => void loadProfile()} />}
        {tab === "security" && <PasswordForm bn={bn} />}
        {tab === "documents" && profile && (profile.shop ? <Documents p={profile} bn={bn} onChanged={() => void loadProfile()} /> : <p className="kf-pf-panel">{t("No shop profile yet.", "এখনো দোকানের প্রোফাইল নেই।")}</p>)}
      </div>

      {action && wallet?.rules && canMove && (
        <MoveDialog action={action} bn={bn} rules={wallet.rules} defaultMsisdn={profile?.shop?.mfsNumber ?? ""}
          onClose={() => setAction(null)} onDone={() => void loadWallet()} />
      )}
    </main>
  );
}
