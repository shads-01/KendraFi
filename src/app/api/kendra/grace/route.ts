import { NextRequest } from "next/server";
import { facilityAction } from "@/lib/facility-action";

// One-shot 14-day monsoon grace. The attestation comes from the sandbox TEST issuer (non-production
// only, labelled SANDBOX_TEST_ISSUER); the browser can never supply or forge one.
export async function POST(req: NextRequest) {
  return facilityAction(req, "/api/kendra/bailout", {
    requireSignIn: true,
    extra: { use_sandbox_attestor: true, trigger_reason: "COVARIANT_MONSOON_SHOCK" },
  });
}
