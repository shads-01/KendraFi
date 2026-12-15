import { NextRequest, NextResponse } from "next/server";
import { callPythonBackend, PythonBackendError } from "@/lib/zerotrust";
import { latestStatement, ownShop, SHOP_AGENT_SEAT } from "@/lib/shop-loan";
import { recordNegotiation } from "@/lib/negotiations";
import { shopBlockOf } from "@/lib/shop-status";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "invalid_json" }, { status: 400 });
    }
    // Whose cash flows are read is never the browser's choice.
    delete body.borrower_statement;

    const { ctx, shop } = await ownShop();
    const shopRun = !!(ctx && shop && (body.scenario === "CUSTOM_LIVE" || "quote" in body));
    if (ctx && shop && shopRun) {
      // A signed-in shop's request is a real borrowing request: only an approved shop, only its own evidence.
      if (shop.status !== "APPROVED") {
        const error = shopBlockOf(shop.status)?.error ?? "SHOP_VERIFICATION_PENDING";
        return NextResponse.json({ error }, { status: 403 });
      }
      const statement = await latestStatement(shop.id, shop.organizationId);
      if (!statement) return NextResponse.json({ error: "SALES_HISTORY_REQUIRED" }, { status: 409 });
      body.borrower_statement = statement;
      if (!("quote" in body)) body.borrower_agent_id = SHOP_AGENT_SEAT;
    }
    const data = await callPythonBackend("/api/kendra/execute", body);
    // The shop's own bidding history (the guided demo runs are not a shop's and are not kept).
    if (shopRun && shop) await recordNegotiation(shop.id, data);
    return NextResponse.json(data);
  } catch (error: unknown) {
    // propagate upstream 4xx (validation 400, rate-limit 429); only unknown failures are 500
    const status = error instanceof PythonBackendError ? error.status : 500;
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to execute scenario" },
      { status }
    );
  }
}
