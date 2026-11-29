"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { sanitizeRedirect } from "@/lib/next-redirect";
import { SigningMark } from "@/components/SigningMark";

export default function SignupPage() {
  const router = useRouter();
  const [next, setNext] = useState("/");
  const [invited, setInvited] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setNext(sanitizeRedirect(params.get("next"), window.location.origin));
    setInvited(Boolean(params.get("invite_token")));
  }, []);

  async function handleSignup(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Signup failed");
        return;
      }
      if (data.has_session) {
        router.push(next);
      } else {
        setNotice("Account created. Check your inbox to confirm your email, then log in.");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen flex items-center justify-center bg-[var(--kf-bg)] text-[var(--kf-ink)] px-4 py-10">
      <article className="kf-loan w-full max-w-sm">
        <div className="flex items-center gap-3 pb-1">
          <SigningMark variant="seal" signed={4} size={42} label="KendraFi seal mark" />
          <div>
            <h1 className="text-xl font-extrabold font-display text-[var(--kf-ink)]">
              Create your KendraFi account
            </h1>
            <p className="text-xs text-[var(--kf-mute)]">
              We&rsquo;ll set up your organization automatically from your email.
            </p>
          </div>
        </div>

        {invited && (
          <p className="rounded-lg border border-[var(--kf-good)] bg-[var(--status-valid-bg)] px-3 py-2 text-xs font-semibold text-[var(--kf-good)]">
            You were invited to a team — sign up with the invited email to join.
          </p>
        )}

        <form onSubmit={handleSignup} className="space-y-4 mt-2 pb-4">
          <div>
            <label htmlFor="email" className="block text-xs font-bold text-[var(--kf-mute)] mb-1.5">
              Work email
            </label>
            <input
              id="email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full min-h-[44px] rounded-[10px] border border-[var(--kf-line)] bg-[var(--kf-surface-2)] px-3 py-2 text-sm text-[var(--kf-ink)] focus:outline-none focus:ring-2 focus:ring-[var(--kf-peer)]"
            />
          </div>
          <div>
            <label htmlFor="password" className="block text-xs font-bold text-[var(--kf-mute)] mb-1.5">
              Password <span className="font-normal opacity-75">(min 8 characters)</span>
            </label>
            <input
              id="password"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full min-h-[44px] rounded-[10px] border border-[var(--kf-line)] bg-[var(--kf-surface-2)] px-3 py-2 text-sm text-[var(--kf-ink)] focus:outline-none focus:ring-2 focus:ring-[var(--kf-peer)]"
            />
          </div>
          {error && (
            <p role="alert" className="text-xs font-semibold text-[var(--kf-accent-ink)]">
              {error}
            </p>
          )}
          {notice && (
            <p role="status" className="text-xs font-semibold text-[var(--kf-good)]">
              {notice}
            </p>
          )}
          <button
            type="submit"
            disabled={busy}
            data-variant="accent"
            className="kf-btn-paper w-full disabled:opacity-50"
          >
            Sign up
          </button>
        </form>

        <div className="kf-loan__stub text-center">
          <a href="/login" className="text-xs font-semibold text-[var(--kf-peer)] hover:underline">
            Already have an account? Log in
          </a>
        </div>
      </article>
    </main>
  );
}
