"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { getAuthBrowserClient } from "@/lib/supabase-auth-browser";
import { sanitizeRedirect } from "@/lib/next-redirect";
import { SigningMark } from "@/components/SigningMark";

const LOGIN_ERRORS: Record<string, string> = {
  invalid_credentials: "Wrong email or password. · ইমেইল বা পাসওয়ার্ড ভুল।",
  email_not_confirmed:
    "Please confirm your email first — check your inbox. · আগে ইমেইল নিশ্চিত করুন — ইনবক্স দেখুন।",
};

export default function LoginPage() {
  const router = useRouter();
  const [next, setNext] = useState("/");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setNext(sanitizeRedirect(new URLSearchParams(window.location.search).get("next"), window.location.origin));
  }, []);

  async function post(path: string, body: object) {
    const res = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return res.ok ? null : ((await res.json().catch(() => ({}))).error as string) || "Request failed";
  }

  async function handlePasswordLogin(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    const err = await post("/api/auth/login", { email, password });
    setBusy(false);
    if (err) setError(err);
    else router.push(next);
  }

  async function handleMagicLink(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    const err = await post("/api/auth/magic-link", { email });
    setBusy(false);
    if (err) setError(err);
    else setNotice("Check your inbox for the sign-in link.");
  }

  async function handleGoogle() {
    setBusy(true);
    setError(null);
    try {
      const { error } = await getAuthBrowserClient().auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: `${window.location.origin}/api/auth/callback` },
      });
      if (error) setError(error.message);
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
              Log in to KendraFi
            </h1>
            <p className="text-xs text-[var(--kf-mute)]">
              Access your organization&rsquo;s syndicate workspace.
            </p>
          </div>
        </div>

        <form onSubmit={handlePasswordLogin} className="space-y-4 mt-2">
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
              className="w-full min-h-[44px] rounded-[10px] border border-[var(--kf-line)] bg-[var(--kf-surface-2)] px-3 py-2 text-sm text-[var(--kf-ink)] focus:outline-none focus:ring-2 focus:ring-[var(--kf-peer)]"
            />
          </div>
          <div>
            <label htmlFor="password" className="block text-xs font-bold text-[var(--kf-mute)] mb-1.5">
              Password
            </label>
            <input
              id="password"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full min-h-[44px] rounded-[10px] border border-[var(--kf-line)] bg-[var(--kf-surface-2)] px-3 py-2 text-sm text-[var(--kf-ink)] focus:outline-none focus:ring-2 focus:ring-[var(--kf-peer)]"
            />
          </div>
          {error && (
            <p role="alert" className="text-xs font-semibold text-[var(--kf-accent-ink)]">
              {LOGIN_ERRORS[error] ?? error}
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
            Log in
          </button>
        </form>

        <div className="space-y-2.5 pt-2 pb-4">
          <button
            type="button"
            onClick={handleMagicLink}
            disabled={busy || !email}
            data-variant="ghost"
            className="kf-btn-paper w-full text-sm disabled:opacity-50"
          >
            Email me a magic link
          </button>
          <button
            type="button"
            onClick={handleGoogle}
            disabled={busy}
            data-variant="ghost"
            className="kf-btn-paper w-full text-sm disabled:opacity-50"
          >
            Continue with Google
          </button>
        </div>

        <div className="kf-loan__stub flex justify-between text-xs font-semibold">
          <a href="/reset-password" className="text-[var(--kf-mute)] hover:text-[var(--kf-ink)]">
            Forgot password?
          </a>
          <a href="/signup" className="text-[var(--kf-peer)] hover:underline">
            Create an account
          </a>
        </div>
      </article>
    </main>
  );
}
