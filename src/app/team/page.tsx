import { redirect } from "next/navigation";
import { getAuthContext } from "@/lib/auth-context";
import TeamClient from "./TeamClient";
import { SigningMark } from "@/components/SigningMark";

export default async function TeamPage({
  searchParams,
}: {
  searchParams: Promise<{ invite_token?: string }>;
}) {
  const ctx = await getAuthContext();
  if (!ctx) redirect("/login");
  const { invite_token: inviteToken } = await searchParams;

  return (
    <main className="min-h-screen bg-[var(--kf-bg)] text-[var(--kf-ink)] p-6">
      <div className="mx-auto w-full max-w-3xl">
        <header className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--kf-line)]">
          <div className="flex items-center gap-3">
            <SigningMark variant="seal" signed={4} size={36} label="KendraFi seal mark" />
            <h1 className="text-xl font-extrabold font-display text-[var(--kf-ink)]">Team</h1>
          </div>
          <p className="text-xs font-semibold text-[var(--kf-mute)] flex items-center gap-2">
            <span>{ctx.organization.name}</span>
            <span className="inline-block text-xs font-bold text-[var(--kf-on-accent)] bg-[var(--kf-act)] rounded-full px-3 py-1">
              {ctx.role}
            </span>
          </p>
        </header>
        <TeamClient
          myRole={ctx.role}
          myUserId={ctx.user.id}
          inviteToken={inviteToken ?? null}
        />
      </div>
    </main>
  );
}
