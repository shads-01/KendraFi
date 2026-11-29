import { SigningMark } from "@/components/SigningMark";

export const metadata = {
  title: "Verify email | KendraFi",
};

// Landing page for Supabase email-confirmation links (the callback route
// exchanges the code first, then redirects here via ?next=/verify-email).
export default function VerifyEmailPage() {
  return (
    <main className="min-h-screen flex items-center justify-center bg-[var(--kf-bg)] text-[var(--kf-ink)] px-4 py-10">
      <article className="kf-loan w-full max-w-sm text-center">
        <div className="flex flex-col items-center gap-2 pb-2">
          <SigningMark variant="seal" signed={5} size={64} label="Verified seal mark" />
          <h1 className="mt-2 text-2xl font-extrabold font-display text-[var(--kf-ink)]">
            Email verified
          </h1>
          <p className="text-sm text-[var(--kf-mute)] leading-relaxed">
            Your email address is confirmed. You can now log in to your KendraFi workspace.
          </p>
        </div>
        <div className="kf-loan__stub">
          <a href="/login" className="kf-btn-paper kf-btn--go w-full" data-variant="accent">
            Go to log in
          </a>
        </div>
      </article>
    </main>
  );
}
