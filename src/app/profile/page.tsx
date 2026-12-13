import { redirect } from "next/navigation";
import { getAuthContext } from "@/lib/auth-context";
import ProfileClient from "@/components/ProfileClient";

export const metadata = { title: "Profile & wallet · KendraFi" };

export default async function ProfilePage({
  searchParams,
}: {
  searchParams: Promise<{ lang?: string; tab?: string; action?: string }>;
}) {
  const ctx = await getAuthContext().catch(() => null);
  if (!ctx) redirect("/login");
  const { lang, tab, action } = await searchParams;
  return (
    <ProfileClient
      initialLang={lang === "en" ? "en" : "bn"}
      initialTab={tab === "profile" || tab === "security" || tab === "documents" ? tab : "wallet"}
      initialAction={action === "topup" || action === "cashout" || action === "transfer" ? action : null}
    />
  );
}
