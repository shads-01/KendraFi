import { NextResponse } from "next/server";
import { createAuthServerClient } from "@/lib/auth-context";
import {
  adminErrorResponse,
  adminRateLimit,
  assertAdminOrigin,
  requireAdmin,
  resolveRequestId,
} from "@/lib/admin/guard";

// Self-service TOTP enrollment/challenge/verify for an active admin at AAL1
// (design §7 MFA). Every call goes through the cookie-bound Supabase client.
// The raw `secret`/`uri` fields are never returned as text, persisted, or
// logged; the QR image necessarily encodes them for the authenticator app.
// Only `verify` (a code guess) uses the 5/minute MFA bucket; enroll/challenge
// use the ordinary mutation bucket so one typo cannot lock out enrollment.

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type MfaInput =
  | { action: "enroll" }
  | { action: "challenge"; factorId: string }
  | { action: "verify"; factorId: string; challengeId: string; code: string };

function parseInput(raw: unknown): MfaInput | null {
  if (!raw || typeof raw !== "object") return null;
  const body = raw as Record<string, unknown>;
  const uuid = (v: unknown) => typeof v === "string" && UUID_RE.test(v);
  switch (body.action) {
    case "enroll":
      return { action: "enroll" };
    case "challenge":
      return uuid(body.factorId) ? { action: "challenge", factorId: body.factorId as string } : null;
    case "verify":
      return uuid(body.factorId) && uuid(body.challengeId) && typeof body.code === "string" && /^\d{6}$/.test(body.code)
        ? { action: "verify", factorId: body.factorId as string, challengeId: body.challengeId as string, code: body.code }
        : null;
    default:
      return null;
  }
}

function ok(body: unknown, requestId: string) {
  return NextResponse.json(body, { headers: { "Cache-Control": "no-store", "x-request-id": requestId } });
}

function fail(status: number, error: string, requestId: string) {
  return NextResponse.json(
    { error, requestId },
    { status, headers: { "Cache-Control": "no-store", "x-request-id": requestId } },
  );
}

export async function GET(req: Request) {
  const requestId = resolveRequestId(req);
  try {
    const admin = await requireAdmin("mfa:manage", { allowAal1: true });
    await adminRateLimit("read", admin.adminId);
    const supabase = createAuthServerClient();
    const [aal, factors] = await Promise.all([
      supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
      supabase.auth.mfa.listFactors(),
    ]);
    if (aal.error || factors.error) return fail(502, "mfa_unavailable", requestId);
    return ok(
      {
        currentLevel: aal.data?.currentLevel ?? null,
        nextLevel: aal.data?.nextLevel ?? null,
        factors: (factors.data?.all ?? []).map((f) => ({
          id: f.id,
          type: f.factor_type,
          status: f.status,
          name: f.friendly_name ?? null,
        })),
      },
      requestId,
    );
  } catch (e) {
    return adminErrorResponse(e, requestId);
  }
}

export async function POST(req: Request) {
  const requestId = resolveRequestId(req);
  try {
    assertAdminOrigin(req);
    const admin = await requireAdmin("mfa:manage", { allowAal1: true });
    if (!(req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
      return fail(415, "unsupported_media_type", requestId);
    }
    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      return fail(400, "invalid_input", requestId);
    }
    const input = parseInput(raw);
    if (!input) return fail(400, "invalid_input", requestId);
    await adminRateLimit(input.action === "verify" ? "mfa" : "mutation", admin.adminId);

    const supabase = createAuthServerClient();
    if (input.action === "enroll") {
      // Defense in depth: an AAL1 session must not add a factor beside a verified one.
      const factors = await supabase.auth.mfa.listFactors();
      if (factors.error) return fail(502, "mfa_unavailable", requestId);
      if ((factors.data?.all ?? []).some((f) => f.status === "verified")) {
        return fail(409, "mfa_already_enrolled", requestId);
      }
      const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp" });
      if (error || !data || data.type !== "totp") return fail(400, "mfa_failed", requestId);
      // `secret` and `uri` are dropped; only the QR image leaves the server.
      return ok({ factorId: data.id, qrCode: data.totp.qr_code }, requestId);
    }
    if (input.action === "challenge") {
      const { data, error } = await supabase.auth.mfa.challenge({ factorId: input.factorId });
      if (error || !data) return fail(400, "mfa_failed", requestId);
      return ok({ challengeId: data.id }, requestId);
    }
    const { error } = await supabase.auth.mfa.verify({
      factorId: input.factorId,
      challengeId: input.challengeId,
      code: input.code,
    });
    if (error) return fail(400, "mfa_failed", requestId);
    return ok({ ok: true }, requestId);
  } catch (e) {
    return adminErrorResponse(e, requestId);
  }
}
