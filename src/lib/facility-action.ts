import { NextRequest, NextResponse } from "next/server";
import { authzErrorResponse, requirePermission } from "@/lib/auth-context";
import { callPythonBackend, PythonBackendError } from "@/lib/zerotrust";

const FACILITY_ID = /^[A-Za-z0-9_-]{4,64}$/;

/**
 * One lifecycle action on one facility: validate the id, optionally require a signed-in member
 * allowed to act for agents, forward only the validated fields over the HMAC bridge, and pass
 * upstream 4xx (409 not matured, 400 invalid attestation) through unchanged.
 */
export async function facilityAction(
  req: NextRequest,
  backendPath: string,
  opts: { requireSignIn: boolean; extra?: Record<string, unknown> },
): Promise<NextResponse> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  const facilityId = (body as { facility_id?: unknown } | null)?.facility_id;
  if (typeof facilityId !== "string" || !FACILITY_ID.test(facilityId)) {
    return NextResponse.json({ error: "invalid_parameters" }, { status: 400 });
  }
  if (opts.requireSignIn) {
    try {
      await requirePermission("agent:update");
    } catch (error) {
      return authzErrorResponse(error);
    }
  }
  try {
    const data = await callPythonBackend(backendPath, { facility_id: facilityId, ...opts.extra });
    return NextResponse.json(data);
  } catch (error: unknown) {
    const status = error instanceof PythonBackendError ? error.status : 500;
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Facility action failed" },
      { status },
    );
  }
}
