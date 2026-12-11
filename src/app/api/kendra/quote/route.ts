import { NextRequest, NextResponse } from "next/server";
import { callPythonBackend, PythonBackendError } from "@/lib/zerotrust";
import { unverifiedShopResponse } from "@/lib/shop-gate";

const AGENT_ID = /^AGT-\d{2}$/;

// Dry-run quote (Tier 0 + firewall + Tier 2; no CNP, no chain, nothing stored). Public like
// /execute: it creates nothing, and the backend rate-limits it. Only known fields are forwarded.
export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  const text = body?.custom_text;
  const borrower = body?.borrower_agent_id;
  if (typeof text !== "string" || text.trim().length < 5 || text.length > 1500 ||
      typeof borrower !== "string" || !AGENT_ID.test(borrower)) {
    return NextResponse.json({ error: "invalid_parameters" }, { status: 400 });
  }
  const blocked = await unverifiedShopResponse();
  if (blocked) return blocked;
  try {
    const data = await callPythonBackend("/api/kendra/quote", { custom_text: text, borrower_agent_id: borrower });
    return NextResponse.json(data);
  } catch (error: unknown) {
    const status = error instanceof PythonBackendError ? error.status : 500;
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to quote the request" },
      { status },
    );
  }
}
