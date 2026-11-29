"use client";

import { useState } from "react";
import { SigningMark } from "@/components/SigningMark";

export default function ResetPasswordPage() {
  const [email, setEmail] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleReset(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Request failed");
        return;
      }
      setNotice("If an account exists for that email, a reset link is on its way.");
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
              Reset your password
            </h1>
            <p className="text-xs text-[var(--kf-mute)]">We&rsquo;ll email you a secure reset link.</p>
          </div>
        </div>

        <form onSubmit={handleReset} className="space-y-4 mt-2 pb-4">
          <div>
            <label htmlFor="email" className="block text-xs font-bold text-[var(--kf-mute)] mb-1.5">
              Email
            </label>
            <input
              id="email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full min-h-[44px] rounded-[10px] border border-[var(--kf-line)] bg-[var(--kf-surface-2)] px-3 py-2 text-sm text-[var(--kf-ink)] placeholder:text-[var(--kf-mute)] focus:outline-none focus:ring-2 focus:ring-[var(--kf-peer)]"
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
            Send reset link
          </button>
        </form>

        <div className="kf-loan__stub text-center">
          <a href="/login" className="text-xs font-semibold text-[var(--kf-peer)] hover:underline">
            Back to log in
          </a>
        </div>
      </article>
    </main>
  );
}
