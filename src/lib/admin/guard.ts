import "server-only";
import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { notFound, redirect } from "next/navigation";
import { createAuthServerClient, getAuthContext, type AuthContext } from "@/lib/auth-context";
import { prisma } from "@/lib/prisma";
import { supabaseServer } from "@/lib/supabase-server";
import { endUserIp } from "@/lib/zerotrust";
import { ADMIN_ROLES, canAdmin, type AdminAction, type AdminRole } from "@/lib/admin/rbac";

// Platform-admin session guard (design §7, ADR-0010). The single source of
// admin identity for every /admin page and /api/admin route: middleware is
// coarse signed-in gating only, every surface repeats this check.

export type AdminContext = { auth: AuthContext; adminId: string; role: AdminRole; sessionId: string };

// 401/403/404/429 come from the guard; 400/409/415/502 are raised by route handlers and actions.
export type AdminErrorStatus = 400 | 401 | 403 | 404 | 409 | 415 | 429 | 502;

export class AdminError extends Error {
  readonly status: AdminErrorStatus;
  readonly code: string;
  readonly retryAfterSeconds?: number;
  constructor(status: AdminErrorStatus, code: string, retryAfterSeconds?: number) {
    super(code);
    this.name = "AdminError";
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const ADMIN_IDLE_MS = 30 * 60_000;
export const ADMIN_TOUCH_MS = 60_000;

/**
 * Fail closed: AAL2 is required everywhere except development/test, where only an
 * explicit `ADMIN_REQUIRE_MFA=false` opts out. Unset/staging NODE_ENV requires MFA.
 */
export function adminMfaRequired(): boolean {
  const env = process.env.NODE_ENV;
  if (env === "development" || env === "test") return process.env.ADMIN_REQUIRE_MFA !== "false";
  return true;
}

/** Decode (not verify) the cookie session's JWT payload. Only called after getUser() validated it. */
function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    return payload && typeof payload === "object" ? (payload as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

type Supa = ReturnType<typeof createAuthServerClient>;

async function sessionClaims(supabase: Supa, authUserId: string): Promise<{ sessionId: string }> {
  const { data, error } = await supabase.auth.getSession();
  const accessToken = data?.session?.access_token;
  if (error || !accessToken) throw new AdminError(401, "unauthenticated");
  const claims = decodeJwtPayload(accessToken);
  if (!claims || claims.sub !== authUserId) throw new AdminError(401, "unauthenticated");
  const sessionId = claims.session_id;
  if (typeof sessionId !== "string" || !UUID_RE.test(sessionId)) throw new AdminError(401, "unauthenticated");
  return { sessionId: sessionId.toLowerCase() };
}

// --------------------------------------------------------------------------
// Rate limiting and origin checks (shared with src/lib/admin/http.ts)
// --------------------------------------------------------------------------

export const ADMIN_RATE_LIMITS = {
  read: 120,
  mutation: 30,
  reveal: 5,
  mfa: 5,
} as const;
export type AdminRateBucket = keyof typeof ADMIN_RATE_LIMITS;

async function rateLimitRpc(scopeKey: string, limit: number): Promise<{ allowed: boolean; retryAfter: number }> {
  const { data, error } = await supabaseServer.rpc("check_rate_limit_atomic", {
    p_scope_key: scopeKey,
    p_limit: limit,
    p_window_seconds: 60,
  });
  if (error || !data || typeof data !== "object") throw new Error("rate_limit_unavailable");
  const row = data as { allowed?: unknown; retry_after?: unknown };
  return { allowed: row.allowed === true, retryAfter: Number(row.retry_after) || 60 };
}

/** Atomic per-admin limit via the existing `check_rate_limit_atomic` RPC. Fails closed. */
export async function adminRateLimit(bucket: AdminRateBucket, adminId: string): Promise<void> {
  const { allowed, retryAfter } = await rateLimitRpc(`admin:${bucket}:${adminId}`, ADMIN_RATE_LIMITS[bucket]);
  if (!allowed) throw new AdminError(429, "rate_limited", retryAfter);
}

/** Exact origins from `KENDRA_ALLOWED_ORIGINS`; localhost is the default only outside production. */
export function allowedAdminOrigins(): string[] {
  const raw = process.env.KENDRA_ALLOWED_ORIGINS ?? (process.env.NODE_ENV === "production" ? "" : "http://localhost:3000");
  return raw
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);
}

/** Same-origin check for every state-changing verb: a missing Origin is rejected too. */
export function assertAdminOrigin(req: Request): void {
  const origin = req.headers.get("origin");
  if (!origin || !allowedAdminOrigins().includes(origin)) throw new AdminError(403, "bad_origin");
}

/** Reuse a caller's `x-request-id` only when it is a UUID; otherwise mint one. */
export function resolveRequestId(req?: Request): string {
  const incoming = req?.headers.get("x-request-id");
  return incoming && UUID_RE.test(incoming) ? incoming.toLowerCase() : randomUUID();
}

// --------------------------------------------------------------------------
// Denied-access evidence
// --------------------------------------------------------------------------

/**
 * Best-effort `ADMIN_ACCESS_DENIED` row, throttled to once/user/minute. Never
 * alters the denial itself and never records email, path query, or PII.
 */
async function recordDenied(
  auth: AuthContext,
  grant: { id: string; role: string } | null,
  reason: "no_grant" | "disabled" | "forbidden",
  action: AdminAction,
): Promise<void> {
  try {
    const { allowed } = await rateLimitRpc(`admin:denied:${auth.user.id}`, 1);
    if (!allowed) return;
    await prisma.adminAuditLog.create({
      data: {
        adminId: reason === "forbidden" && grant ? grant.id : null,
        userId: auth.user.id,
        adminRole: reason === "forbidden" && grant ? grant.role : null,
        action: "ADMIN_ACCESS_DENIED",
        meta: { reason, requested: action },
        ip: (await endUserIp()) ?? null,
      },
    });
  } catch {
    // Evidence is best-effort here; the caller still receives its denial.
  }
}

// --------------------------------------------------------------------------
// Session activity (per Auth session, design §6)
// --------------------------------------------------------------------------

async function touchSession(supabase: Supa, sessionId: string, adminId: string): Promise<void> {
  const now = new Date();
  const row = await prisma.adminSessionActivity.findUnique({
    where: { sessionId },
    select: { adminId: true, lastSeenAt: true },
  });
  if (!row) {
    try {
      await prisma.adminSessionActivity.upsert({
        where: { sessionId },
        create: { sessionId, adminId, lastSeenAt: now },
        update: {},
      });
    } catch (e) {
      // A concurrent first request created it; the next request re-reads it.
      if ((e as { code?: string })?.code !== "P2002") throw e;
    }
    return;
  }
  if (row.adminId !== adminId) throw new AdminError(401, "unauthenticated");
  const idleFor = now.getTime() - row.lastSeenAt.getTime();
  if (idleFor > ADMIN_IDLE_MS) {
    // Revoke only this session; the browser is told to sign out by the 401.
    await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
    throw new AdminError(401, "session_idle");
  }
  if (idleFor >= ADMIN_TOUCH_MS) {
    await prisma.adminSessionActivity.updateMany({
      where: { sessionId, lastSeenAt: { lt: new Date(now.getTime() - ADMIN_TOUCH_MS) } },
      data: { lastSeenAt: now },
    });
  }
}

// --------------------------------------------------------------------------
// The guard
// --------------------------------------------------------------------------

/**
 * Resolve and authorize the platform admin for `action`.
 * 401 signed out / bad session / idle · 404 no active grant · 403 mfa_required / forbidden.
 */
export async function requireAdmin(
  action: AdminAction,
  options: { allowAal1?: boolean; recordDenials?: boolean } = {},
): Promise<AdminContext> {
  const recordDenials = options.recordDenials ?? true;
  const auth = await getAuthContext();
  if (!auth) throw new AdminError(401, "unauthenticated");

  const supabase = createAuthServerClient();
  const { sessionId } = await sessionClaims(supabase, auth.user.authUserId);

  const grant = await prisma.platformAdmin.findUnique({
    where: { userId: auth.user.id },
    select: { id: true, role: true, disabledAt: true },
  });
  if (!grant || grant.disabledAt || !(ADMIN_ROLES as readonly string[]).includes(grant.role)) {
    if (recordDenials) await recordDenied(auth, null, grant?.disabledAt ? "disabled" : "no_grant", action);
    throw new AdminError(404, "not_found");
  }

  await touchSession(supabase, sessionId, grant.id);

  if (adminMfaRequired() && !options.allowAal1) {
    const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (error || data?.currentLevel !== "aal2") throw new AdminError(403, "mfa_required");
  }

  if (!canAdmin(grant.role, action)) {
    if (recordDenials) await recordDenied(auth, grant, "forbidden", action);
    throw new AdminError(403, "forbidden");
  }

  return { auth, adminId: grant.id, role: grant.role as AdminRole, sessionId };
}

/**
 * Non-throwing variant for shells that only decide what to render. It never
 * writes ADMIN_ACCESS_DENIED rows: probing is not an access attempt.
 */
export async function getAdminContext(action: AdminAction = "dashboard:read"): Promise<AdminContext | null> {
  try {
    return await requireAdmin(action, { recordDenials: false });
  } catch (e) {
    if (e instanceof AdminError) return null;
    throw e;
  }
}

function safeAdminPath(next: string): string {
  return /^\/admin(\/[A-Za-z0-9\-_/]*)?(\?[A-Za-z0-9\-_=&%.]*)?$/.test(next) && !next.startsWith("//")
    ? next
    : "/admin";
}

/**
 * Server-page guard: 401 → /login?next=…, non-admin → notFound(), AAL1 →
 * /admin/mfa, wrong role → overview with a denied flag. Never renders content.
 */
export async function requireAdminPage(
  action: AdminAction,
  nextPath = "/admin",
  options: { allowAal1?: boolean } = {},
): Promise<AdminContext> {
  try {
    return await requireAdmin(action, { allowAal1: options.allowAal1 });
  } catch (e) {
    if (!(e instanceof AdminError)) throw e;
    if (e.status === 401) redirect(`/login?next=${encodeURIComponent(safeAdminPath(nextPath))}`);
    if (e.status === 404) notFound();
    if (e.code === "mfa_required") redirect("/admin/mfa");
    if (e.status === 403) redirect("/admin?denied=1");
    throw e;
  }
}

/** JSON error with request id, `no-store`, and Retry-After on 429. Unknown errors never leak detail. */
export function adminErrorResponse(error: unknown, requestId: string = randomUUID()): NextResponse {
  const headers: Record<string, string> = { "Cache-Control": "no-store", "x-request-id": requestId };
  if (error instanceof AdminError) {
    const body: Record<string, unknown> = { error: error.code, requestId };
    if (error.status === 429 && error.retryAfterSeconds) {
      headers["Retry-After"] = String(error.retryAfterSeconds);
      body.retryAfterSeconds = error.retryAfterSeconds;
    }
    return NextResponse.json(body, { status: error.status, headers });
  }
  console.error("admin route error", { requestId, name: (error as Error)?.name ?? "unknown" });
  return NextResponse.json({ error: "internal_error", requestId }, { status: 500, headers });
}

/**
 * Revoke every Supabase Auth session of a disabled admin by `authUserId`.
 * `auth.admin.signOut()` needs the target's JWT (which we never hold), so the
 * sessions are deleted directly; refresh tokens cascade. The guard denies a
 * disabled grant on its very next request regardless.
 */
export async function disableAdminSessions(authUserId: string): Promise<void> {
  if (!UUID_RE.test(authUserId)) throw new Error("invalid_auth_user_id");
  await prisma.$executeRaw`DELETE FROM auth.sessions WHERE user_id = ${authUserId}::uuid`;
}
