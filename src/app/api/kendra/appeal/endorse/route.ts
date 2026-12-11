import { NextRequest, NextResponse } from "next/server";
import { AuthzError, authzErrorResponse, requirePermission } from "@/lib/auth-context";
import { prisma } from "@/lib/prisma";
import { callPythonBackend, PythonBackendError } from "@/lib/zerotrust";

const AGENT_ID = /^AGT-\d{2}$/;

/**
 * A guarantor votes on an appeal as itself: the caller must be signed in and its
 * organization must own the guarantor agent (useImplement.md §5.9, G10). The backend
 * still enforces 2 distinct guarantors who are not the borrower.
 */
export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  const appealId = body?.appeal_id;
  const agentId = body?.guarantor_agent_id;
  const decision = body?.decision ?? "ENDORSE";
  if (
    typeof appealId !== "string" || appealId.length < 1 || appealId.length > 128 ||
    typeof agentId !== "string" || !AGENT_ID.test(agentId) ||
    (decision !== "ENDORSE" && decision !== "REJECT")
  ) {
    return NextResponse.json({ error: "invalid_parameters" }, { status: 400 });
  }

  try {
    const ctx = await requirePermission("agent:update");
    const owned = await prisma.kendraAgent.findFirst({
      where: { organizationId: ctx.organization.id, agentId, deletedAt: null },
      select: { agentId: true },
    });
    if (!owned) throw new AuthzError(403, "forbidden");
  } catch (error) {
    return authzErrorResponse(error);
  }

  try {
    const data = await callPythonBackend("/api/kendra/appeal/endorse", {
      appeal_id: appealId,
      guarantor_agent_id: agentId,
      decision,
    });
    return NextResponse.json(data);
  } catch (error: unknown) {
    const status = error instanceof PythonBackendError ? error.status : 500;
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to endorse appeal" },
      { status },
    );
  }
}
