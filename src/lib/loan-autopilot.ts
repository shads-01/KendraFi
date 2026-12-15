import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { parseLoanFields } from "@/lib/shop-loan";
import {
  afterInviteAnswered,
  autopilotEnabled,
  BIDDING,
  createLoanRequest,
  event,
  loadRequest,
  openBidding,
  parseBid,
  parseGuarantorIds,
  partiesOf,
  previousGroup,
  refreshLiveClearing,
  saveBid,
  settleIfDue,
  signTerms,
  type Clearing,
  type LoanRequestRow,
} from "@/lib/loan-requests";

/**
 * Demo autopilot for judges: walks one neighbour request to AGREED, one step per call, acting for the
 * neighbours (accept, bid, sign). Off unless DEMO_AUTOPILOT="true"; every act it takes is logged with
 * `autopilot: true` and every bid is `source = AUTO`, so it never passes as a shop's own choice.
 */
export { autopilotEnabled };

const FULL = 10_000;
const APPEAL_NOTE = "Asked again by the demo autopilot.";

export type AutopilotStep =
  | "ASKED_AGAIN" | "FOLLOWED_APPEAL" | "ACCEPTED" | "OPENED" | "BID" | "SETTLED" | "SIGNED" | "DONE";
type Fail = { error: string; status: number; extra?: Record<string, unknown> };

/**
 * The bid the autopilot places for member `index` of `count` (pack limits only, no pricing of its own):
 * an equal share (the first member takes the remainder); in round 1 a rate spread between the engine's total
 * rate and the pack's max bid rate, so the engine answers OVER_RATE and publishes a ceiling; from round 2 the
 * lower of that ceiling and the member's last rate, so the round locks.
 */
export function autopilotBid(input: {
  index: number;
  count: number;
  round: number;
  totalRateBps: number;
  ceilingBps: number | null | undefined;
  lastRateBps: number | null;
}) {
  const { index, count, round, totalRateBps } = input;
  const base = Math.floor(FULL / count);
  const shareBps = base + (index === 0 ? FULL - base * count : 0);
  const max = BIDDING.max_bid_rate_bps;
  const rateBps =
    round <= 1
      ? Math.min(max, totalRateBps + Math.floor(((max - totalRateBps) * (index + 1)) / (count + 1)))
      : Math.min(input.ceilingBps ?? totalRateBps, input.lastRateBps ?? max);
  return { shareBps, rateBps };
}

const memberIds = (row: LoanRequestRow) => row.guarantees.filter((g) => g.status === "ACCEPTED").map((g) => g.guarantorProfileId);

/** Advances the request by one step. Returns the request to show next (a new one after asking again). */
export async function autopilotStep(
  row: LoanRequestRow,
  shop: { id: string; status: string; community: string },
  organizationId: string,
): Promise<{ id: string; step: AutopilotStep; done: boolean } | Fail> {
  const id = row.id;

  if (row.status === "NO_DEAL" || row.status === "EXPIRED") {
    if (row.appeals.length) return { id: row.appeals[0].id, step: "FOLLOWED_APPEAL", done: false };
    const fields = parseLoanFields({
      invoice_id: row.invoiceId,
      supplier_id: row.supplierId,
      amount_bdt: Number(row.amountBdt),
      tenor_days: row.tenorDays,
      note: row.purpose,
      document_ids: row.documentIds,
    });
    if ("error" in fields) return { error: fields.error, status: 400 };
    const guarantorIds = parseGuarantorIds(previousGroup(row));
    if ("error" in guarantorIds) return { error: guarantorIds.error, status: 400 };
    const created = await createLoanRequest({ shop, organizationId, fields, guarantorIds, appealOf: { id, note: APPEAL_NOTE } });
    if ("error" in created) return created;
    return { id: created.id, step: "ASKED_AGAIN", done: false };
  }

  if (row.status === "INVITING") {
    const pending = row.guarantees.find((g) => g.status === "PENDING");
    if (pending) {
      const { count } = await prisma.guaranteeRequest.updateMany({
        where: { id: pending.id, status: "PENDING" },
        data: { status: "ACCEPTED", respondedAt: new Date(), responseNote: "Accepted by the demo autopilot." },
      });
      if (count) {
        await prisma.$transaction((tx) =>
          event(tx, id, 0, "SYSTEM", "ACCEPTED", { guarantee_id: pending.id, autopilot: true }, pending.guarantorProfileId));
        await afterInviteAnswered(id);
      }
      return { id, step: "ACCEPTED", done: false };
    }
    const opened = await openBidding(id, shop.id);
    if (typeof opened === "object") return { error: opened.error, status: opened.status };
    if (opened !== "ok" && opened !== "not_inviting") return { error: opened, status: 409 };
    return { id, step: "OPENED", done: false };
  }

  if (row.status === "BIDDING") {
    if (row.roundDeadline && row.roundDeadline <= new Date()) {
      await settleIfDue(id);
      return { id, step: "SETTLED", done: false };
    }
    const ids = memberIds(row);
    const index = ids.findIndex((m) => !row.bids.some((b) => b.guarantorProfileId === m && b.round === row.round && b.status === "ACTIVE"));
    if (index < 0) {
      await settleIfDue(id);
      return { id, step: "SETTLED", done: false };
    }
    const last = row.bids
      .filter((b) => b.guarantorProfileId === ids[index] && b.status === "ACTIVE")
      .sort((a, b) => b.round - a.round)[0];
    const clearing = row.clearing as unknown as Clearing | null;
    const bid = autopilotBid({
      index,
      count: ids.length,
      round: row.round,
      totalRateBps: row.totalRateBps,
      ceilingBps: clearing?.next_round_hint?.ceiling_bps,
      lastRateBps: last?.rateBps ?? null,
    });
    // Same limits as a typed bid.
    const checked = parseBid({ share_bps: bid.shareBps, rate_bps: bid.rateBps });
    if ("error" in checked) return { error: checked.error, status: 422 };
    try {
      await saveBid(id, row.round, ids[index], checked, { autopilot: true });
    } catch (e) {
      // The member bid by hand at the same moment: their own bid wins.
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) throw e;
    }
    await settleIfDue(id);
    await refreshLiveClearing(id);
    return { id, step: "BID", done: false };
  }

  if (row.status === "LOCKED") {
    const signed = new Set(row.consents.map((c) => c.profileId));
    const next = partiesOf(row).find((p) => !signed.has(p));
    if (next && row.termsHash) {
      try {
        await signTerms(row, next, { autopilot: true });
      } catch (e) {
        if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) throw e;
      }
    }
    const fresh = await loadRequest(id);
    return { id, step: "SIGNED", done: fresh?.status === "AGREED" };
  }

  if (row.status === "AGREED" || row.status === "DISBURSED" || row.status === "REPAID") return { id, step: "DONE", done: true };
  return { error: "not_autopilotable", status: 409 };
}
