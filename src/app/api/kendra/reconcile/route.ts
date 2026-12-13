import { NextRequest } from "next/server";
import { facilityAction } from "@/lib/facility-action";

// "Check again" for CHAIN_SETTLEMENT_PENDING. Open to anyone who holds the facility id: it only
// reads the chain outcome and never resubmits (backend reconcile_pending), and it is rate-limited.
export async function POST(req: NextRequest) {
  return facilityAction(req, "/api/kendra/reconcile", { requireSignIn: false });
}
