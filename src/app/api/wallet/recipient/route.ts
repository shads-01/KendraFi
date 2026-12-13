import { NextRequest, NextResponse } from "next/server";
import { findRecipient } from "@/lib/wallet";
import { moverShop, walletFail } from "../mfs";

// GET /api/wallet/recipient?q= — who a transfer would go to (shop name, last 4 of the wallet), before it is sent.
export async function GET(req: NextRequest) {
  try {
    const { shop, fail } = await moverShop();
    if (fail) return fail;
    const q = req.nextUrl.searchParams.get("q") ?? "";
    if (q.length > 254) return NextResponse.json({ error: "invalid_recipient" }, { status: 400 });
    const found = await findRecipient(q, shop.id);
    if ("error" in found) return NextResponse.json({ error: found.error }, { status: found.error === "recipient_not_found" ? 404 : 400 });
    const { shopName, community, cardLast4 } = found.recipient;
    return NextResponse.json({ recipient: { shopName, community, cardLast4 } });
  } catch (e) {
    return walletFail(e);
  }
}
