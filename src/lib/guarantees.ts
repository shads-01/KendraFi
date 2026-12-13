import "server-only";
import { prisma } from "@/lib/prisma";
import type { AuthContext } from "@/lib/auth-context";

/** Backers a borrower can ask at once: a Kendra is five seats, the borrower and four backers. */
export const MAX_GUARANTORS = 4;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface NewGuaranteeRequest {
  guarantorIds: string[];
  amountBdt: number;
  tenorDays: number;
  message: string;
}

/** Validates the borrower's request (trust boundary: the browser). Same amount/tenor bounds as a loan request. */
export function parseGuaranteeRequest(body: Record<string, unknown>): NewGuaranteeRequest | { error: string } {
  const { guarantor_ids, amount_bdt, tenor_days, message } = body;
  if (!Array.isArray(guarantor_ids) || !guarantor_ids.every((id) => typeof id === "string" && UUID.test(id)))
    return { error: "invalid_guarantors" };
  const ids = [...new Set(guarantor_ids as string[])];
  if (ids.length === 0 || ids.length > MAX_GUARANTORS) return { error: "invalid_guarantors" };
  if (typeof amount_bdt !== "number" || !Number.isFinite(amount_bdt) || amount_bdt < 1000 || amount_bdt > 500000)
    return { error: "invalid_amount" };
  if (typeof tenor_days !== "number" || !Number.isInteger(tenor_days) || tenor_days < 7 || tenor_days > 90)
    return { error: "invalid_tenor" };
  const text = typeof message === "string" ? message.trim() : "";
  if (text.length < 5 || text.length > 300) return { error: "invalid_message" };
  return { guarantorIds: ids, amountBdt: amount_bdt, tenorDays: tenor_days, message: text };
}

export type GuaranteeAction = "accept" | "decline" | "cancel";

/** Validates a response: what to do, and an optional note for the other shop. */
export function parseGuaranteeAction(body: Record<string, unknown>): { action: GuaranteeAction; note: string | null } | { error: string } {
  const { action, note } = body;
  if (action !== "accept" && action !== "decline" && action !== "cancel") return { error: "invalid_action" };
  if (note !== undefined && note !== null && (typeof note !== "string" || note.length > 300)) return { error: "invalid_note" };
  const text = typeof note === "string" ? note.trim() : "";
  return { action, note: text || null };
}

/** The caller's own shop (with community), or null when the organization has none. */
export function callerShop(ctx: AuthContext) {
  return prisma.shopProfile.findUnique({
    where: { organizationId: ctx.organization.id },
    select: { id: true, status: true, community: true },
  });
}

const PARTY = { select: { id: true, shopName: true, fullName: true, shopAddress: true } } as const;
export const GUARANTEE_SELECT = {
  id: true,
  amountBdt: true,
  tenorDays: true,
  message: true,
  status: true,
  responseNote: true,
  createdAt: true,
  respondedAt: true,
  loanRequestId: true,
  borrower: PARTY,
  guarantor: PARTY,
} as const;

type Party = { id: string; shopName: string; fullName: string; shopAddress: string };
type Row = {
  id: string;
  amountBdt: { toString(): string };
  tenorDays: number;
  message: string;
  status: string;
  responseNote: string | null;
  createdAt: Date;
  respondedAt: Date | null;
  loanRequestId?: string | null;
  borrower: Party;
  guarantor: Party;
};

/** One request as the API shows it: the other shop's public details only (no email, NID or MFS number). */
export function toGuaranteeView(row: Row) {
  const party = (p: Party) => ({ shopId: p.id, shopName: p.shopName, ownerName: p.fullName, shopAddress: p.shopAddress });
  return {
    id: row.id,
    amountBdt: Number(row.amountBdt.toString()),
    tenorDays: row.tenorDays,
    message: row.message,
    status: row.status,
    responseNote: row.responseNote,
    createdAt: row.createdAt.toISOString(),
    respondedAt: row.respondedAt?.toISOString() ?? null,
    /** Set when the ask is part of a neighbour-bid loan request (ADR-0008). */
    loanRequestId: row.loanRequestId ?? null,
    borrower: party(row.borrower),
    guarantor: party(row.guarantor),
  };
}
