import { NextRequest, NextResponse } from "next/server";
import { authzErrorResponse, requirePermission } from "@/lib/auth-context";
import { callerShop } from "@/lib/guarantees";
import { normalizeMfsNumber } from "@/lib/shop-onboarding";
import { CHANNELS, parseMoney, post, reference, run, WalletError, type Channel } from "@/lib/wallet";
import { shopBlockOf } from "@/lib/shop-status";

export const KEY = /^[A-Za-z0-9-]{8,64}$/;

/** The caller's approved shop for a money move, or the error response to send. */
export async function moverShop() {
  const ctx = await requirePermission("wallet:move");
  const shop = await callerShop(ctx);
  if (!shop) return { fail: NextResponse.json({ error: "no_shop_profile" }, { status: 404 }) };
  const block = shopBlockOf(shop.status);
  if (block) return { fail: NextResponse.json({ error: block.error }, { status: block.status }) };
  return { shop };
}

export const walletFail = (e: unknown) =>
  e instanceof WalletError ? NextResponse.json({ error: e.code }, { status: e.status }) : authzErrorResponse(e);

/**
 * Add money (TOPUP) or cash out (CASHOUT) through a mobile-money channel. Simulated: the test ledger records it at
 * once with an SBX- reference; no request goes to bKash/Nagad/Rocket/Upay and no real money moves.
 */
export function mfsMove(kind: "TOPUP" | "CASHOUT") {
  return async function POST(req: NextRequest) {
    try {
      const { shop, fail } = await moverShop();
      if (fail) return fail;
      const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
      const channel = body?.channel;
      if (typeof channel !== "string" || !(CHANNELS as readonly string[]).includes(channel)) return NextResponse.json({ error: "invalid_channel" }, { status: 400 });
      const msisdn = typeof body?.msisdn === "string" ? normalizeMfsNumber(body.msisdn) : null;
      if (!msisdn) return NextResponse.json({ error: "invalid_msisdn" }, { status: 400 });
      const amount = parseMoney(body?.amountBdt);
      if (amount === null) return NextResponse.json({ error: "invalid_amount" }, { status: 400 });
      const key = body?.idempotencyKey;
      if (typeof key !== "string" || !KEY.test(key)) return NextResponse.json({ error: "invalid_idempotency_key" }, { status: 400 });

      const result = await run(shop.id, key, (tx) =>
        post(tx, { profileId: shop.id, kind, amountBdt: amount, channel: channel as Channel, msisdn, reference: reference(), idempotencyKey: key }));
      return NextResponse.json(result, { status: result.replayed ? 200 : 201 });
    } catch (e) {
      return walletFail(e);
    }
  };
}
