import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

const FACILITY_ID = /^[A-Za-z0-9-]{3,80}$/;
const MAX_LOG_ENTRIES = 200;

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * Keeps the bidding log of a shop's executed request exactly as the risk engine returned it.
 * Never throws: losing the history must not fail the loan run that produced it.
 */
export async function recordNegotiation(profileId: string, result: unknown): Promise<void> {
  if (!isRecord(result)) return;
  const { facility_id, cnp_negotiation_log, peer_votes, status, principal_bdt } = result;
  if (typeof facility_id !== "string" || !FACILITY_ID.test(facility_id)) return;
  if (!Array.isArray(cnp_negotiation_log) || !Array.isArray(peer_votes)) return;
  if (typeof status !== "string" || typeof principal_bdt !== "number" || !Number.isFinite(principal_bdt)) return;

  const intent = isRecord(result.extracted_intent) ? result.extracted_intent : {};
  const ledger = isRecord(result.ledger) ? result.ledger : {};
  const tx = isRecord(result.tx_result) ? result.tx_result : {};
  const data = {
    status: status.slice(0, 64),
    borrowerAgentId: String(intent.borrower_agent_id ?? ledger.borrower_agent_id ?? "").slice(0, 32),
    principalBdt: new Prisma.Decimal(principal_bdt.toFixed(2)),
    tenorDays: typeof ledger.tenor_days === "number" ? Math.trunc(ledger.tenor_days) : null,
    supplierName: typeof intent.supplier_id === "string" ? intent.supplier_id.slice(0, 120) : null,
    cnpLog: cnp_negotiation_log.slice(0, MAX_LOG_ENTRIES) as Prisma.InputJsonValue,
    peerVotes: peer_votes.slice(0, MAX_LOG_ENTRIES) as Prisma.InputJsonValue,
    signerCount: Array.isArray(tx.signer_proofs) ? tx.signer_proofs.length : 0,
  };
  try {
    // A facility belongs to the shop that first recorded it; a replay never moves it to another shop.
    const existing = await prisma.negotiationLog.findUnique({ where: { facilityId: facility_id }, select: { profileId: true } });
    if (existing && existing.profileId !== profileId) return;
    await prisma.negotiationLog.upsert({
      where: { facilityId: facility_id },
      create: { profileId, facilityId: facility_id, ...data },
      update: data,
    });
  } catch (e) {
    console.error("negotiation log not recorded", e instanceof Error ? e.message : e);
  }
}

export const NEGOTIATION_SUMMARY = {
  id: true,
  facilityId: true,
  status: true,
  borrowerAgentId: true,
  principalBdt: true,
  tenorDays: true,
  supplierName: true,
  signerCount: true,
  createdAt: true,
  cnpLog: true,
  peerVotes: true,
} as const;

type NegotiationRow = Prisma.NegotiationLogGetPayload<{ select: typeof NEGOTIATION_SUMMARY }>;

/** The API shape: raw engine arrays (snake_case, as in EscrowExecutionResult) plus counts read straight off them. */
export function toNegotiationView(row: NegotiationRow, full: boolean) {
  const log = Array.isArray(row.cnpLog) ? (row.cnpLog as Record<string, unknown>[]) : [];
  const votes = Array.isArray(row.peerVotes) ? (row.peerVotes as Record<string, unknown>[]) : [];
  const rounds = new Set(log.map((m) => m.round_num));
  return {
    id: row.id,
    facilityId: row.facilityId,
    status: row.status,
    borrowerAgentId: row.borrowerAgentId,
    principalBdt: Number(row.principalBdt),
    tenorDays: row.tenorDays,
    supplierName: row.supplierName,
    signerCount: row.signerCount,
    createdAt: row.createdAt.toISOString(),
    roundCount: rounds.size,
    messageCount: log.length,
    backerCount: votes.filter((v) => typeof v.stake_bdt === "number" && v.stake_bdt > 0).length,
    ...(full ? { cnpLog: log, peerVotes: votes } : {}),
  };
}
