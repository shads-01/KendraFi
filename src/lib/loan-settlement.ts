import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { latestStatement } from "@/lib/shop-loan";
import { fundPays } from "@/lib/kendra-groups";
import { rescheduleView } from "@/lib/loan-reschedule";
import { post as walletPost, WalletError } from "@/lib/wallet";
import { callPythonBackend, PythonBackendError } from "@/lib/zerotrust";
import {
  acceptedOf,
  autopilotEnabled,
  BIDDING,
  DEFAULT_RULES,
  canonicalHash,
  event,
  latestBids,
  loadRequest,
  paidOf,
  planFor,
  runClearing,
  SETTLED_STATUSES,
  SETTLEMENT,
  termsHashOf,
  type Clearing,
  type DefaultSettlement,
  type LoanRequestRow,
  type RepaymentPlan,
  partiesOf,
} from "@/lib/loan-requests";
import { assertShopsApprovedInTx, commitmentFail } from "@/lib/shop-status";

const DAY = 86_400_000;
const WALLET = /^0x[0-9a-fA-F]{40}$/;
const FULL_COVER_BPS = 10_000;

/** ADR-0008 Option A: every payout and repayment is a test-ledger row. Said on every screen that shows one. */
export const PAYOUT_MODE = SETTLEMENT.payout_mode as "SANDBOX_LEDGER";

export interface Gate {
  key: string;
  en: string;
  bn: string;
  ok: boolean;
  detail: string;
}

interface Supplier {
  supplier_id: string;
  name: string;
  wallet: string;
}

/** The KYB list (wallets EIP-55 checksummed by the engine: perception_sandbox.KNOWN_KYB_SUPPLIERS). */
async function kybSupplier(supplierId: string): Promise<Supplier | null | "unreachable"> {
  try {
    const r = await callPythonBackend<{ suppliers: Supplier[] }>("/api/kendra/suppliers", {}, { method: "GET" });
    return r.suppliers.find((s) => s.supplier_id === supplierId) ?? null;
  } catch {
    return "unreachable";
  }
}


/**
 * The checks a payout must pass, each from stored facts or a fresh engine run. Nothing here is a score: every gate
 * is pass/fail with the reason it shows.
 */
export async function safetyGates(row: LoanRequestRow): Promise<{ gates: Gate[]; supplier: Supplier | null }> {
  const clearing = (row.clearing ?? null) as Clearing | null;
  const accepted = (clearing?.bids ?? []).filter((b) => b.accepted);
  const acceptedIds = accepted.map((b) => b.guarantor_id);
  const parties = [row.borrowerProfileId, ...acceptedIds];
  const gates: Gate[] = [];
  const add = (key: string, en: string, bn: string, ok: boolean, detail: string) => gates.push({ key, en, bn, ok, detail });

  // 1. Every party signed these exact terms.
  const signed = parties.filter((p) => row.consents.some((c) => c.profileId === p && c.termsHash === row.termsHash));
  add("SIGNED", "Everyone signed the same terms", "সবাই একই শর্তে সই করেছেন",
    !!row.termsHash && signed.length === parties.length,
    `${signed.length} of ${parties.length} signatures match ${row.termsHash?.slice(0, 12) ?? "—"}…`);

  // 2. The stored terms still hash to what was signed.
  const intact = !!clearing && !!row.termsHash && termsHashOf(row, clearing) === row.termsHash;
  add("TERMS_INTACT", "Terms not changed since signing", "সইয়ের পর শর্ত বদলায়নি", intact,
    intact ? "Recomputed hash equals the signed hash" : "Recomputed hash differs from the signed hash");

  // 3. The engine, run again on the same bids, gives the same result.
  let replayOk = false;
  let replayDetail = "No clearing to replay";
  if (clearing) {
    try {
      const evaluated = latestBids(row, ["ACCEPTED", "REJECTED"]);
      const again = await runClearing({ ...row, round: clearing.round }, evaluated);
      const fees = (c: Clearing) => c.bids.filter((b) => b.accepted).map((b) => `${b.guarantor_id}:${b.accepted_share_bps}:${b.fee_bdt}`).sort().join("|");
      replayOk = again.status === "LOCKED" && again.weighted_rate_bps === clearing.weighted_rate_bps && fees(again) === fees(clearing);
      replayDetail = replayOk
        ? `Engine ${again.version} re-cleared round ${clearing.round}: same shares, rate and fees`
        : `Engine re-clear gave ${again.status} at ${again.weighted_rate_bps ?? "—"} bps`;
    } catch {
      replayDetail = "Rate engine unreachable";
    }
  }
  add("ENGINE_REPLAY", "Rate engine re-check matches", "রেট ইঞ্জিনের পুনঃযাচাই মিলেছে", replayOk, replayDetail);

  // 4. The 60% single-guarantor cap (off-chain only, ADR-0008) and full cover.
  const covered = accepted.reduce((n, b) => n + b.accepted_share_bps, 0);
  const capOk = accepted.length > 0 && accepted.every((b) => b.accepted_share_bps <= BIDDING.single_guarantor_cap_bps) && covered === FULL_COVER_BPS;
  add("CAP", `No backer above ${BIDDING.single_guarantor_cap_bps / 100}%, cover is 100%`, `কোনো জামিনদার ${BIDDING.single_guarantor_cap_bps / 100}% এর বেশি নয়, পুরো ১০০% কভার`,
    capOk, `Largest share ${Math.max(0, ...accepted.map((b) => b.accepted_share_bps)) / 100}% · cover ${covered / 100}%`);

  // 5. The borrower's rate fits under the engine's total rate.
  const rateOk = !!clearing && clearing.weighted_rate_bps !== null && clearing.weighted_rate_bps <= row.totalRateBps;
  add("RATE", "Borrower rate within the engine limit", "ঋণগ্রহীতার রেট ইঞ্জিনের সীমার মধ্যে", rateOk,
    `${((clearing?.weighted_rate_bps ?? 0) / 100).toFixed(2)}% ≤ ${(row.totalRateBps / 100).toFixed(2)}%`);

  // 6. The invoice is the borrower's, covers the amount and names the same supplier (when the reader found them).
  const invoice = await prisma.invoiceDocument.findFirst({
    where: { id: row.invoiceId, profileId: row.borrowerProfileId },
    select: { extraction: true, reader: true },
  });
  const ex = (invoice?.extraction ?? null) as { total_amount_bdt?: number | null; supplier_id?: string | null } | null;
  const invTotal = typeof ex?.total_amount_bdt === "number" ? ex.total_amount_bdt : null;
  const invSupplier = typeof ex?.supplier_id === "string" ? ex.supplier_id : null;
  const invoiceOk = !!invoice && (invTotal === null || Number(row.amountBdt) <= invTotal) && (invSupplier === null || invSupplier === row.supplierId);
  add("INVOICE", "Invoice matches the loan", "ইনভয়েস ঋণের সাথে মিলেছে", invoiceOk,
    !invoice
      ? "Invoice not found for the borrower"
      : [
          invTotal === null ? "total not read (manual invoice)" : `invoice total ৳${invTotal.toLocaleString("en-US")} vs loan ৳${Number(row.amountBdt).toLocaleString("en-US")}`,
          invSupplier === null ? "supplier not read" : `supplier ${invSupplier}`,
        ].join(" · "));

  // 7. The same invoice has not already been paid out by another request.
  const twice = await prisma.loanRequest.count({ where: { invoiceId: row.invoiceId, id: { not: row.id }, status: { in: [...SETTLED_STATUSES] } } });
  add("NOT_FINANCED_TWICE", "Invoice not financed before", "এই ইনভয়েসে আগে ঋণ হয়নি", twice === 0,
    twice === 0 ? "No other payout for this invoice" : `${twice} earlier payout(s) used this invoice`);

  // 8. The payee is a KYB-whitelisted supplier with a checksummed wallet: money goes to the wholesaler, not the shop.
  const sup = await kybSupplier(row.supplierId);
  const supplier = sup && sup !== "unreachable" ? sup : null;
  add("SUPPLIER_KYB", "Paid only to a verified supplier", "শুধু যাচাইকৃত পাইকারকে পরিশোধ",
    // EIP-55: the engine checksums every KYB wallet (Web3.to_checksum_address); here the shape is re-checked.
    !!supplier && WALLET.test(supplier.wallet),
    sup === "unreachable" ? "Supplier list unreachable" : supplier ? `${supplier.name} · ${supplier.wallet}` : `${row.supplierId} is not on the KYB list`);

  // 9. Every party is still an approved shop.
  const shops = await prisma.shopProfile.findMany({ where: { id: { in: parties } }, select: { id: true, status: true } });
  const approved = shops.filter((s) => s.status === "APPROVED").length;
  add("PARTIES_APPROVED", "All shops still approved", "সব দোকান এখনো অনুমোদিত", approved === parties.length,
    `${approved} of ${parties.length} approved`);

  // 10. Nobody in the deal has a defaulted neighbour loan.
  const defaulted = await prisma.loanRequest.count({ where: { borrowerProfileId: { in: parties }, status: "DEFAULTED" } });
  add("NO_DEFAULTS", "No one in the group is in default", "দলের কেউ খেলাপি নয়", defaulted === 0,
    defaulted === 0 ? "No defaulted loans" : `${defaulted} defaulted loan(s) in the group`);

  return { gates, supplier };
}

type Fail = { error: string; status: number; extra?: Record<string, unknown> };

/** AGREED → DISBURSED: re-runs every gate, then records the supplier payout in the test ledger. */
export async function disburse(id: string, shopId: string, termsHash: string): Promise<{ ok: true } | Fail> {
  const row = await loadRequest(id);
  if (!row) return { error: "not_found", status: 404 };
  if (row.borrowerProfileId !== shopId) return { error: "borrower_only", status: 403 };
  if (row.status !== "AGREED") return { error: "not_agreed", status: 409 };
  if (termsHash !== row.termsHash) return { error: "terms_changed", status: 409 };

  const { gates, supplier } = await safetyGates(row);
  if (!gates.every((g) => g.ok) || !supplier) return { error: "SAFETY_GATE_FAILED", status: 409, extra: { gates } };

  const now = new Date();
  const amount = Number(row.amountBdt);
  const snapshot = gates.map(({ key, ok, detail }) => ({ key, ok, detail }));
  const receiptHash = canonicalHash({
    loan_request_id: row.id, terms_hash: row.termsHash, supplier_id: supplier.supplier_id, payee_wallet: supplier.wallet,
    amount_bdt: amount, gates: snapshot, released_at: now.toISOString(), mode: PAYOUT_MODE,
  });
  try {
    await prisma.$transaction(async (tx) => {
      await assertShopsApprovedInTx(tx, partiesOf(row));
      const moved = await tx.loanRequest.updateMany({
        where: { id, status: "AGREED" },
        data: {
          status: "DISBURSED",
          disbursedAt: now,
          graceEndsAt: new Date(now.getTime() + (row.tenorDays + SETTLEMENT.grace_days) * DAY),
        },
      });
      if (moved.count === 0) throw new Error("race");
      await tx.loanDisbursement.create({
        data: {
          loanRequestId: id, supplierId: supplier.supplier_id, supplierName: supplier.name, payeeWallet: supplier.wallet,
          amountBdt: row.amountBdt, mode: PAYOUT_MODE, termsHash: row.termsHash!, gates: snapshot, receiptHash,
          releasedByProfileId: shopId,
        },
      });
      // The loan lands in the borrower's wallet and goes straight on to the invoice supplier (net zero).
      const ref = `LOAN-${receiptHash.slice(2, 12).toUpperCase()}`;
      await walletPost(tx, { profileId: shopId, kind: "LOAN_IN", amountBdt: row.amountBdt, reference: ref, loanRequestId: id, note: "Neighbour loan" });
      await walletPost(tx, { profileId: shopId, kind: "SUPPLIER_OUT", amountBdt: row.amountBdt, reference: ref, loanRequestId: id, note: supplier.name });
      await event(tx, id, row.round, "SHOP", "DISBURSED", {
        amount_bdt: amount, supplier_id: supplier.supplier_id, payee_wallet: supplier.wallet, receipt_hash: receiptHash, mode: PAYOUT_MODE,
      }, shopId);
    });
  } catch (e) {
    const blocked = commitmentFail(e);
    if (blocked) return blocked;
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return { error: "already_disbursed", status: 409 };
    if (e instanceof Error && e.message === "race") return { error: "not_agreed", status: 409 };
    throw e;
  }
  return { ok: true };
}

/** Validates a repayment amount at the trust boundary: positive, whole paisa, inside the loan bounds. */
export function parseAmount(v: unknown): number | null {
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0 || v > 1_000_000) return null;
  return Math.abs(v * 100 - Math.round(v * 100)) < 1e-6 ? v : null;
}

/**
 * Records one repayment in the test ledger, paid from the borrower's wallet (refused when the balance is short).
 * The row is locked so two payments cannot overshoot the loan. On the last payment each backer's fee goes to
 * their wallet.
 */
export async function repay(
  id: string,
  shopId: string,
  amountBdt: number,
  /** ADR-0009: the group fund pays (the chair acts), instead of the borrower's wallet. */
  fromFund?: { groupId: string; chairId: string },
): Promise<{ ok: true; plan: RepaymentPlan } | Fail> {
  const row = await loadRequest(id);
  if (!row) return { error: "not_found", status: 404 };
  if (row.borrowerProfileId !== shopId) return { error: "borrower_only", status: 403 };
  if (row.status !== "DISBURSED") return { error: "not_repayable", status: 409 };

  const now = new Date();
  try {
    const plan = await prisma.$transaction(async (tx) => {
      if (fromFund) await assertShopsApprovedInTx(tx, [fromFund.chairId, shopId]);
      await tx.$queryRaw`SELECT id FROM loan_requests WHERE id = ${id}::uuid FOR UPDATE`;
      const still = await tx.loanRequest.findUnique({ where: { id }, select: { status: true } });
      if (still?.status !== "DISBURSED") throw new Error("not_repayable");
      const paid = await paidOf(id, tx);
      const after = await planFor(row, paid, now, amountBdt);
      const receiptHash = canonicalHash({
        loan_request_id: id, amount_bdt: amountBdt, paid_before_bdt: paid, paid_after_bdt: after.paid_bdt,
        split: after.payment, at: now.toISOString(), mode: PAYOUT_MODE,
      });
      const ref = `REPAY-${receiptHash.slice(2, 12).toUpperCase()}`;
      if (fromFund) {
        await fundPays(tx, { groupId: fromFund.groupId, chairId: fromFund.chairId, borrowerId: shopId, loanRequestId: id, amountBdt, reference: ref });
      } else {
        await walletPost(tx, { profileId: shopId, kind: "REPAY_OUT", amountBdt, reference: ref, loanRequestId: id, note: "Loan repayment" });
      }
      const payer = fromFund?.chairId ?? shopId;
      await tx.loanRepayment.create({
        data: {
          loanRequestId: id, amountBdt: new Prisma.Decimal(amountBdt.toFixed(2)), mode: PAYOUT_MODE, paidByProfileId: payer,
          plan: { payment: after.payment, paid_bdt: after.paid_bdt, outstanding_bdt: after.outstanding_bdt, standing: after.standing, source: fromFund ? "GROUP_FUND" : "WALLET" } as Prisma.InputJsonValue,
          receiptHash,
        },
      });
      await event(tx, id, row.round, "SHOP", "REPAYMENT", {
        amount_bdt: amountBdt, split: after.payment, paid_bdt: after.paid_bdt, outstanding_bdt: after.outstanding_bdt, receipt_hash: receiptHash,
        ...(fromFund ? { source: "GROUP_FUND", group_id: fromFund.groupId } : {}),
      }, payer);
      if (after.standing === "REPAID") {
        await tx.loanRequest.updateMany({ where: { id, status: "DISBURSED" }, data: { status: "REPAID", closedAt: now } });
        await event(tx, id, row.round, "SYSTEM", "REPAID", { gross_bdt: after.gross_bdt, fees_bdt: after.guarantors.map((g) => g.fee_earned_bdt) });
        for (const g of after.guarantors) {
          if (g.fee_earned_bdt > 0) {
            await walletPost(tx, {
              profileId: g.guarantor_id, kind: "FEE_IN", amountBdt: g.fee_earned_bdt, reference: `FEE-${receiptHash.slice(2, 12).toUpperCase()}`,
              loanRequestId: id, counterpartyProfileId: shopId, note: "Backing fee",
            });
          }
        }
      }
      return after;
    }, { timeout: 20_000 });
    return { ok: true, plan };
  } catch (e) {
    const blocked = commitmentFail(e);
    if (blocked) return blocked;
    if (e instanceof Error && e.message === "not_repayable") return { error: "not_repayable", status: 409 };
    if (e instanceof WalletError) return { error: e.code, status: e.status };
    // The engine refuses a payment above what is still owed.
    if (e instanceof PythonBackendError && e.status === 400) return { error: "over_outstanding", status: 400 };
    throw e;
  }
}

/**
 * ADR-0009: the chair of an ACTIVE group pays a member's arrears from the group fund (as much as the fund holds,
 * per the engine). Recorded as a normal repayment paid by the fund; the member owes the fund an advance.
 */
export async function coverArrears(groupId: string, chairId: string, loanRequestId: string): Promise<{ ok: true; coverBdt: number; plan: RepaymentPlan } | Fail> {
  const group = await prisma.kendraGroup.findUnique({ where: { id: groupId }, include: { members: { where: { status: "ACTIVE" } }, fund: true } });
  if (!group) return { error: "not_found", status: 404 };
  if (group.chairProfileId !== chairId) return { error: "chair_only", status: 403 };
  if (group.status !== "ACTIVE") return { error: "group_not_active", status: 409 };
  const row = await loadRequest(loanRequestId);
  if (!row || !group.members.some((m) => m.profileId === row.borrowerProfileId)) return { error: "not_found", status: 404 };
  if (row.status !== "DISBURSED") return { error: "not_repayable", status: 409 };
  const plan = await planFor(row, await paidOf(row.id));
  if (plan.arrears_bdt <= 0) return { error: "no_arrears", status: 409 };
  // A new fund advance needs the chair and the borrower APPROVED (design §10). That check runs inside repay()'s
  // transaction, under lock, in the same transaction that writes the advance (no check-then-release window).
  const cover = await callPythonBackend<{ cover_bdt: number; uncovered_bdt: number }>("/api/kendra/group-fund-cover", {
    arrears_bdt: plan.arrears_bdt, fund_balance_bdt: Number(group.fund?.balanceBdt ?? 0),
  });
  if (cover.cover_bdt <= 0) return { error: "fund_insufficient", status: 409 };
  const paid = await repay(row.id, row.borrowerProfileId, cover.cover_bdt, { groupId, chairId });
  if ("error" in paid) return paid;
  return { ok: true, coverBdt: cover.cover_bdt, plan: paid.plan };
}

/** Everything Step 3 (safety & payout) and Step 4 (repayment) show for one request. */
export async function settlementView(row: LoanRequestRow, viewerShopId: string) {
  const [disbursement, repayments] = await Promise.all([
    prisma.loanDisbursement.findUnique({ where: { loanRequestId: row.id } }),
    prisma.loanRepayment.findMany({ where: { loanRequestId: row.id }, orderBy: { createdAt: "asc" } }),
  ]);
  const settled = (SETTLED_STATUSES as readonly string[]).includes(row.status);
  const live = row.status === "AGREED" ? await safetyGates(row) : null;
  let plan: RepaymentPlan | null = null;
  let planError: string | null = null;
  if (row.status === "AGREED" || settled) {
    try {
      plan = await planFor(row, await paidOf(row.id));
    } catch {
      planError = "rate_engine_unavailable";
    }
  }
  const names = new Map<string, string>([[row.borrower.id, row.borrower.shopName]]);
  for (const g of row.guarantees) names.set(g.guarantor.id, g.guarantor.shopName);
  const isBorrower = row.borrowerProfileId === viewerShopId;
  const defaulted = row.events.find((e) => e.type === "DEFAULTED");

  return {
    loanRequestId: row.id,
    status: row.status,
    mode: PAYOUT_MODE,
    modeMeaning: SETTLEMENT.payout_meaning,
    graceDays: SETTLEMENT.grace_days,
    termsHash: row.termsHash,
    amountBdt: Number(row.amountBdt),
    tenorDays: row.tenorDays,
    supplierId: row.supplierId,
    gates: live?.gates ?? ((disbursement?.gates ?? []) as unknown as Gate[]),
    gatesFrom: live ? "LIVE" : disbursement ? "AT_PAYOUT" : "NONE",
    supplier: live?.supplier ?? (disbursement ? { supplier_id: disbursement.supplierId, name: disbursement.supplierName, wallet: disbursement.payeeWallet } : null),
    canRelease: isBorrower && row.status === "AGREED" && !!live && live.gates.every((g) => g.ok),
    canRepay: isBorrower && row.status === "DISBURSED",
    /** Demo-only (DEMO_AUTOPILOT): auto-pay every instalment, or skip them and run the real default. */
    demo: autopilotEnabled() && isBorrower && row.status === "DISBURSED",
    defaultRules: { fineBps: DEFAULT_RULES.fine_bps, meaning: DEFAULT_RULES.meaning },
    default: defaulted ? defaultView(defaulted, names) : null,
    reschedule: settled ? await rescheduleView(row, viewerShopId) : null,
    disbursement: disbursement && {
      amountBdt: Number(disbursement.amountBdt),
      supplierName: disbursement.supplierName,
      payeeWallet: disbursement.payeeWallet,
      receiptHash: disbursement.receiptHash,
      releasedBy: names.get(disbursement.releasedByProfileId) ?? "",
      createdAt: disbursement.createdAt.toISOString(),
    },
    repayments: repayments.map((r) => ({
      id: r.id,
      amountBdt: Number(r.amountBdt),
      receiptHash: r.receiptHash,
      split: (r.plan as { payment?: RepaymentPlan["payment"] }).payment ?? null,
      createdAt: r.createdAt.toISOString(),
    })),
    disbursedAt: row.disbursedAt?.toISOString() ?? null,
    graceEndsAt: row.graceEndsAt?.toISOString() ?? null,
    guarantorNames: Object.fromEntries((plan?.guarantors ?? []).map((g) => [g.guarantor_id, names.get(g.guarantor_id) ?? g.guarantor_id])),
    plan,
    planError,
  };
}

export type SettlementView = Awaited<ReturnType<typeof settlementView>>;

type DefaultPayload = { settlement?: DefaultSettlement; outstanding_bdt?: number; demo?: boolean; evaluated_as_of?: string };

/** A DEFAULTED event as shown: the engine's decision, with shop names. Older events (before the guarantee call
 * existed) carry no settlement and show only what was owed. */
function defaultView(e: { id: string; createdAt: Date; payload: unknown }, names: Map<string, string>) {
  const p = e.payload as DefaultPayload;
  return {
    at: e.createdAt.toISOString(),
    demo: !!p.demo,
    evaluatedAsOf: p.evaluated_as_of ?? null,
    outstandingBdt: p.settlement?.outstanding_bdt ?? p.outstanding_bdt ?? 0,
    settlement: p.settlement
      ? { ...p.settlement, guarantors: p.settlement.guarantors.map((g) => ({ ...g, name: names.get(g.guarantor_id) ?? g.guarantor_id })) }
      : null,
  };
}

/** Every defaulted neighbour loan the shop borrowed or backed (accepted by the clearing), newest first. */
export async function defaultsFor(shopId: string) {
  const rows = await prisma.loanRequest.findMany({
    where: {
      status: "DEFAULTED",
      OR: [{ borrowerProfileId: shopId }, { guarantees: { some: { guarantorProfileId: shopId, status: "ACCEPTED" } } }],
    },
    include: {
      borrower: { select: { id: true, shopName: true } },
      guarantees: { select: { guarantor: { select: { id: true, shopName: true } } } },
      disbursement: { select: { supplierName: true } },
      events: { where: { type: "DEFAULTED" }, take: 1 },
    },
    orderBy: { closedAt: "desc" },
    take: 100,
  });
  const items = [];
  for (const r of rows) {
    const role = r.borrowerProfileId === shopId ? "BORROWER" : "GUARANTOR";
    if (role === "GUARANTOR" && !acceptedOf(r.clearing as Clearing | null).some((a) => a.guarantor_id === shopId)) continue;
    const ev = r.events[0];
    if (!ev) continue;
    const names = new Map<string, string>([[r.borrower.id, r.borrower.shopName]]);
    for (const g of r.guarantees) names.set(g.guarantor.id, g.guarantor.shopName);
    const view = defaultView(ev, names);
    items.push({
      loanRequestId: r.id, role, borrowerName: r.borrower.shopName, supplierName: r.disbursement?.supplierName ?? null,
      amountBdt: Number(r.amountBdt), tenorDays: r.tenorDays, disbursedAt: r.disbursedAt?.toISOString() ?? null,
      ...view,
      mine: view.settlement?.guarantors.find((g) => g.guarantor_id === shopId) ?? null,
    });
  }
  return { mode: PAYOUT_MODE, fineBps: DEFAULT_RULES.fine_bps, meaning: DEFAULT_RULES.meaning, items };
}

export type DefaultsView = Awaited<ReturnType<typeof defaultsFor>>;

// ---------------------------------------------------------------- History: the shop's own test-ledger movements

export interface LedgerEntry {
  id: string;
  at: string;
  kind: "PAYOUT" | "REPAYMENT" | "DEFAULT";
  loanRequestId: string;
  role: "BORROWER" | "GUARANTOR";
  borrowerName: string;
  supplierName: string | null;
  amountBdt: number;
  principalBdt: number | null;
  feesBdt: number[] | null;
  /** The viewer's own part: its fee from a repayment, or the principal it carries after a default (engine values). */
  myPartBdt: number | null;
  outstandingBdt: number | null;
  receiptHash: string | null;
}

export interface LedgerLoan {
  id: string;
  role: "BORROWER" | "GUARANTOR";
  status: string;
  borrowerName: string;
  supplierName: string | null;
  amountBdt: number;
  tenorDays: number;
  clearedRateBps: number | null;
  myShareBps: number | null;
  myFeeBdt: number | null;
  paidBdt: number;
  outstandingBdt: number | null;
  payments: number;
  disbursedAt: string | null;
  closedAt: string | null;
  createdAt: string;
}

type StoredPlan = { payment?: { principal_bdt: number; fees_bdt: number[] } | null; paid_bdt?: number; outstanding_bdt?: number };

/**
 * Every payout, repayment and default on neighbour loans the shop borrowed or backed, newest first. Amounts are the
 * stored ledger rows; splits are the engine's, saved with each row; totals are Postgres SUMs.
 */
export async function ledgerFor(shopId: string) {
  const rows = await prisma.loanRequest.findMany({
    where: {
      status: { in: ["AGREED", ...SETTLED_STATUSES] },
      OR: [{ borrowerProfileId: shopId }, { guarantees: { some: { guarantorProfileId: shopId, status: "ACCEPTED" } } }],
    },
    include: {
      borrower: { select: { shopName: true } },
      disbursement: true,
      repayments: { orderBy: { createdAt: "asc" } },
      events: { where: { type: "DEFAULTED" } },
    },
    orderBy: { createdAt: "desc" },
    take: 100,
  });

  const entries: LedgerEntry[] = [];
  const loans: LedgerLoan[] = [];
  for (const r of rows) {
    const role = r.borrowerProfileId === shopId ? "BORROWER" : "GUARANTOR";
    const accepted = acceptedOf((r.clearing ?? null) as Clearing | null);
    const mineAt = accepted.findIndex((a) => a.guarantor_id === shopId);
    // Invited but not chosen by the clearing: no money of theirs is involved.
    if (role === "GUARANTOR" && mineAt < 0) continue;
    const base = { loanRequestId: r.id, role, borrowerName: r.borrower.shopName, supplierName: r.disbursement?.supplierName ?? null } as const;

    if (r.disbursement) {
      const d = r.disbursement;
      entries.push({
        ...base, id: d.id, at: d.createdAt.toISOString(), kind: "PAYOUT", amountBdt: Number(d.amountBdt),
        principalBdt: null, feesBdt: null, myPartBdt: null, outstandingBdt: null, receiptHash: d.receiptHash,
      });
    }
    for (const p of r.repayments) {
      const plan = p.plan as StoredPlan;
      entries.push({
        ...base, id: p.id, at: p.createdAt.toISOString(), kind: "REPAYMENT", amountBdt: Number(p.amountBdt),
        principalBdt: plan.payment?.principal_bdt ?? null, feesBdt: plan.payment?.fees_bdt ?? null,
        myPartBdt: role === "GUARANTOR" ? plan.payment?.fees_bdt[mineAt] ?? null : null,
        outstandingBdt: plan.outstanding_bdt ?? null, receiptHash: p.receiptHash,
      });
    }
    for (const e of r.events) {
      const d = e.payload as { outstanding_bdt?: number; at_risk?: { guarantor_id: string; at_risk_bdt: number }[] };
      entries.push({
        ...base, id: e.id, at: e.createdAt.toISOString(), kind: "DEFAULT", amountBdt: d.outstanding_bdt ?? 0,
        principalBdt: null, feesBdt: null,
        myPartBdt: role === "GUARANTOR" ? d.at_risk?.find((a) => a.guarantor_id === shopId)?.at_risk_bdt ?? null : null,
        outstandingBdt: d.outstanding_bdt ?? null, receiptHash: null,
      });
    }
    const last = r.repayments.at(-1)?.plan as StoredPlan | undefined;
    loans.push({
      id: r.id, role, status: r.status, borrowerName: r.borrower.shopName, supplierName: r.disbursement?.supplierName ?? null,
      amountBdt: Number(r.amountBdt), tenorDays: r.tenorDays, clearedRateBps: r.clearedRateBps,
      myShareBps: mineAt >= 0 ? accepted[mineAt].accepted_share_bps : null, myFeeBdt: mineAt >= 0 ? accepted[mineAt].fee_bdt : null,
      paidBdt: last?.paid_bdt ?? 0, outstandingBdt: last?.outstanding_bdt ?? null, payments: r.repayments.length,
      disbursedAt: r.disbursedAt?.toISOString() ?? null, closedAt: r.closedAt?.toISOString() ?? null, createdAt: r.createdAt.toISOString(),
    });
  }
  entries.sort((a, b) => b.at.localeCompare(a.at));

  const [borrowed, repaid] = await Promise.all([
    prisma.loanDisbursement.aggregate({ where: { loanRequest: { borrowerProfileId: shopId } }, _sum: { amountBdt: true }, _count: { _all: true } }),
    prisma.loanRepayment.aggregate({ where: { loanRequest: { borrowerProfileId: shopId } }, _sum: { amountBdt: true }, _count: { _all: true } }),
  ]);
  return {
    mode: PAYOUT_MODE,
    entries,
    loans,
    totals: {
      borrowedBdt: Number(borrowed._sum.amountBdt ?? 0),
      payouts: borrowed._count._all,
      repaidBdt: Number(repaid._sum.amountBdt ?? 0),
      repayments: repaid._count._all,
      backed: loans.filter((l) => l.role === "GUARANTOR").length,
    },
  };
}

export type Ledger = Awaited<ReturnType<typeof ledgerFor>>;

/** One shop's guarantee exposure across its neighbour loans; every figure comes from the engine. */
export async function exposureFor(shopId: string, organizationId: string) {
  const rows = await prisma.loanRequest.findMany({
    where: {
      status: { in: ["BIDDING", "LOCKED", "AGREED", ...SETTLED_STATUSES] },
      guarantees: { some: { guarantorProfileId: shopId, status: "ACCEPTED" } },
    },
    include: { borrower: { select: { shopName: true } } },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  const items: { loanRequestId: string; borrowerName: string; status: string; stage: string; stakeBdt: number; atRiskBdt: number; feeBdt: number; feeEarnedBdt: number; standing: string | null; shareBps: number; rateBps: number }[] = [];
  for (const r of rows) {
    const clearing = (r.clearing ?? null) as Clearing | null;
    const mine = clearing?.bids.find((b) => b.guarantor_id === shopId && b.accepted);
    if (!mine) continue;
    let atRisk = 0;
    let earned = 0;
    let standing: string | null = null;
    if ((SETTLED_STATUSES as readonly string[]).includes(r.status)) {
      const plan = await planFor(r, await paidOf(r.id));
      const g = plan.guarantors.find((x) => x.guarantor_id === shopId);
      atRisk = g?.at_risk_bdt ?? 0;
      earned = g?.fee_earned_bdt ?? 0;
      standing = plan.standing;
    }
    items.push({
      loanRequestId: r.id, borrowerName: r.borrower.shopName, status: r.status,
      // BIDDING = provisional (the round is still open); LOCKED/AGREED = committed, not yet paid out.
      stage: r.status, stakeBdt: r.status === "REPAID" ? 0 : mine.amount_bdt, atRiskBdt: atRisk,
      feeBdt: mine.fee_bdt, feeEarnedBdt: earned, standing, shareBps: mine.accepted_share_bps, rateBps: mine.rate_bps,
    });
  }
  const statement = await latestStatement(shopId, organizationId);
  const summary = await callPythonBackend<{
    totals: { stake_bdt: number; at_risk_bdt: number; fee_bdt: number; fee_earned_bdt: number };
    by_stage: Record<string, { count: number; stake_bdt: number; at_risk_bdt: number; fee_bdt: number; fee_earned_bdt: number }>;
    avg_30d_inflow_bdt: number | null;
    at_risk_to_30d_inflow: number | null;
  }>("/api/kendra/peer-exposure", {
    items: items.map((i) => ({
      loan_request_id: i.loanRequestId, stage: i.stage, stake_bdt: i.stakeBdt, at_risk_bdt: i.atRiskBdt,
      fee_bdt: i.feeBdt, fee_earned_bdt: i.feeEarnedBdt,
    })),
    statement,
  });
  return { items, summary, mode: PAYOUT_MODE };
}
