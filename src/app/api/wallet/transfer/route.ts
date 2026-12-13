import { NextRequest, NextResponse } from "next/server";
import { findRecipient, parseMoney, transfer } from "@/lib/wallet";
import { KEY, moverShop, walletFail } from "../mfs";

// POST /api/wallet/transfer — send money to another approved shop's wallet, found by wallet number or email.
export async function POST(req: NextRequest) {
  try {
    const { shop, fail } = await moverShop();
    if (fail) return fail;
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (typeof body?.to !== "string") return NextResponse.json({ error: "invalid_recipient" }, { status: 400 });
    const amount = parseMoney(body.amountBdt);
    if (amount === null) return NextResponse.json({ error: "invalid_amount" }, { status: 400 });
    const note = typeof body.note === "string" ? body.note.trim().slice(0, 140) || null : null;
    const key = body.idempotencyKey;
    if (typeof key !== "string" || !KEY.test(key)) return NextResponse.json({ error: "invalid_idempotency_key" }, { status: 400 });

    const found = await findRecipient(body.to, shop.id);
    if ("error" in found) return NextResponse.json({ error: found.error }, { status: found.error === "recipient_not_found" ? 404 : 400 });
    const result = await transfer(shop.id, found.recipient.id, amount, note, key);
    const { shopName, community, cardLast4 } = found.recipient;
    return NextResponse.json({ ...result, recipient: { shopName, community, cardLast4 } }, { status: result.replayed ? 200 : 201 });
  } catch (e) {
    return walletFail(e);
  }
}
