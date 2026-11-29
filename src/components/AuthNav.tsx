"use client";

import { useEffect, useState } from "react";
import { getAuthBrowserClient } from "@/lib/supabase-auth-browser";

export default function AuthNav() {
  const [email, setEmail] = useState<string | null>(null);

  useEffect(() => {
    const supabase = getAuthBrowserClient();
    supabase.auth.getSession().then(({ data }) => {
      setEmail(data.session?.user.email ?? null);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      setEmail(session?.user.email ?? null);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  async function handleSignOut() {
    await fetch("/api/auth/logout", { method: "POST" });
    window.location.href = "/";
  }

  return (
    <div className="flex items-center gap-1.5 sm:gap-2 pl-2 sm:pl-3 border-l border-[var(--kf-line)] shrink-0">
      {email ? (
        <>
          <a
            href="/team"
            className="inline-flex items-center min-h-[44px] sm:min-h-[36px] text-[13px] font-semibold text-[var(--kf-mute)] hover:text-[var(--kf-ink)] whitespace-nowrap transition-colors"
          >
            Dashboard
          </a>
          <span
            className="hidden sm:inline text-xs font-mono text-[var(--kf-mute)] max-w-[120px] truncate"
            title={email}
          >
            {email}
          </span>
          <button
            type="button"
            onClick={handleSignOut}
            className="inline-flex items-center min-h-[44px] sm:min-h-[36px] text-[13px] font-semibold text-[var(--kf-mute)] hover:text-[var(--kf-accent-ink)] whitespace-nowrap transition-colors"
          >
            Sign out
          </button>
        </>
      ) : (
        <>
          <a
            href="/login"
            className="inline-flex items-center min-h-[44px] sm:min-h-[36px] text-[13px] font-medium text-[var(--kf-mute)] hover:text-[var(--kf-ink)] px-1.5 sm:px-2 whitespace-nowrap transition-colors"
          >
            Log in
          </a>
          <a
            href="/signup"
            className="inline-flex items-center min-h-[44px] sm:min-h-[36px] text-[13px] font-semibold text-[var(--kf-ink)] bg-[var(--kf-surface-2)] hover:border-[var(--kf-peer)] border border-[var(--kf-line)] px-2.5 sm:px-3 rounded-[8px] whitespace-nowrap transition-colors"
          >
            Sign up
          </a>
        </>
      )}
    </div>
  );
}
