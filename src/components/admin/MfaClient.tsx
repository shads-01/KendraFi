"use client";

import { useEffect, useState } from "react";
import { Bi } from "@/components/admin/Bi";

type Factor = { id: string; type: string; status: string; name: string | null };

/** Enrol an authenticator app, then prove a code. The secret is shown only inside the QR image the server returns. */
export function MfaClient({ currentLevel }: { currentLevel: string | null }) {
  const [factors, setFactors] = useState<Factor[]>([]);
  const [qr, setQr] = useState<{ factorId: string; qrCode: string } | null>(null);
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [msg, setMsg] = useState<{ en: string; bn: string; tone: "ok" | "err" } | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    const res = await fetch("/api/admin/mfa", { cache: "no-store", credentials: "same-origin" });
    if (res.ok) setFactors(((await res.json()) as { factors: Factor[] }).factors);
  }
  useEffect(() => { void load(); }, []);

  async function post(body: unknown) {
    setBusy(true);
    const res = await fetch("/api/admin/mfa", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), credentials: "same-origin",
    });
    setBusy(false);
    return { ok: res.ok, status: res.status, json: (await res.json().catch(() => ({}))) as Record<string, unknown> };
  }

  async function enroll() {
    const r = await post({ action: "enroll" });
    if (!r.ok) return setMsg({ en: `Could not start enrolment (${String(r.json.error ?? r.status)}).`, bn: `নিবন্ধন শুরু করা যায়নি (${String(r.json.error ?? r.status)})।`, tone: "err" });
    setQr({ factorId: r.json.factorId as string, qrCode: r.json.qrCode as string });
    setMsg(null);
  }

  async function challenge() {
    if (!qr) return;
    const r = await post({ action: "challenge", factorId: qr.factorId });
    if (!r.ok) return setMsg({ en: "Could not create a challenge.", bn: "চ্যালেঞ্জ তৈরি করা যায়নি।", tone: "err" });
    setChallengeId(r.json.challengeId as string);
  }

  async function verify() {
    if (!qr || !challengeId) return;
    const r = await post({ action: "verify", factorId: qr.factorId, challengeId, code });
    if (!r.ok) return setMsg({ en: "That code did not match. Try the current code.", bn: "কোডটি মেলেনি। বর্তমান কোডটি দিন।", tone: "err" });
    setMsg({ en: "Verified. Sign in again to use the admin pages.", bn: "যাচাই সম্পন্ন। অ্যাডমিন পাতা ব্যবহারের জন্য আবার সাইন ইন করুন।", tone: "ok" });
    setQr(null); setChallengeId(null); setCode("");
    await load();
  }

  const verified = factors.some((f) => f.status === "verified");
  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm text-kf-mute">
        <Bi en={`Current assurance level: ${currentLevel ?? "unknown"}`} bn={`বর্তমান নিশ্চয়তার স্তর: ${currentLevel ?? "অজানা"}`} />
      </p>
      {msg ? (
        <p role="status" className={`text-sm ${msg.tone === "ok" ? "text-kf-good" : "text-kf-act"}`}><Bi en={msg.en} bn={msg.bn} /></p>
      ) : null}
      {!verified && !qr ? (
        <button type="button" disabled={busy} onClick={enroll} className="w-fit rounded-kf-stamp bg-kf-act px-3 py-1.5 text-sm font-medium text-kf-on-accent disabled:opacity-50">
          <Bi en="Set up authenticator app" bn="অথেনটিকেটর অ্যাপ সেট আপ" />
        </button>
      ) : null}
      {verified ? (
        <p className="text-sm text-kf-good"><Bi en="An authenticator app is set up for this account." bn="এই অ্যাকাউন্টের জন্য অথেনটিকেটর অ্যাপ সেট আছে।" /></p>
      ) : null}
      {qr ? (
        <div className="flex flex-col gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={qr.qrCode} alt="Scan this QR code with your authenticator app" className="h-48 w-48 bg-white p-2" />
          {!challengeId ? (
            <button type="button" disabled={busy} onClick={challenge} className="w-fit rounded-kf-stamp border border-kf-line px-3 py-1.5 text-sm">
              <Bi en="I scanned it" bn="স্ক্যান করেছি" />
            </button>
          ) : (
            <form onSubmit={(e) => { e.preventDefault(); void verify(); }} className="flex flex-wrap items-end gap-2">
              <label className="flex flex-col gap-1 text-sm">
                <Bi en="6-digit code" bn="৬ সংখ্যার কোড" className="text-kf-mute" />
                <input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" autoComplete="one-time-code"
                  className="w-32 rounded-kf-stamp border border-kf-line bg-kf-input px-2 py-1 tabular-nums text-kf-ink" />
              </label>
              <button type="submit" disabled={busy || code.length !== 6} className="rounded-kf-stamp bg-kf-act px-3 py-1.5 text-sm font-medium text-kf-on-accent disabled:opacity-50">
                <Bi en="Verify" bn="যাচাই" />
              </button>
            </form>
          )}
        </div>
      ) : null}
    </div>
  );
}
