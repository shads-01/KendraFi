import { NextResponse } from "next/server";
import { authzErrorResponse, requirePermission } from "@/lib/auth-context";
import { callerShop } from "@/lib/guarantees";
import { deposit, GRAMEEN, repayAdvance, withdraw } from "@/lib/kendra-groups";
import { parseMoney } from "@/lib/wallet";

// POST /api/savings {action, amount_bdt} (test ledger)
//   deposit        — weekly savings from the wallet, split by the engine into personal savings and the group fund
//   withdraw       — personal savings back to the wallet (locked while repaying a loan)
//   repay_advance  — pay back what the group fund paid for you
export async function POST(req: Request) {
  try {
    const ctx = await requirePermission("loan:repay");
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const action = body?.action;
    if (action !== "deposit" && action !== "withdraw" && action !== "repay_advance") return NextResponse.json({ error: "invalid_action" }, { status: 400 });
    const amount = action === "deposit"
      ? parseMoney(body?.amount_bdt, GRAMEEN.savings.weekly_min_bdt, GRAMEEN.savings.max_deposit_bdt)
      : parseMoney(body?.amount_bdt, 0.01);
    if (amount === null) return NextResponse.json({ error: "invalid_amount" }, { status: 400 });
    const shop = await callerShop(ctx);
    if (!shop) return NextResponse.json({ error: "no_shop_profile" }, { status: 404 });
    const r = action === "deposit" ? await deposit(shop, amount) : action === "withdraw" ? await withdraw(shop, amount) : await repayAdvance(shop, amount);
    if ("error" in r) return NextResponse.json({ error: r.error }, { status: r.status });
    return NextResponse.json(r, { status: 201 });
  } catch (e) {
    return authzErrorResponse(e);
  }
}
