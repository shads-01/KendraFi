import { NextRequest } from "next/server";
import { facilityAction } from "@/lib/facility-action";

// Liquidate one matured, unpaid facility. The backend refuses with 409 FACILITY_NOT_MATURED before
// tenor + grace has passed; there is no clock acceleration.
export async function POST(req: NextRequest) {
  return facilityAction(req, "/api/kendra/default", { requireSignIn: true });
}
