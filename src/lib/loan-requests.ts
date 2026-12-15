import "server-only";
import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { latestStatement, type LoanFields } from "@/lib/shop-loan";
import { ensureWallet, post as walletPost } from "@/lib/wallet";
import { assertShopsApprovedInTx, commitmentFail, ShopStatusError, lockShopsInTx, shopBlockOf } from "@/lib/shop-status";
import { callPythonBackend, PythonBackendError } from "@/lib/zerotrust";
import RATE_TABLE from "../../docs/superpowers/contracts/rate-table-v1.2.json";

/** ADR-0008 bidding rules, read from the contract pack (never re-typed here). */
export const BIDDING = RATE_TABLE.bidding;
export const RATE_TABLE_VERSION = RATE_TABLE.version;
const HOUR = 3_600_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

export const OPEN_STATUSES = ["INVITING", "BIDDING", "LOCKED"] as const;
/** Demo-only autopilot switch (src/lib/loan-autopilot.ts); never on for a public host. */
export const autopilotEnabled = () => process.env.DEMO_AUTOPILOT === "true";
/** Paid out to the supplier (ADR-0008 Option A: test ledger only) and after. */
export const SETTLED_STATUSES = ["DISBURSED", "REPAID", "DEFAULTED"] as const;
export const SETTLEMENT = RATE_TABLE.settlement;

/** What the Python engine returns for one round (api/core/risk_engine.clear_bids). Displayed, never recomputed. */
export interface Clearing {
  status: "LOCKED" | "DEFICIT" | "OVER_RATE" | "NO_DEAL";
  round: number;
  covered_bps: number;
  weighted_rate_bps: number | null;
  total_rate_bps: number;
  borrower_interest_bdt: number;
  amount_bdt: number;
  bids: {
    bid_id: string;
    guarantor_id: string;
    share_bps: number;
    rate_bps: number;
    /** Final-round fair split: the rate bid, when rate_bps (the rate paid) was capped at the ceiling. */
    bid_rate_bps?: number;
    accepted_share_bps: number;
    accepted: boolean;
    amount_bdt: number;
    fee_bdt: number;
    weighted_contribution_bps: number;
  }[];
  next_round_hint: { deficit_bps?: number; excess_rate_bps?: number; ceiling_bps?: number | null } | null;
  /** FAIR_SPLIT = the last round was settled by the engine (rate-table final_round), not taken as bid. */
  method?: "BIDS" | "FAIR_SPLIT";
  adjustment?: { shares_scaled_from_bps?: number; rate_ceiling_bps?: number } | null;
  version: string;
}

export interface RateQuote {
  eligible: boolean;
  total_rate_bps: number | null;
  band: string | null;
  reasons: string[];
  dscr: number | null;
  cv: number | null;
  inputs_hash: string;
  version: string;
  risk_status: string;
}

// ---------------------------------------------------------------- validation (trust boundary: the browser)

export function parseGuarantorIds(value: unknown): string[] | { error: string } {
  if (!Array.isArray(value) || !value.every(isUuid)) return { error: "invalid_guarantors" };
  const ids = [...new Set(value as string[])];
  if (ids.length < BIDDING.min_guarantors || ids.length > BIDDING.max_guarantors) return { error: "invalid_guarantors" };
  return ids;
}

export function parseBid(body: Record<string, unknown>): { shareBps: number; rateBps: number } | { error: string } {
  const { share_bps, rate_bps } = body;
  if (typeof share_bps !== "number" || !Number.isInteger(share_bps) ||
      share_bps < BIDDING.min_share_bps || share_bps > BIDDING.single_guarantor_cap_bps) return { error: "invalid_share" };
  if (typeof rate_bps !== "number" || !Number.isInteger(rate_bps) || rate_bps < 0 || rate_bps > BIDDING.max_bid_rate_bps)
    return { error: "invalid_rate" };
  return { shareBps: share_bps, rateBps: rate_bps };
}

// ---------------------------------------------------------------- loading

const PARTY = { select: { id: true, shopName: true, shopAddress: true } } as const;
export const DETAIL_INCLUDE = {
  borrower: PARTY,
  guarantees: {
    orderBy: { createdAt: "asc" },
    select: { id: true, status: true, guarantorProfileId: true, respondedAt: true, guarantor: PARTY },
  },
  bids: { orderBy: { createdAt: "asc" } },
  events: { orderBy: { createdAt: "asc" } },
  consents: { orderBy: { createdAt: "asc" } },
  views: { orderBy: { lastViewedAt: "desc" }, include: { profile: PARTY } },
  autoBids: true,
  appeals: { select: { id: true, status: true, createdAt: true } },
} satisfies Prisma.LoanRequestInclude;
export type LoanRequestRow = Prisma.LoanRequestGetPayload<{ include: typeof DETAIL_INCLUDE }>;

export const loadRequest = (id: string) => prisma.loanRequest.findUnique({ where: { id }, include: DETAIL_INCLUDE });

/** The caller's place in a request: the borrower, an accepted member, a still-pending invitee, or none (→ 404). */
export function roleOf(row: Pick<LoanRequestRow, "borrowerProfileId" | "guarantees">, shopId: string) {
  if (row.borrowerProfileId === shopId) return "BORROWER" as const;
  const g = row.guarantees.find((x) => x.guarantorProfileId === shopId);
  if (g?.status === "ACCEPTED") return "MEMBER" as const;
  if (g?.status === "PENDING") return "INVITED" as const;
  return null;
}

const members = (row: Pick<LoanRequestRow, "guarantees">) =>
  row.guarantees.filter((g) => g.status === "ACCEPTED").map((g) => g.guarantorProfileId);

/** Each member's latest live bid (an earlier round's bid carries forward until it is replaced or withdrawn). */
export function latestBids(row: Pick<LoanRequestRow, "guarantees" | "bids">, statuses: readonly string[] = ["ACTIVE"]) {
  const ids = new Set(members(row));
  const latest = new Map<string, LoanRequestRow["bids"][number]>();
  for (const b of row.bids) {
    if (!statuses.includes(b.status) || !ids.has(b.guarantorProfileId)) continue;
    const cur = latest.get(b.guarantorProfileId);
    if (!cur || b.round > cur.round || (b.round === cur.round && b.createdAt > cur.createdAt)) latest.set(b.guarantorProfileId, b);
  }
  return [...latest.values()];
}

export async function runClearing(
  row: Pick<LoanRequestRow, "amountBdt" | "totalRateBps" | "round">,
  bids: { id: string; guarantorProfileId: string; shareBps: number; rateBps: number; createdAt: Date }[],
): Promise<Clearing> {
  return callPythonBackend<Clearing>("/api/kendra/clear-bids", {
    amount_bdt: Number(row.amountBdt),
    total_rate_bps: row.totalRateBps,
    round: Math.max(row.round, 1),
    bids: bids.map((b) => ({
      bid_id: b.id,
      guarantor_id: b.guarantorProfileId,
      share_bps: b.shareBps,
      rate_bps: b.rateBps,
      placed_at: b.createdAt.getTime() / 1000,
    })),
  });
}

export function event(
  tx: Prisma.TransactionClient,
  loanRequestId: string,
  round: number,
  actorKind: "SHOP" | "RATE_ENGINE" | "CLEARING" | "SYSTEM",
  type: string,
  payload: Record<string, unknown> = {},
  actorProfileId: string | null = null,
) {
  return tx.bidEvent.create({
    data: { loanRequestId, round, actorKind, type, actorProfileId, payload: payload as Prisma.InputJsonValue },
  });
}

/** Stable hash of the cleared terms every party signs (sorted keys, so the same terms always hash the same). */
export function termsHashOf(row: Pick<LoanRequestRow, "id" | "amountBdt" | "tenorDays" | "totalRateBps">, clearing: Clearing) {
  const terms = {
    loan_request_id: row.id,
    amount_bdt: Number(row.amountBdt),
    tenor_days: row.tenorDays,
    total_rate_bps: row.totalRateBps,
    weighted_rate_bps: clearing.weighted_rate_bps,
    borrower_interest_bdt: clearing.borrower_interest_bdt,
    accepted: clearing.bids
      .filter((b) => b.accepted)
      .map((b) => ({ guarantor_id: b.guarantor_id, share_bps: b.accepted_share_bps, rate_bps: b.rate_bps, fee_bdt: b.fee_bdt }))
      .sort((a, b) => a.guarantor_id.localeCompare(b.guarantor_id)),
    version: clearing.version,
  };
  return canonicalHash(terms);
}

const canonical = (v: unknown): string =>
  Array.isArray(v)
    ? `[${v.map(canonical).join(",")}]`
    : v && typeof v === "object"
      ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(",")}}`
      : JSON.stringify(v);

/** sha256 of sorted-key JSON: the same content always gives the same hash (terms, payout and repayment receipts). */
export const canonicalHash = (value: unknown) => "0x" + createHash("sha256").update(canonical(value)).digest("hex");

// ---------------------------------------------------------------- repayment plan (engine: api/core/risk_engine.peer_repayment_plan)

export interface RepaymentPlan {
  version: string;
  principal_bdt: number;
  interest_bdt: number;
  gross_bdt: number;
  paid_bdt: number;
  outstanding_bdt: number;
  principal_repaid_bdt: number;
  interest_paid_bdt: number;
  principal_outstanding_bdt: number;
  installment_count: number;
  installment: { amount_bdt: number; principal_bdt: number; fees_bdt: number[] };
  guarantors: { guarantor_id: string; accepted_share_bps: number; fee_bdt: number; fee_earned_bdt: number; fee_pending_bdt: number; at_risk_bdt: number }[];
  schedule: { rows: { n: number; amount_bdt: number; due_at: number | null; status: string; outstanding_bdt?: number }[]; next_due_bdt: number; next_due_at: number | null };
  default_preview: { after_installments: number; paid_bdt: number; principal_outstanding_bdt: number; at_risk_bdt: number[] }[];
  standing: "CURRENT" | "LATE" | "DEFAULT" | "REPAID";
  arrears_bdt: number;
  expected_paid_bdt: number;
  due_at: number | null;
  grace_days: number;
  grace_ends_at: number | null;
  payment: { amount_bdt: number; principal_bdt: number; fees_bdt: number[] } | null;
}

export const acceptedOf = (clearing: Clearing | null) =>
  (clearing?.bids ?? []).filter((b) => b.accepted)
    .map((b) => ({ guarantor_id: b.guarantor_id, accepted_share_bps: b.accepted_share_bps, fee_bdt: b.fee_bdt }));

/** Total repaid so far: a Postgres numeric SUM (exact), not arithmetic here. */
export async function paidOf(loanRequestId: string, db: Prisma.TransactionClient = prisma) {
  const s = await db.loanRepayment.aggregate({ where: { loanRequestId }, _sum: { amountBdt: true } });
  return s._sum.amountBdt ? Number(s._sum.amountBdt) : 0;
}

export function planFor(
  row: Pick<LoanRequestRow, "amountBdt" | "tenorDays" | "clearing" | "disbursedAt">,
  paidBdt: number,
  now = new Date(),
  paymentBdt?: number,
) {
  return callPythonBackend<RepaymentPlan>("/api/kendra/peer-repayment-plan", {
    amount_bdt: Number(row.amountBdt),
    tenor_days: row.tenorDays,
    accepted: acceptedOf(row.clearing as Clearing | null),
    paid_bdt: paidBdt,
    start_ts: row.disbursedAt ? row.disbursedAt.getTime() / 1000 : null,
    now_ts: now.getTime() / 1000,
    ...(paymentBdt === undefined ? {} : { payment_bdt: paymentBdt }),
  });
}

// ---------------------------------------------------------------- creating a request

type Fail = { error: string; status: number; extra?: Record<string, unknown> };

/**
 * Creates a neighbour-bid request: checks the invoice, documents and neighbours belong to this shop's community, gets
 * the total rate from the engine, and invites the neighbours. Used by POST /api/loan-requests and by asking again
 * after NO_DEAL / EXPIRED (appealOf), so both paths run the same checks.
 */
/** What the engine says about the shop's next loan (api/core/risk_engine.loan_ceiling). */
export interface LoanCeiling {
  version: string;
  cycle: number;
  ceiling_bdt: number;
  next_if_on_time_bdt: number;
  max_ceiling_bdt: number;
  blocked: boolean;
  steps: { outcome: "ON_TIME" | "LATE" | "DEFAULTED"; ceiling_bdt: number }[];
}

/**
 * Each closed loan of the shop, oldest first: ON_TIME when repaid by its original due date and never rescheduled,
 * LATE when repaid after it (or rescheduled), DEFAULTED. The engine turns that into the next ceiling.
 */
export async function ceilingFor(profileId: string) {
  const loans = await prisma.loanRequest.findMany({
    where: { borrowerProfileId: profileId, status: { in: ["REPAID", "DEFAULTED"] } },
    orderBy: { closedAt: "asc" },
    select: { status: true, closedAt: true, disbursedAt: true, tenorDays: true, rescheduledCount: true },
  });
  const outcomes = loans.map((l) =>
    l.status === "DEFAULTED" ? "DEFAULTED"
      : l.rescheduledCount === 0 && l.disbursedAt && l.closedAt && l.closedAt.getTime() <= l.disbursedAt.getTime() + l.tenorDays * 86_400_000
        ? "ON_TIME" : "LATE");
  return callPythonBackend<LoanCeiling>("/api/kendra/loan-ceiling", { outcomes });
}

export async function createLoanRequest(input: {
  shop: { id: string; status: string; community: string };
  organizationId: string;
  fields: LoanFields;
  guarantorIds: string[];
  appealOf?: { id: string; note: string };
}): Promise<{ id: string } | Fail> {
  const { shop, fields, guarantorIds } = input;
  const block = shopBlockOf(shop.status);
  if (block) return block;
  if (guarantorIds.includes(shop.id)) return { error: "cannot_guarantee_self", status: 400 };

  const open = await prisma.loanRequest.count({ where: { borrowerProfileId: shop.id, status: { in: [...OPEN_STATUSES, "AGREED", "DISBURSED"] } } });
  if (open > 0) return { error: "open_request_exists", status: 409 };

  const [invoice, documents, guarantors, financed] = await Promise.all([
    prisma.invoiceDocument.findFirst({ where: { id: fields.invoiceId, profileId: shop.id }, select: { id: true } }),
    fields.documentIds.length
      ? prisma.requestDocument.findMany({ where: { id: { in: fields.documentIds }, profileId: shop.id }, select: { id: true } })
      : Promise.resolve([]),
    prisma.shopProfile.findMany({
      where: { id: { in: guarantorIds }, community: shop.community, status: "APPROVED" },
      select: { id: true },
    }),
    prisma.loanRequest.count({ where: { invoiceId: fields.invoiceId, status: { in: [...SETTLED_STATUSES] } } }),
  ]);
  if (!invoice) return { error: "INVOICE_NOT_FOUND", status: 404 };
  if (financed) return { error: "INVOICE_ALREADY_FINANCED", status: 409 };
  if (documents.length !== fields.documentIds.length) return { error: "DOCUMENT_NOT_FOUND", status: 404 };
  if (guarantors.length !== guarantorIds.length) return { error: "guarantor_not_available", status: 400 };

  // ADR-0009: a borrower in an ACTIVE group borrows with its own group as guarantors.
  const group = await prisma.groupMember.findFirst({
    where: { profileId: shop.id, status: "ACTIVE", group: { status: "ACTIVE" } },
    select: { group: { select: { members: { where: { status: "ACTIVE" }, select: { profileId: true } } } } },
  });
  if (group && !guarantorIds.every((g) => group.group.members.some((m) => m.profileId === g))) {
    return { error: "guarantor_not_in_group", status: 400 };
  }

  // ADR-0009 progressive lending: the engine's ceiling from this shop's past loans.
  let ceiling: LoanCeiling;
  try {
    ceiling = await ceilingFor(shop.id);
  } catch {
    return { error: "rate_engine_unavailable", status: 502 };
  }
  if (ceiling.blocked) return { error: "LOAN_BLOCKED_AFTER_DEFAULT", status: 403, extra: { ceiling } };
  if (fields.amountBdt > ceiling.ceiling_bdt) return { error: "ABOVE_LOAN_CEILING", status: 422, extra: { ceiling } };

  const statement = await latestStatement(shop.id, input.organizationId);
  if (!statement) return { error: "SALES_HISTORY_REQUIRED", status: 409 };

  let rate: RateQuote;
  try {
    rate = await callPythonBackend<RateQuote>("/api/kendra/rate-quote", {
      borrower_statement: statement,
      amount_bdt: fields.amountBdt,
      tenor_days: fields.tenorDays,
      supplier_id: fields.supplierId,
    });
  } catch (e) {
    const status = e instanceof PythonBackendError ? e.status : 502;
    return { error: "rate_engine_unavailable", status: status >= 500 ? 502 : status };
  }
  if (!rate.eligible || rate.total_rate_bps === null) {
    return { error: "NOT_ELIGIBLE", status: 422, extra: { reasons: rate.reasons, dscr: rate.dscr, cv: rate.cv } };
  }

  const purpose = fields.note.trim();
  const amount = new Prisma.Decimal(fields.amountBdt.toFixed(2));
  return prisma.$transaction(async (tx) => {
    // Re-checked under lock: a suspension committed after the pre-check above still blocks the insert.
    await assertShopsApprovedInTx(tx, [shop.id]);
    const row = await tx.loanRequest.create({
      data: {
        borrowerProfileId: shop.id,
        amountBdt: amount,
        tenorDays: fields.tenorDays,
        purpose,
        invoiceId: fields.invoiceId,
        supplierId: fields.supplierId,
        documentIds: fields.documentIds,
        totalRateBps: rate.total_rate_bps!,
        rateBand: rate.band ?? "",
        rateReasons: rate.reasons,
        rateDscr: rate.dscr === null ? null : new Prisma.Decimal(rate.dscr),
        rateEngineVersion: rate.version,
        rateInputsHash: rate.inputs_hash,
        expiresAt: new Date(Date.now() + BIDDING.invite_hours * HOUR),
        appealOfId: input.appealOf?.id ?? null,
        appealNote: input.appealOf?.note ?? null,
      },
      select: { id: true },
    });
    await event(tx, row.id, 0, "RATE_ENGINE", "RATE_SET", { ...rate });
    if (input.appealOf) {
      await event(tx, row.id, 0, "SHOP", "APPEAL_OF", { previous_id: input.appealOf.id, note: input.appealOf.note }, shop.id);
      await event(tx, input.appealOf.id, 0, "SHOP", "APPEALED", { new_id: row.id, note: input.appealOf.note }, shop.id);
    }
    for (const gid of guarantorIds) {
      await tx.guaranteeRequest.create({
        data: {
          borrowerProfileId: shop.id,
          guarantorProfileId: gid,
          amountBdt: amount,
          tenorDays: fields.tenorDays,
          message: purpose,
          loanRequestId: row.id,
        },
      });
      await event(tx, row.id, 0, "SHOP", "INVITED", { guarantor_id: gid }, shop.id);
    }
    return row;
  }).catch((e: unknown) => {
    const blocked = commitmentFail(e);
    if (blocked) return blocked;
    throw e;
  });
}

// ---------------------------------------------------------------- state changes

/** INVITING → BIDDING (round 1). Pending invites are closed: the group is who accepted. Idempotent. */
export async function openBidding(id: string, actorProfileId: string | null) {
  const now = new Date();
  return prisma.$transaction(async (tx) => {
    if (actorProfileId) await assertShopsApprovedInTx(tx, [actorProfileId]);
    const accepted = await tx.guaranteeRequest.count({ where: { loanRequestId: id, status: "ACCEPTED" } });
    if (accepted < BIDDING.min_guarantors) return "too_few_guarantors" as const;
    const moved = await tx.loanRequest.updateMany({
      where: { id, status: "INVITING" },
      data: { status: "BIDDING", round: 1, roundDeadline: new Date(now.getTime() + BIDDING.round_hours * HOUR) },
    });
    if (moved.count === 0) return "not_inviting" as const;
    await tx.guaranteeRequest.updateMany({
      where: { loanRequestId: id, status: "PENDING" },
      data: { status: "CANCELLED", respondedAt: now },
    });
    await event(tx, id, 1, actorProfileId ? "SHOP" : "SYSTEM", "BIDDING_OPENED", { members: accepted }, actorProfileId);
    return "ok" as const;
  }).catch((e: unknown) => {
    const blocked = commitmentFail(e);
    if (blocked) return blocked;
    throw e;
  }).then(async (r) => {
    if (r === "ok") await applyAutoBids(id).catch((e) => console.error("auto-bid failed", id, e));
    return r;
  });
}

/**
 * Places a bid for every member whose auto-bid rule is on and who has not bid in the current round themselves:
 * share = the rule's share, rate = the rule's rate (both inside the pack limits, checked when the rule is saved).
 * Logged as AUTO_BID. When that completes the round it is settled at once (rounds are capped, so this ends).
 */
export async function applyAutoBids(id: string): Promise<number> {
  const row = await loadRequest(id);
  if (!row || row.status !== "BIDDING" || (row.roundDeadline && row.roundDeadline <= new Date())) return 0;
  const memberIds = new Set(members(row));
  let placed = 0;
  for (const rule of row.autoBids) {
    if (!rule.active || !memberIds.has(rule.profileId)) continue;
    if (row.bids.some((b) => b.guarantorProfileId === rule.profileId && b.round === row.round && b.status === "ACTIVE")) continue;
    try {
      await prisma.$transaction(async (tx) => {
        const still = await tx.loanRequest.count({ where: { id, status: "BIDDING", round: row.round } });
        if (!still) return;
        // A suspended or unapproved member is skipped, never bid for (design §10).
        if (await lockShopsInTx(tx, [rule.profileId])) return;
        await tx.guaranteeBid.updateMany({
          where: { loanRequestId: id, guarantorProfileId: rule.profileId, round: { lt: row.round }, status: "ACTIVE" },
          data: { status: "SUPERSEDED" },
        });
        await tx.guaranteeBid.create({
          data: { loanRequestId: id, guarantorProfileId: rule.profileId, round: row.round, shareBps: rule.maxShareBps, rateBps: rule.minRateBps, source: "AUTO" },
        });
        await event(tx, id, row.round, "SYSTEM", "AUTO_BID", { share_bps: rule.maxShareBps, rate_bps: rule.minRateBps }, rule.profileId);
        placed += 1;
      });
    } catch (e) {
      // The member bid by hand at the same moment: their own bid wins.
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) throw e;
    }
  }
  if (placed) {
    await settleIfDue(id);
    await refreshLiveClearing(id);
  }
  return placed;
}

/**
 * Stores a member's bid for the current round, replacing its own earlier bids, and logs it. Shared by the bid form
 * and the demo autopilot (`autopilot: true` marks a bid the member did not type). Returns whether it replaced one.
 */
export async function saveBid(
  id: string,
  round: number,
  shopId: string,
  bid: { shareBps: number; rateBps: number },
  opts: { autopilot?: boolean } = {},
) {
  return prisma.$transaction(async (tx) => {
    await assertShopsApprovedInTx(tx, [shopId]);
    await tx.$queryRaw`SELECT id FROM loan_requests WHERE id = ${id}::uuid FOR UPDATE`;
    const current = await tx.loanRequest.findUnique({ where: { id }, select: { status: true, round: true } });
    if (!current || current.status !== "BIDDING" || current.round !== round) throw new ShopStatusError("round_closed", 409);
    const replaced = await tx.guaranteeBid.updateMany({
      where: { loanRequestId: id, guarantorProfileId: shopId, round, status: "ACTIVE" },
      data: { status: "SUPERSEDED" },
    });
    // Carry-forward bids from earlier rounds are replaced by this one.
    await tx.guaranteeBid.updateMany({
      where: { loanRequestId: id, guarantorProfileId: shopId, round: { lt: round }, status: "ACTIVE" },
      data: { status: "SUPERSEDED" },
    });
    await tx.guaranteeBid.create({
      data: { loanRequestId: id, guarantorProfileId: shopId, round, shareBps: bid.shareBps, rateBps: bid.rateBps, ...(opts.autopilot ? { source: "AUTO" } : {}) },
    });
    const payload = { share_bps: bid.shareBps, rate_bps: bid.rateBps, ...(opts.autopilot ? { autopilot: true } : {}) };
    await event(tx, id, round, opts.autopilot ? "SYSTEM" : "SHOP", replaced.count ? "BID_EDITED" : "BID_PLACED", payload, shopId);
    return replaced.count > 0;
  });
}

/** The shops that must sign locked terms: the borrower and every accepted guarantor. */
export function partiesOf(row: Pick<LoanRequestRow, "borrowerProfileId" | "clearing">) {
  const clearing = row.clearing as unknown as Clearing | null;
  return [row.borrowerProfileId, ...(clearing?.bids ?? []).filter((b) => b.accepted).map((b) => b.guarantor_id)];
}

/**
 * One party signs the locked terms; the last signature makes the request AGREED. Throws P2002 if already signed.
 * Shared by the Sign button and the demo autopilot (`autopilot: true` marks a signature the shop did not give).
 */
export async function signTerms(
  row: Pick<LoanRequestRow, "id" | "round" | "termsHash" | "borrowerProfileId" | "clearing">,
  shopId: string,
  opts: { autopilot?: boolean } = {},
) {
  const parties = new Set(partiesOf(row));
  await prisma.$transaction(async (tx) => {
    await assertShopsApprovedInTx(tx, [shopId]);
    await tx.$queryRaw`SELECT id FROM loan_requests WHERE id = ${row.id}::uuid FOR UPDATE`;
    const current = await tx.loanRequest.findUnique({ where: { id: row.id }, select: { status: true } });
    if (current?.status !== "LOCKED") throw new ShopStatusError("terms_not_locked", 409);
    await tx.loanConsent.create({
      data: { loanRequestId: row.id, profileId: shopId, role: shopId === row.borrowerProfileId ? "BORROWER" : "GUARANTOR", termsHash: row.termsHash! },
    });
    const payload = { terms_hash: row.termsHash, ...(opts.autopilot ? { autopilot: true } : {}) };
    await event(tx, row.id, row.round, opts.autopilot ? "SYSTEM" : "SHOP", "SIGNED", payload, shopId);
    const signed = await tx.loanConsent.count({ where: { loanRequestId: row.id } });
    if (signed >= parties.size) {
      const moved = await tx.loanRequest.updateMany({ where: { id: row.id, status: "LOCKED" }, data: { status: "AGREED" } });
      if (moved.count) await event(tx, row.id, row.round, "SYSTEM", "AGREED", { terms_hash: row.termsHash, settlement: "NOT_PRODUCED" });
    }
  });
}

/** Default group for asking again: whoever accepted last time, else everyone who was invited. */
export function previousGroup(row: Pick<LoanRequestRow, "guarantees">) {
  const accepted = members(row);
  return accepted.length >= BIDDING.min_guarantors ? accepted : row.guarantees.map((g) => g.guarantorProfileId).slice(0, BIDDING.max_guarantors);
}

/** After an invite is answered: open bidding by itself once nobody is left to answer and enough shops accepted. */
export async function afterInviteAnswered(loanRequestId: string) {
  const [pending, accepted] = await Promise.all([
    prisma.guaranteeRequest.count({ where: { loanRequestId, status: "PENDING" } }),
    prisma.guaranteeRequest.count({ where: { loanRequestId, status: "ACCEPTED" } }),
  ]);
  if (pending === 0 && accepted >= BIDDING.min_guarantors) await openBidding(loanRequestId, null);
}

/** Refreshes the provisional clearing shown while a round is open (the engine's verdict on the bids so far). */
export async function refreshLiveClearing(id: string) {
  const row = await loadRequest(id);
  if (!row || row.status !== "BIDDING") return;
  const clearing = await runClearing(row, latestBids(row));
  await prisma.loanRequest.updateMany({
    where: { id, status: "BIDDING", round: row.round },
    data: { clearing: clearing as unknown as Prisma.InputJsonValue },
  });
}

/**
 * Settles whatever is due: an overdue invite or consent window expires; a bidding round closes at its deadline or
 * as soon as every member has bid in it. Safe to call from any read, the cron and after every bid (idempotent:
 * every change is guarded by the status and round it started from).
 */
export async function settleIfDue(id: string, now = new Date()) {
  const row = await loadRequest(id);
  if (!row) return;

  if ((row.status === "INVITING" || row.status === "LOCKED") && row.expiresAt <= now) {
    await prisma.$transaction(async (tx) => {
      const moved = await tx.loanRequest.updateMany({ where: { id, status: row.status }, data: { status: "EXPIRED" } });
      if (moved.count === 0) return;
      await tx.guaranteeRequest.updateMany({ where: { loanRequestId: id, status: "PENDING" }, data: { status: "CANCELLED", respondedAt: now } });
      await event(tx, id, row.round, "SYSTEM", "EXPIRED", { from: row.status });
    });
    return;
  }
  if (row.status === "DISBURSED") {
    if (!row.graceEndsAt || row.graceEndsAt > now) return;
    if (await rescheduleHolds(id, row.round, now)) return;
    await defaultLoan(row, now, now);
    return;
  }
  if (row.status !== "BIDDING") return;

  const ids = members(row);
  const allBid = ids.length > 0 && ids.every((m) =>
    row.bids.some((b) => b.guarantorProfileId === m && b.round === row.round && b.status === "ACTIVE"));
  const overdue = row.roundDeadline !== null && row.roundDeadline <= now;
  if (!allBid && !overdue) return;

  const live = latestBids(row);
  const clearing = await runClearing(row, live);
  const json = clearing as unknown as Prisma.InputJsonValue;

  let advanced = false;
  await prisma.$transaction(async (tx) => {
    const guard = { id, status: "BIDDING", round: row.round };
    if (clearing.status === "LOCKED") {
      const moved = await tx.loanRequest.updateMany({
        where: guard,
        data: {
          status: "LOCKED",
          clearing: json,
          clearedRateBps: clearing.weighted_rate_bps,
          termsHash: termsHashOf(row, clearing),
          roundDeadline: null,
          expiresAt: new Date(now.getTime() + BIDDING.consent_hours * HOUR),
        },
      });
      if (moved.count === 0) return;
      const accepted = new Set(clearing.bids.filter((b) => b.accepted).map((b) => b.bid_id));
      for (const b of live) {
        await tx.guaranteeBid.update({ where: { id: b.id }, data: { status: accepted.has(b.id) ? "ACCEPTED" : "REJECTED" } });
      }
      await event(tx, id, row.round, "CLEARING", "LOCKED", { clearing, closed_by: allBid ? "ALL_BID" : "DEADLINE" });
    } else if (clearing.status === "NO_DEAL") {
      const moved = await tx.loanRequest.updateMany({ where: guard, data: { status: "NO_DEAL", clearing: json, roundDeadline: null } });
      if (moved.count === 0) return;
      await event(tx, id, row.round, "CLEARING", "NO_DEAL", { clearing });
    } else {
      const moved = await tx.loanRequest.updateMany({
        where: guard,
        data: { round: row.round + 1, clearing: json, roundDeadline: new Date(now.getTime() + BIDDING.round_hours * HOUR) },
      });
      if (moved.count === 0) return;
      advanced = true;
      await event(tx, id, row.round, "CLEARING", "ROUND_CLOSED", { clearing, closed_by: allBid ? "ALL_BID" : "DEADLINE" });
      await event(tx, id, row.round + 1, "CLEARING", clearing.status === "DEFICIT" ? "DEFICIT" : "REPRICE", {
        hint: clearing.next_round_hint,
        covered_bps: clearing.covered_bps,
        weighted_rate_bps: clearing.weighted_rate_bps,
      });
    }
  });
  if (advanced) await applyAutoBids(id).catch((e) => console.error("auto-bid failed", id, e));
}

// ---------------------------------------------------------------- default (rate table "default", engine: peer_default_settlement)

export const DEFAULT_RULES = RATE_TABLE.default;

/** What the engine decides for a defaulted loan. Stored in the DEFAULTED event as returned. */
export interface DefaultSettlement {
  version: string;
  fine_bps: number;
  outstanding_bdt: number;
  principal_outstanding_bdt: number;
  called_bdt: number;
  collected_bdt: number;
  shortfall_bdt: number;
  fine: { fine_bdt: number; collected_bdt: number; unpaid_bdt: number };
  guarantors: { guarantor_id: string; accepted_share_bps: number; called_bdt: number; collected_bdt: number; shortfall_bdt: number; fee_lost_bdt: number; fine_share_bdt: number }[];
}

const tk = (n: number) => `৳${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * DISBURSED → DEFAULTED when the engine, asked at `asOf`, says the loan is in default. In one transaction: each
 * backer's guarantee is called (wallet debit up to its balance), the borrower is fined (debit up to its balance, paid
 * on to the backers), the engine's decision is logged, and every party gets an inbox notification. `asOf` is `now`
 * except for the demo button, which asks the engine about the day after grace ends (and says so in the log).
 */
export async function defaultLoan(row: LoanRequestRow, now: Date, asOf: Date, opts: { demo?: boolean } = {}) {
  const id = row.id;
  const paid = await paidOf(id);
  const plan = await planFor(row, paid, asOf);
  if (plan.standing !== "DEFAULT") return false;
  const accepted = acceptedOf(row.clearing as Clearing | null);
  const parties = [row.borrowerProfileId, ...accepted.map((a) => a.guarantor_id)];
  const names = new Map<string, string>([[row.borrower.id, row.borrower.shopName]]);
  for (const g of row.guarantees) names.set(g.guarantor.id, g.guarantor.shopName);

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM loan_requests WHERE id = ${id}::uuid FOR UPDATE`;
    const moved = await tx.loanRequest.updateMany({ where: { id, status: "DISBURSED" }, data: { status: "DEFAULTED", closedAt: now } });
    if (moved.count === 0) return false;
    for (const p of parties) await ensureWallet(p, tx);
    // Wallets locked in id order, so the balances the engine sees are the ones debited.
    const wallets = await tx.$queryRaw<{ profile_id: string; balance_bdt: Prisma.Decimal }[]>`
      SELECT profile_id::text, balance_bdt FROM wallets WHERE profile_id = ANY(${parties}::uuid[]) ORDER BY profile_id FOR UPDATE`;
    const balance = new Map(wallets.map((w) => [w.profile_id, Number(w.balance_bdt)]));
    const d = await callPythonBackend<DefaultSettlement>("/api/kendra/peer-default", {
      amount_bdt: Number(row.amountBdt),
      tenor_days: row.tenorDays,
      accepted,
      paid_bdt: paid,
      guarantor_balances_bdt: Object.fromEntries(accepted.map((a) => [a.guarantor_id, balance.get(a.guarantor_id) ?? 0])),
      borrower_balance_bdt: balance.get(row.borrowerProfileId) ?? 0,
    });
    const ref = `DEFAULT-${id.slice(0, 8).toUpperCase()}`;
    for (const g of d.guarantors) {
      if (g.collected_bdt > 0) {
        await walletPost(tx, { profileId: g.guarantor_id, kind: "GUARANTEE_CALL", amountBdt: g.collected_bdt, reference: ref, loanRequestId: id, counterpartyProfileId: row.borrowerProfileId, note: "Guarantee called: loan defaulted" });
      }
    }
    if (d.fine.collected_bdt > 0) {
      await walletPost(tx, { profileId: row.borrowerProfileId, kind: "FINE_OUT", amountBdt: d.fine.collected_bdt, reference: ref, loanRequestId: id, note: "Default fine" });
      for (const g of d.guarantors) {
        if (g.fine_share_bdt > 0) {
          await walletPost(tx, { profileId: g.guarantor_id, kind: "FINE_IN", amountBdt: g.fine_share_bdt, reference: ref, loanRequestId: id, counterpartyProfileId: row.borrowerProfileId, note: "Share of the borrower's default fine" });
        }
      }
    }
    await event(tx, id, row.round, "SYSTEM", "DEFAULTED", {
      outstanding_bdt: plan.outstanding_bdt,
      principal_outstanding_bdt: plan.principal_outstanding_bdt,
      at_risk: plan.guarantors.map((g) => ({ guarantor_id: g.guarantor_id, at_risk_bdt: g.at_risk_bdt })),
      grace_days: plan.grace_days,
      settlement: d,
      ...(opts.demo ? { demo: true, autopilot: true, evaluated_as_of: asOf.toISOString() } : {}),
    });

    const borrowerName = names.get(row.borrowerProfileId) ?? "";
    const demoEn = opts.demo ? " (demo: missed payments simulated)" : "";
    const demoBn = opts.demo ? " (ডেমো: কিস্তি না দেওয়া অনুকরণ)" : "";
    await tx.notification.createMany({
      data: [
        {
          profileId: row.borrowerProfileId, kind: "LOAN_DEFAULTED", loanRequestId: id,
          titleEn: `Your loan defaulted${demoEn}`, titleBn: `আপনার ঋণ খেলাপি হয়েছে${demoBn}`,
          bodyEn: `${tk(d.outstanding_bdt)} was unpaid. Your backers paid ${tk(d.collected_bdt)}. Fine ${tk(d.fine.fine_bdt)}: ${tk(d.fine.collected_bdt)} taken from your wallet, ${tk(d.fine.unpaid_bdt)} still owed.`,
          bodyBn: `${tk(d.outstanding_bdt)} বাকি ছিল। জামিনদাররা ${tk(d.collected_bdt)} দিয়েছেন। জরিমানা ${tk(d.fine.fine_bdt)}: ওয়ালেট থেকে ${tk(d.fine.collected_bdt)} কাটা হয়েছে, ${tk(d.fine.unpaid_bdt)} এখনো বাকি।`,
        },
        ...d.guarantors.map((g) => ({
          profileId: g.guarantor_id, kind: "GUARANTEE_CALLED", loanRequestId: id,
          titleEn: `Your guarantee for ${borrowerName} was called${demoEn}`,
          titleBn: `${borrowerName}-এর জামিন বাবদ টাকা কাটা হয়েছে${demoBn}`,
          bodyEn: `${borrowerName} did not repay. ${tk(g.collected_bdt)} of your ${tk(g.called_bdt)} share was taken from your wallet${g.shortfall_bdt > 0 ? ` (${tk(g.shortfall_bdt)} short)` : ""}. You receive ${tk(g.fine_share_bdt)} of the borrower's fine.`,
          bodyBn: `${borrowerName} ঋণ শোধ করেননি। আপনার ${tk(g.called_bdt)} অংশের মধ্যে ${tk(g.collected_bdt)} ওয়ালেট থেকে কাটা হয়েছে${g.shortfall_bdt > 0 ? ` (${tk(g.shortfall_bdt)} কম)` : ""}। ঋণগ্রহীতার জরিমানা থেকে আপনি পাবেন ${tk(g.fine_share_bdt)}।`,
        })),
      ],
    });
    return true;
  }, { timeout: 20_000 });
}

/**
 * ADR-0009 flexible loan: an open reschedule vote holds the default until it is decided. A vote whose window has
 * closed is marked EXPIRED here (and the borrower told), and the default goes ahead.
 */
export async function rescheduleHolds(loanRequestId: string, round: number, now = new Date()) {
  const open = await prisma.loanReschedule.findFirst({ where: { loanRequestId, status: "PENDING" } });
  if (!open) return false;
  if (open.voteDeadline > now) return true;
  await prisma.$transaction(async (tx) => {
    const moved = await tx.loanReschedule.updateMany({ where: { id: open.id, status: "PENDING" }, data: { status: "EXPIRED", decidedAt: now } });
    if (moved.count === 0) return;
    await event(tx, loanRequestId, round, "SYSTEM", "RESCHEDULE_EXPIRED", { reschedule_id: open.id, extra_days: open.extraDays });
    await tx.notification.create({ data: {
      profileId: open.requestedByProfileId, kind: "RESCHEDULE_EXPIRED", loanRequestId,
      titleEn: "Your reschedule request expired", titleBn: "আপনার কিস্তি পুনর্নির্ধারণের অনুরোধের মেয়াদ শেষ",
      bodyEn: "Not every guarantor voted in time. The original schedule stands.", bodyBn: "সব জামিনদার সময়মতো ভোট দেননি। আগের কিস্তির তালিকাই থাকছে।",
    } });
  });
  return false;
}

/** Demo button: treats the loan as if no more payments came and grace has ended, then runs the real default. */
export async function simulateDefault(id: string, shopId: string) {
  const row = await loadRequest(id);
  if (!row) return { error: "not_found", status: 404 } as const;
  if (row.borrowerProfileId !== shopId) return { error: "borrower_only", status: 403 } as const;
  if (row.status !== "DISBURSED" || !row.graceEndsAt) return { error: "not_repayable", status: 409 } as const;
  const now = new Date();
  if (await prisma.loanReschedule.count({ where: { loanRequestId: id, status: "PENDING" } })) return { error: "reschedule_pending", status: 409 } as const;
  const asOf = new Date(Math.max(now.getTime(), row.graceEndsAt.getTime() + 1000));
  const done = await defaultLoan(row, now, asOf, { demo: true });
  return done ? ({ ok: true } as const) : ({ error: "not_in_default", status: 409 } as const);
}

/** Requests whose clock has run out (for the cron and for list reads). */
export function dueWhere(now = new Date()): Prisma.LoanRequestWhereInput {
  return {
    OR: [
      { status: "BIDDING", roundDeadline: { lte: now } },
      { status: { in: ["INVITING", "LOCKED"] }, expiresAt: { lte: now } },
      { status: "DISBURSED", graceEndsAt: { lte: now } },
    ],
  };
}

// ---------------------------------------------------------------- API view

/** Counts only (no score): what each shop has done in neighbour loans so far. */
export interface Reputation {
  loansAgreed: number;
  loansRepaid: number;
  loansDefaulted: number;
  bidsWon: number;
  invitesAccepted: number;
  invitesDeclined: number;
}

export async function reputationOf(shopIds: string[]): Promise<Map<string, Reputation>> {
  const ids = [...new Set(shopIds)];
  const [loans, won, invites] = await Promise.all([
    prisma.loanRequest.groupBy({
      by: ["borrowerProfileId", "status"],
      where: { borrowerProfileId: { in: ids }, status: { in: ["AGREED", ...SETTLED_STATUSES] } },
      _count: { _all: true },
    }),
    prisma.guaranteeBid.groupBy({ by: ["guarantorProfileId"], where: { guarantorProfileId: { in: ids }, status: "ACCEPTED" }, _count: { _all: true } }),
    prisma.guaranteeRequest.groupBy({
      by: ["guarantorProfileId", "status"],
      where: { guarantorProfileId: { in: ids }, status: { in: ["ACCEPTED", "DECLINED"] } },
      _count: { _all: true },
    }),
  ]);
  const out = new Map<string, Reputation>(ids.map((id) => [id, {
    loansAgreed: 0, loansRepaid: 0, loansDefaulted: 0, bidsWon: 0, invitesAccepted: 0, invitesDeclined: 0,
  }]));
  for (const l of loans) {
    const r = out.get(l.borrowerProfileId)!;
    r.loansAgreed += l._count._all;
    if (l.status === "REPAID") r.loansRepaid += l._count._all;
    if (l.status === "DEFAULTED") r.loansDefaulted += l._count._all;
  }
  for (const w of won) out.get(w.guarantorProfileId)!.bidsWon = w._count._all;
  for (const i of invites) {
    const r = out.get(i.guarantorProfileId)!;
    if (i.status === "ACCEPTED") r.invitesAccepted = i._count._all;
    else r.invitesDeclined = i._count._all;
  }
  return out;
}

export function toDetailView(row: LoanRequestRow, viewerShopId: string, reputation?: Map<string, Reputation>) {
  const role = roleOf(row, viewerShopId);
  const clearing = (row.clearing ?? null) as Clearing | null;
  const consented = new Set(row.consents.map((c) => c.profileId));
  const live = new Map(latestBids(row, ["ACTIVE", "ACCEPTED", "REJECTED"]).map((b) => [b.guarantorProfileId, b]));
  const names = new Map<string, string>([[row.borrower.id, row.borrower.shopName]]);
  for (const g of row.guarantees) names.set(g.guarantor.id, g.guarantor.shopName);
  const acceptedIds = new Set(clearing?.bids.filter((b) => b.accepted).map((b) => b.guarantor_id) ?? []);
  const parties = row.status === "LOCKED" || row.status === "AGREED" ? [row.borrowerProfileId, ...acceptedIds] : [];
  const iAmMember = role === "MEMBER";

  return {
    id: row.id,
    role,
    status: row.status,
    amountBdt: Number(row.amountBdt),
    tenorDays: row.tenorDays,
    purpose: row.purpose,
    supplierId: row.supplierId,
    documentCount: row.documentIds.length,
    totalRateBps: row.totalRateBps,
    rateBand: row.rateBand,
    rateReasons: row.rateReasons as string[],
    rateDscr: row.rateDscr === null ? null : Number(row.rateDscr),
    rateEngineVersion: row.rateEngineVersion,
    rateInputsHash: row.rateInputsHash,
    round: row.round,
    roundDeadline: row.roundDeadline?.toISOString() ?? null,
    expiresAt: row.expiresAt.toISOString(),
    clearedRateBps: row.clearedRateBps,
    clearing,
    termsHash: row.termsHash,
    createdAt: row.createdAt.toISOString(),
    appealOfId: row.appealOfId,
    appealNote: row.appealNote,
    appeals: row.appeals.map((a) => ({ id: a.id, status: a.status, createdAt: a.createdAt.toISOString() })),
    disbursedAt: row.disbursedAt?.toISOString() ?? null,
    graceEndsAt: row.graceEndsAt?.toISOString() ?? null,
    closedAt: row.closedAt?.toISOString() ?? null,
    myAutoBid: (() => {
      const a = row.autoBids.find((x) => x.profileId === viewerShopId);
      return a ? { maxShareBps: a.maxShareBps, minRateBps: a.minRateBps, active: a.active } : null;
    })(),
    rules: BIDDING,
    // ADR-0008 Option A: agreed off-chain; nothing settles on-chain for a neighbour-bid request.
    settlement: "NOT_PRODUCED" as const,
    borrower: {
      shopId: row.borrower.id, shopName: row.borrower.shopName, shopAddress: row.borrower.shopAddress,
      isYou: row.borrower.id === viewerShopId, reputation: reputation?.get(row.borrower.id) ?? null,
    },
    members: row.guarantees.map((g) => {
      const bid = live.get(g.guarantorProfileId);
      return {
        guaranteeId: g.id,
        shopId: g.guarantor.id,
        shopName: g.guarantor.shopName,
        shopAddress: g.guarantor.shopAddress,
        isYou: g.guarantor.id === viewerShopId,
        inviteStatus: g.status,
        latestBid: bid ? { id: bid.id, round: bid.round, shareBps: bid.shareBps, rateBps: bid.rateBps, status: bid.status, createdAt: bid.createdAt.toISOString() } : null,
        bidThisRound: row.bids.some((b) => b.guarantorProfileId === g.guarantorProfileId && b.round === row.round && b.status === "ACTIVE"),
        consented: consented.has(g.guarantorProfileId),
        autoBid: row.autoBids.some((a) => a.profileId === g.guarantorProfileId && a.active),
        reputation: reputation?.get(g.guarantorProfileId) ?? null,
      };
    }),
    bids: row.bids.map((b) => ({
      id: b.id,
      shopId: b.guarantorProfileId,
      shopName: names.get(b.guarantorProfileId) ?? "",
      round: b.round,
      shareBps: b.shareBps,
      rateBps: b.rateBps,
      status: b.status,
      source: b.source,
      createdAt: b.createdAt.toISOString(),
    })),
    events: row.events.map((e) => ({
      id: e.id,
      round: e.round,
      actorKind: e.actorKind,
      actorShopId: e.actorProfileId,
      actorName: e.actorProfileId ? names.get(e.actorProfileId) ?? null : null,
      type: e.type,
      payload: e.payload,
      createdAt: e.createdAt.toISOString(),
    })),
    consents: row.consents.map((c) => ({ shopId: c.profileId, shopName: names.get(c.profileId) ?? "", role: c.role, createdAt: c.createdAt.toISOString() })),
    views: row.views.map((v) => ({ shopId: v.profileId, shopName: v.profile.shopName, viewCount: v.viewCount, lastViewedAt: v.lastViewedAt.toISOString() })),
    needsMyBid: iAmMember && row.status === "BIDDING" &&
      !row.bids.some((b) => b.guarantorProfileId === viewerShopId && b.round === row.round && b.status === "ACTIVE"),
    needsMyConsent: row.status === "LOCKED" && parties.includes(viewerShopId) && !consented.has(viewerShopId),
    waitingConsents: parties.filter((p) => !consented.has(p)).map((p) => names.get(p) ?? p),
    autopilot: autopilotEnabled() && role === "BORROWER",
  };
}

export type LoanRequestDetail = ReturnType<typeof toDetailView>;
