"use client";

import Link from "next/link";
import { SigningMark } from "@/components/SigningMark";

export default function NotFound() {
  return (
    <main className="min-h-screen flex items-center justify-center bg-[var(--kf-bg)] text-[var(--kf-ink)] px-4 py-10">
      <article className="kf-loan w-full max-w-md text-center">
        <div className="flex flex-col items-center gap-3 pb-2">
          <SigningMark variant="seal" signed={0} size={72} label="KendraFi seal mark" />
          <div className="font-mono text-xs font-semibold uppercase tracking-widest text-[var(--kf-mute)]">
            HTTP 404 · Unmapped Route
          </div>
          <h1 className="text-3xl font-extrabold font-display text-[var(--kf-ink)]">
            Page Not Found
          </h1>
          <p className="max-w-sm text-[15px] text-[var(--kf-mute)] leading-relaxed">
            The requested resource could not be found. Return to the KendraFi workspace to simulate or audit merchant syndicates.
          </p>
        </div>

        <div className="kf-loan__stub">
          <Link href="/" className="kf-btn-paper kf-btn--go w-full" data-variant="accent">
            <span>Return to Workspace</span>
          </Link>
        </div>
      </article>
    </main>
  );
}
