import "server-only";
import { Prisma } from "@prisma/client";
import { assertShopsApprovedInTx, commitmentFail } from "@/lib/shop-status";
import { prisma } from "@/lib/prisma";
import { GRAMEEN, notify, type Fail } from "@/lib/kendra-groups";
import { acceptedOf, event, loadRequest, rescheduleHolds, SETTLEMENT, type Clearing, type LoanRequestRow } from "@/lib/loan-requests";

/** ADR-0009 flexible loan (rate table v1.2 → grameen.reschedule, PROPOSED). */
export const RESCHEDULE = GRAMEEN.reschedule;
const HOUR = 3_600_000;
const DAY = 86_400_000;

export function parseReschedule(body: Record<string, unknown>): { extraDays: number; reason: string } | { error: string } {
  const { extra_days, reason } = body;
  if (typeof extra_days !== "number" || !Number.isInteger(extra_days) || extra_days < RESCHEDULE.min_extra_days || extra_days > RESCHEDULE.max_extra_days) {
    return { error: "invalid_extra_days" };
  }
  if (typeof reason !== "string" || reason.trim().length < 5 || reason.trim().length > 300) return { error: "invalid_reason" };
  return { extraDays: extra_days, reason: reason.trim() };
}

const guarantorsOf = (row: LoanRequestRow) => acceptedOf(row.clearing as Clearing | null).map((a) => a.guarantor_id);

/** The borrower asks for more days before default. Every accepted guarantor is asked to vote. */
export async function requestReschedule(id: string, shopId: string, extraDays: number, reason: string): Promise<{ ok: true } | Fail> {
  const row = await loadRequest(id);
  if (!row) return { error: "not_found", status: 404 };
  if (row.borrowerProfileId !== shopId) return { error: "borrower_only", status: 403 };
  if (row.status !== "DISBURSED" || !row.graceEndsAt) return { error: "not_repayable", status: 409 };
  const now = new Date();
  if (row.graceEndsAt <= now) return { error: "past_grace", status: 409 };
  if (row.rescheduledCount >= RESCHEDULE.max_per_loan) return { error: "reschedule_limit", status: 409 };
  const guarantors = guarantorsOf(row);
  try {
    await prisma.$transaction(async (tx) => {
      await assertShopsApprovedInTx(tx, [shopId]);
      const r = await tx.loanReschedule.create({
        data: { loanRequestId: id, requestedByProfileId: shopId, extraDays, reason, voteDeadline: new Date(now.getTime() + RESCHEDULE.vote_hours * HOUR) },
      });
      await event(tx, id, row.round, "SHOP", "RESCHEDULE_REQUESTED", { reschedule_id: r.id, extra_days: extraDays, reason }, shopId);
      await notify(tx, guarantors.map((profileId) => ({
        profileId, kind: "RESCHEDULE_VOTE", loanRequestId: id,
        titleEn: `${row.borrower.shopName} asks for ${extraDays} more days`, titleBn: `${row.borrower.shopName} আরও ${extraDays} দিন সময় চেয়েছেন`,
        bodyEn: `Reason: "${reason}". Vote on the Repayment page within ${RESCHEDULE.vote_hours} hours. Every guarantor must approve; the loan is not defaulted while you decide.`,
        bodyBn: `কারণ: "${reason}"। ${RESCHEDULE.vote_hours} ঘণ্টার মধ্যে কিস্তি পাতায় ভোট দিন। সব জামিনদারের সম্মতি লাগবে; সিদ্ধান্তের সময় ঋণ খেলাপি হবে না।`,
      })));
    });
  } catch (e) {
    // The one-pending-reschedule index.
    const blocked = commitmentFail(e);
    if (blocked) return blocked;
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return { error: "reschedule_pending", status: 409 };
    throw e;
  }
  return { ok: true };
}

/**
 * An accepted guarantor votes. One "no" rejects; once every guarantor said yes, the tenor grows by the extra days
 * and grace moves with it. The amount owed does not change (no extra fee).
 */
export async function voteReschedule(id: string, shopId: string, approve: boolean, note: string | null): Promise<{ ok: true; status: string } | Fail> {
  const row = await loadRequest(id);
  if (!row) return { error: "not_found", status: 404 };
  const guarantors = guarantorsOf(row);
  if (!guarantors.includes(shopId)) return { error: "guarantor_only", status: 403 };
  const now = new Date();
  // An expired vote is closed here first, so a late "yes" cannot revive it.
  await rescheduleHolds(id, row.round, now);
  const open = await prisma.loanReschedule.findFirst({ where: { loanRequestId: id, status: "PENDING" }, include: { votes: true } });
  if (!open) return { error: "no_open_reschedule", status: 409 };
  if (open.votes.some((v) => v.profileId === shopId)) return { error: "already_voted", status: 409 };
  const voter = row.guarantees.find((g) => g.guarantorProfileId === shopId)?.guarantor.shopName ?? "";

  try {
    const status = await prisma.$transaction(async (tx) => {
      await assertShopsApprovedInTx(tx, [shopId]);
      await tx.$queryRaw`SELECT id FROM loan_reschedules WHERE id = ${open.id}::uuid FOR UPDATE`;
      await tx.rescheduleVote.create({ data: { rescheduleId: open.id, profileId: shopId, approve, note } });
      await event(tx, id, row.round, "SHOP", "RESCHEDULE_VOTE", { reschedule_id: open.id, approve, note }, shopId);
      const votes = await tx.rescheduleVote.findMany({ where: { rescheduleId: open.id } });
      const decided = !approve ? "REJECTED" : guarantors.every((g) => votes.some((v) => v.profileId === g && v.approve)) ? "APPROVED" : null;
      if (!decided) return "PENDING";

      const moved = await tx.loanReschedule.updateMany({ where: { id: open.id, status: "PENDING" }, data: { status: decided, decidedAt: now } });
      if (moved.count === 0) return "PENDING";
      if (decided === "APPROVED") {
        const tenor = row.tenorDays + open.extraDays;
        const applied = await tx.loanRequest.updateMany({
          where: { id, status: "DISBURSED", rescheduledCount: row.rescheduledCount },
          data: {
            tenorDays: tenor, originalTenorDays: row.originalTenorDays ?? row.tenorDays, rescheduledCount: { increment: 1 },
            graceEndsAt: new Date(row.disbursedAt!.getTime() + (tenor + SETTLEMENT.grace_days) * DAY),
          },
        });
        if (applied.count === 0) throw new Error("race");
      }
      await event(tx, id, row.round, "SYSTEM", decided === "APPROVED" ? "RESCHEDULED" : "RESCHEDULE_REJECTED", {
        reschedule_id: open.id, extra_days: open.extraDays, ...(decided === "APPROVED" ? { tenor_days: row.tenorDays + open.extraDays } : { rejected_by: shopId }),
      });
      await notify(tx, [row.borrowerProfileId, ...guarantors.filter((g) => g !== shopId)].map((profileId) => ({
        profileId, kind: decided === "APPROVED" ? "RESCHEDULED" : "RESCHEDULE_REJECTED", loanRequestId: id,
        titleEn: decided === "APPROVED" ? `Loan rescheduled: ${open.extraDays} more days` : `Reschedule declined by ${voter}`,
        titleBn: decided === "APPROVED" ? `কিস্তি পুনর্নির্ধারিত: আরও ${open.extraDays} দিন` : `${voter} পুনর্নির্ধারণে রাজি হননি`,
        bodyEn: decided === "APPROVED" ? `Every guarantor agreed. The same amount is now spread over ${row.tenorDays + open.extraDays} days.` : "The original schedule stands.",
        bodyBn: decided === "APPROVED" ? `সব জামিনদার রাজি। একই টাকা এখন ${row.tenorDays + open.extraDays} দিনে ভাগ হবে।` : "আগের কিস্তির তালিকাই থাকছে।",
      })));
      return decided;
    });
    return { ok: true, status };
  } catch (e) {
    const blocked = commitmentFail(e);
    if (blocked) return blocked;
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return { error: "already_voted", status: 409 };
    if (e instanceof Error && e.message === "race") return { error: "not_repayable", status: 409 };
    throw e;
  }
}

/** The latest reschedule of a loan, its votes with names, and what the viewer may do now. */
export async function rescheduleView(row: LoanRequestRow, viewerId: string) {
  const latest = await prisma.loanReschedule.findFirst({ where: { loanRequestId: row.id }, orderBy: { createdAt: "desc" }, include: { votes: true } });
  const guarantors = guarantorsOf(row);
  const names = new Map(row.guarantees.map((g) => [g.guarantor.id, g.guarantor.shopName]));
  const pending = latest?.status === "PENDING" && latest.voteDeadline > new Date();
  return {
    rules: RESCHEDULE,
    rescheduledCount: row.rescheduledCount,
    originalTenorDays: row.originalTenorDays,
    canRequest: row.borrowerProfileId === viewerId && row.status === "DISBURSED" && !pending &&
      row.rescheduledCount < RESCHEDULE.max_per_loan && !!row.graceEndsAt && row.graceEndsAt > new Date(),
    canVote: pending && guarantors.includes(viewerId) && !latest!.votes.some((v) => v.profileId === viewerId),
    latest: latest && {
      id: latest.id, status: pending || latest.status !== "PENDING" ? latest.status : "EXPIRED", extraDays: latest.extraDays, reason: latest.reason,
      voteDeadline: latest.voteDeadline.toISOString(), decidedAt: latest.decidedAt?.toISOString() ?? null,
      votes: guarantors.map((g) => {
        const v = latest.votes.find((x) => x.profileId === g);
        return { guarantorId: g, name: names.get(g) ?? g, isYou: g === viewerId, vote: v ? (v.approve ? "YES" : "NO") : null, note: v?.note ?? null };
      }),
    },
  };
}
