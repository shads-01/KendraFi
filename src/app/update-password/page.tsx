"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { SigningMark } from "@/components/SigningMark";

export default function UpdatePasswordPage() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleUpdate(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/update-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(
          res.status === 401
            ? "This reset link is invalid or expired. Request a new one."
            : data.error || "Request failed"
        );
        return;
      }
      router.push("/");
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
              Set a new password
            </h1>
            <p className="text-xs text-[var(--kf-mute)]">Choose a password of at least 8 characters.</p>
          </div>
        </div>

        <form onSubmit={handleUpdate} className="space-y-4 mt-2 pb-4">
          <div>
            <label htmlFor="password" className="block text-xs font-bold text-[var(--kf-mute)] mb-1.5">
              New password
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
          <button
            type="submit"
            disabled={busy}
            data-variant="accent"
            className="kf-btn-paper w-full disabled:opacity-50"
          >
            Update password
          </button>
        </form>

        <div className="kf-loan__stub text-center">
          <a href="/reset-password" className="text-xs font-semibold text-[var(--kf-peer)] hover:underline">
            Request a new reset link
          </a>
        </div>
      </article>
    </main>
  );
}
