import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import RATE_TABLE from "../../docs/superpowers/contracts/rate-table-v1.2.json";

/** ADR-0008 Option A: the wallet is a test ledger. bKash/Nagad/Rocket/Upay moves are simulated; no real money. */
export const WALLET_RULES = RATE_TABLE.wallet;
export const CHANNELS = ["BKASH", "NAGAD", "ROCKET", "UPAY"] as const;
export type Channel = (typeof CHANNELS)[number];

export const DIRECTION = {
  TOPUP: "IN",
  CASHOUT: "OUT",
  TRANSFER_IN: "IN",
  TRANSFER_OUT: "OUT",
  LOAN_IN: "IN",
  SUPPLIER_OUT: "OUT",
  REPAY_OUT: "OUT",
  FEE_IN: "IN",
  // Loan default (rate table "default"): a backer's guarantee is called; the borrower's fine goes to the backers.
  GUARANTEE_CALL: "OUT",
  FINE_OUT: "OUT",
  FINE_IN: "IN",
  // ADR-0009 savings: weekly deposit out of the wallet, a withdrawal back in, paying back a group-fund advance.
  SAVINGS_OUT: "OUT",
  SAVINGS_IN: "IN",
  FUND_REPAY_OUT: "OUT",
} as const;
export type EntryKind = keyof typeof DIRECTION;

type Tx = Prisma.TransactionClient;

export class WalletError extends Error {
  constructor(public code: string, public status: number) {
    super(code);
  }
}

/** A stable 16-digit wallet number from the profile id. Starts with 9 so it is never a real card network's number. */
export function cardNumberFor(profileId: string) {
  const h = createHash("sha256").update(`kendrafi-wallet:${profileId}`).digest();
  // shortcut: 15 hashed digits can collide (unique index rejects it); add a retry with a salt if wallets reach millions.
  return "9" + Array.from(h.subarray(0, 15), (b) => String(b % 10)).join("");
}

/** A whole-paisa BDT amount inside [min, max], or null. Accepts a number or a numeric string. */
export function parseMoney(v: unknown, min = WALLET_RULES.min_tx_bdt, max = WALLET_RULES.max_tx_bdt): number | null {
  const n = typeof v === "string" && /^\d+(\.\d{1,2})?$/.test(v.trim()) ? Number(v) : v;
  if (typeof n !== "number" || !Number.isFinite(n) || n < min || n > max) return null;
  return Math.abs(n * 100 - Math.round(n * 100)) < 1e-6 ? n : null;
}

export const reference = () => "SBX-" + randomBytes(5).toString("hex").toUpperCase();

/** The wallet row, created on first use. */
export async function ensureWallet(profileId: string, tx: Tx | typeof prisma = prisma) {
  await tx.$executeRaw`INSERT INTO wallets (profile_id, card_number) VALUES (${profileId}::uuid, ${cardNumberFor(profileId)}) ON CONFLICT (profile_id) DO NOTHING`;
}

type PostInput = {
  profileId: string;
  kind: EntryKind;
  amountBdt: number | Prisma.Decimal;
  reference: string;
  channel?: Channel | null;
  msisdn?: string | null;
  counterpartyProfileId?: string | null;
  loanRequestId?: string | null;
  note?: string | null;
  idempotencyKey?: string | null;
};

/**
 * Moves one wallet's balance and appends the matching entry, inside the caller's transaction. A debit only goes
 * through when the balance covers it (conditional UPDATE, so two debits can never overdraw); otherwise
 * WalletError("insufficient_balance").
 */
export async function post(tx: Tx, p: PostInput) {
  const amount = new Prisma.Decimal(typeof p.amountBdt === "number" ? p.amountBdt.toFixed(2) : p.amountBdt);
  if (amount.lte(0)) throw new WalletError("invalid_amount", 400);
  const direction = DIRECTION[p.kind];
  await ensureWallet(p.profileId, tx);
  let wallet;
  try {
    wallet = await tx.wallet.update({
      where: direction === "IN" ? { profileId: p.profileId } : { profileId: p.profileId, balanceBdt: { gte: amount } },
      data: { balanceBdt: direction === "IN" ? { increment: amount } : { decrement: amount } },
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2025") throw new WalletError("insufficient_balance", 409);
    throw e;
  }
  return tx.walletEntry.create({
    data: {
      profileId: p.profileId, kind: p.kind, direction, amountBdt: amount, balanceAfterBdt: wallet.balanceBdt,
      channel: p.channel ?? null, msisdn: p.msisdn ?? null, counterpartyProfileId: p.counterpartyProfileId ?? null,
      loanRequestId: p.loanRequestId ?? null, reference: p.reference, note: p.note ?? null, idempotencyKey: p.idempotencyKey ?? null,
    },
  });
}

/** The phone number shown back to the owner: only the last 3 digits. */
export const maskMsisdn = (m: string) => `01•••••••${m.slice(-3)}`;

const ENTRY_SELECT = {
  id: true, kind: true, direction: true, amountBdt: true, balanceAfterBdt: true, channel: true, msisdn: true,
  loanRequestId: true, reference: true, note: true, createdAt: true,
  counterparty: { select: { shopName: true } },
} as const;

type EntryRow = Prisma.WalletEntryGetPayload<{ select: typeof ENTRY_SELECT }>;
export const entryView = (e: EntryRow) => ({
  id: e.id,
  kind: e.kind as EntryKind,
  direction: e.direction as "IN" | "OUT",
  amountBdt: Number(e.amountBdt),
  balanceAfterBdt: Number(e.balanceAfterBdt),
  channel: e.channel,
  msisdn: e.msisdn ? maskMsisdn(e.msisdn) : null,
  counterparty: e.counterparty?.shopName ?? null,
  loanRequestId: e.loanRequestId,
  reference: e.reference,
  note: e.note,
  createdAt: e.createdAt.toISOString(),
});

/** The owner's wallet: balance, card details, in/out totals and the newest entries (cursor = an entry id). */
export async function walletView(profileId: string, take = 50, cursor?: string) {
  await ensureWallet(profileId);
  const [wallet, entries, totals] = await Promise.all([
    prisma.wallet.findUniqueOrThrow({ where: { profileId } }),
    prisma.walletEntry.findMany({
      where: { profileId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: take + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: ENTRY_SELECT,
    }),
    prisma.walletEntry.groupBy({ by: ["direction"], where: { profileId }, _sum: { amountBdt: true }, _count: { _all: true } }),
  ]);
  const sum = (d: string) => totals.find((t) => t.direction === d);
  return {
    wallet: {
      cardNumber: wallet.cardNumber,
      balanceBdt: Number(wallet.balanceBdt),
      openedAt: wallet.createdAt.toISOString(),
      mode: WALLET_RULES.mode,
    },
    totals: {
      inBdt: Number(sum("IN")?._sum.amountBdt ?? 0),
      outBdt: Number(sum("OUT")?._sum.amountBdt ?? 0),
      count: totals.reduce((n, t) => n + t._count._all, 0),
    },
    entries: entries.slice(0, take).map(entryView),
    nextCursor: entries.length > take ? entries[take - 1].id : null,
    rules: { channels: CHANNELS, minTxBdt: WALLET_RULES.min_tx_bdt, maxTxBdt: WALLET_RULES.max_tx_bdt },
  };
}

/** A previous request with this idempotency key: the retry gets the same answer instead of moving money twice. */
export async function replayed(profileId: string, idempotencyKey: string) {
  const e = await prisma.walletEntry.findUnique({
    where: { profileId_idempotencyKey: { profileId, idempotencyKey } },
    select: ENTRY_SELECT,
  });
  return e ? entryView(e) : null;
}

/** Runs one money move; a duplicate idempotency key that raced in returns the stored entry. */
export async function run(profileId: string, idempotencyKey: string, fn: (tx: Tx) => Promise<{ id: string }>) {
  const prior = await replayed(profileId, idempotencyKey);
  if (prior) return { entry: prior, replayed: true };
  try {
    const created = await prisma.$transaction(fn);
    const e = await prisma.walletEntry.findUniqueOrThrow({ where: { id: created.id }, select: ENTRY_SELECT });
    return { entry: entryView(e), replayed: false };
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      const again = await replayed(profileId, idempotencyKey);
      if (again) return { entry: again, replayed: true };
    }
    throw e;
  }
}

/** Sender → receiver in one transaction. Rows are touched in id order so two opposite transfers cannot deadlock. */
export async function transfer(fromId: string, toId: string, amountBdt: number, note: string | null, idempotencyKey: string) {
  if (fromId === toId) throw new WalletError("self_transfer", 400);
  return run(fromId, idempotencyKey, async (tx) => {
    const ref = reference();
    const out = { profileId: fromId, kind: "TRANSFER_OUT" as const, amountBdt, reference: ref, counterpartyProfileId: toId, note, idempotencyKey };
    const inn = { profileId: toId, kind: "TRANSFER_IN" as const, amountBdt, reference: ref, counterpartyProfileId: fromId, note };
    if (fromId < toId) {
      const sent = await post(tx, out);
      await post(tx, inn);
      return sent;
    }
    await post(tx, inn);
    return post(tx, out);
  });
}

/** A transfer recipient by wallet number or account email: an approved shop other than the sender. */
export async function findRecipient(query: string, selfId: string) {
  const q = query.trim();
  const digits = q.replace(/[\s-]/g, "");
  const where: Prisma.ShopProfileWhereInput | null = /^\d{16}$/.test(digits)
    ? { wallet: { cardNumber: digits } }
    : /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(q) && q.length <= 254
      ? { user: { email: { equals: q, mode: "insensitive" } } }
      : null;
  if (!where) return { error: "invalid_recipient" as const };
  const shop = await prisma.shopProfile.findFirst({
    where: { ...where, status: "APPROVED" },
    select: { id: true, shopName: true, community: true },
  });
  if (!shop) return { error: "recipient_not_found" as const };
  if (shop.id === selfId) return { error: "self_transfer" as const };
  await ensureWallet(shop.id);
  const w = await prisma.wallet.findUniqueOrThrow({ where: { profileId: shop.id }, select: { cardNumber: true } });
  return { recipient: { id: shop.id, shopName: shop.shopName, community: shop.community, cardLast4: w.cardNumber.slice(-4) } };
}
