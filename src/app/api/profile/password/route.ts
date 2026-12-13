import { NextRequest, NextResponse } from "next/server";
import { authNotConfiguredResponse, authzErrorResponse, createAuthServerClient, isAuthConfigured, requirePermission } from "@/lib/auth-context";

// POST /api/profile/password — change the signed-in person's password. The current password is checked first,
// so a left-open session alone cannot change it.
export async function POST(req: NextRequest) {
  if (!isAuthConfigured()) return authNotConfiguredResponse();
  try {
    const ctx = await requirePermission("org:read");
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const current = body?.currentPassword;
    const next = body?.newPassword;
    if (typeof current !== "string" || !current) return NextResponse.json({ error: "current_password_required" }, { status: 400 });
    if (typeof next !== "string" || next.length < 8 || next.length > 72) return NextResponse.json({ error: "weak_password" }, { status: 400 });
    if (next === current) return NextResponse.json({ error: "same_password" }, { status: 400 });

    const supabase = createAuthServerClient();
    const check = await supabase.auth.signInWithPassword({ email: ctx.user.email, password: current });
    if (check.error) return NextResponse.json({ error: "wrong_current_password" }, { status: 401 });
    const { error } = await supabase.auth.updateUser({ password: next });
    if (error) return NextResponse.json({ error: error.code === "weak_password" ? "weak_password" : "update_failed" }, { status: 400 });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return authzErrorResponse(e);
  }
}
