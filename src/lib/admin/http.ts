import "server-only";
import { NextResponse } from "next/server";
import type { AdminAction } from "@/lib/admin/rbac";
import {
  AdminError,
  adminErrorResponse,
  adminRateLimit,
  assertAdminOrigin,
  requireAdmin,
  resolveRequestId,
  type AdminContext,
  type AdminRateBucket,
} from "@/lib/admin/guard";

// The one wrapper every /api/admin route uses (design §7 shared HTTP
// protections). Order: request id → same-origin (state-changing verbs) →
// admin guard → JSON content type → per-admin rate limit → handler.

export type RequestMeta = { requestId: string; ip: string | null; userAgent: string | null };

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function isMutation(req: Request): boolean {
  return !SAFE_METHODS.has(req.method.toUpperCase());
}

/** Audit metadata for this request. The first forwarded hop matches `endUserIp()`. */
export function requestMeta(req: Request, requestId: string): RequestMeta {
  const fwd = req.headers.get("x-forwarded-for") ?? req.headers.get("x-real-ip") ?? "";
  const ip = fwd.split(",")[0].trim().slice(0, 64) || null;
  const ua = req.headers.get("user-agent");
  return { requestId, ip, userAgent: ua ? ua.slice(0, 512) : null };
}

/** Parse a JSON object body or throw 400 invalid_input. */
export async function readJson(req: Request): Promise<Record<string, unknown>> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new AdminError(400, "invalid_input");
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new AdminError(400, "invalid_input");
  return raw as Record<string, unknown>;
}

function finalize(res: NextResponse, requestId: string): NextResponse {
  res.headers.set("Cache-Control", "no-store");
  res.headers.set("x-request-id", requestId);
  return res;
}

export async function withAdminRoute<T>(
  req: Request,
  action: AdminAction,
  handler: (ctx: AdminContext, requestId: string) => Promise<T | NextResponse>,
  options: { bucket?: AdminRateBucket; allowAal1?: boolean } = {},
): Promise<NextResponse> {
  const requestId = resolveRequestId(req);
  try {
    const mutation = isMutation(req);
    if (mutation) assertAdminOrigin(req);
    const ctx = await requireAdmin(action, { allowAal1: options.allowAal1 });
    if (mutation && !(req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
      throw new AdminError(415, "unsupported_media_type");
    }
    await adminRateLimit(options.bucket ?? (mutation ? "mutation" : "read"), ctx.adminId);
    const result = await handler(ctx, requestId);
    if (result instanceof NextResponse) return finalize(result, requestId);
    return finalize(NextResponse.json(result ?? {}), requestId);
  } catch (e) {
    return adminErrorResponse(e, requestId);
  }
}
