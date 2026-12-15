import "server-only";
import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";

// Suspension and approval guards for new commitments (admin P0, design §10).
// Repayment and existing-advance repayment never call these. Transactional
// checks lock the shop profile rows (ordered by id) before reading status, so a
// suspension committed first is always observed and a concurrent one waits.

export type CommitmentFail = { error: string; status: number };

/** Domain error for transactional guards; routes map it with shopErrorResponse(). */
export class ShopStatusError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, status = 409) {
    super(code);
    this.name = "ShopStatusError";
    this.code = code;
    this.status = status;
  }
}

/** Distinct codes for the three non-approved states; `null` means the shop may commit. */
export function shopBlockOf(status: string): CommitmentFail | null {
  if (status === "APPROVED") return null;
  if (status === "SUSPENDED") return { error: "SHOP_SUSPENDED", status: 403 };
  if (status === "REJECTED") return { error: "SHOP_VERIFICATION_REJECTED", status: 403 };
  return { error: "SHOP_VERIFICATION_PENDING", status: 403 };
}

type Tx = Prisma.TransactionClient;

/**
 * Locks the given shop profiles (FOR UPDATE, id order) and returns the first
 * blocked shop's failure, or null when every shop is APPROVED. Missing → pending.
 */
export async function lockShopsInTx(tx: Tx, profileIds: string[]): Promise<CommitmentFail | null> {
  const ids = [...new Set(profileIds)].sort();
  if (ids.length === 0) return null;
  const rows = await tx.$queryRaw<{ id: string; status: string }[]>`
    SELECT id::text AS id, status FROM shop_profiles
     WHERE id = ANY(${ids}::uuid[])
     ORDER BY id
       FOR UPDATE`;
  const byId = new Map(rows.map((r) => [r.id, r.status]));
  for (const id of ids) {
    const block = shopBlockOf(byId.get(id) ?? "MISSING");
    if (block) return block;
  }
  return null;
}

/** Synchronous check for a shop already loaded outside a transaction (route-level fast path, not a lock). */
export function assertShopApproved(shop: { status: string }): void {
  const block = shopBlockOf(shop.status);
  if (block) throw new ShopStatusError(block.error, block.status);
}

/** Throwing form for transactions: `ShopStatusError` with the shop's code. */
export async function assertShopsApprovedInTx(tx: Tx, profileIds: string[]): Promise<void> {
  const block = await lockShopsInTx(tx, profileIds);
  if (block) throw new ShopStatusError(block.error, block.status);
}

/** Maps a ShopStatusError to its JSON response; anything else returns null for the caller to handle. */
export function shopErrorResponse(e: unknown): NextResponse | null {
  if (!(e instanceof ShopStatusError)) return null;
  return NextResponse.json({ error: e.code }, { status: e.status });
}

/** Maps a ShopStatusError to a Fail object for functions that return Fail rather than throw. */
export function commitmentFail(e: unknown): CommitmentFail | null {
  return e instanceof ShopStatusError ? { error: e.code, status: e.status } : null;
}
