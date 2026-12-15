import { Bi } from "@/components/admin/Bi";
import { MfaClient } from "@/components/admin/MfaClient";
import { requireAdminPage } from "@/lib/admin/guard";
import { createAuthServerClient } from "@/lib/auth-context";

export const dynamic = "force-dynamic";

// The one admin page that accepts an AAL1 session: an admin without MFA must be able to reach it to enrol.
export default async function MfaPage() {
  await requireAdminPage("mfa:manage", "/admin/mfa", { allowAal1: true });
  const supabase = createAuthServerClient();
  const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  return (
    <div className="flex max-w-xl flex-col gap-4">
      <h1 className="font-display text-2xl"><Bi en="Security" bn="নিরাপত্তা" /></h1>
      <MfaClient currentLevel={data?.currentLevel ?? null} />
    </div>
  );
}
