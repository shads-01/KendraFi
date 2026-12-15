"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Bi } from "@/components/admin/Bi";
import { ConfirmActionDialog } from "@/components/admin/ConfirmActionDialog";

/**
 * Suspend (APPROVED → SUSPENDED) and reinstate (SUSPENDED → APPROVED). Buttons are shown only to roles that may use
 * them, and the server enforces the same rule. Each action records a reason in the audit log.
 */
export function ShopSuspensionActions({ profileId, status, canSuspend, canReinstate }: {
  profileId: string;
  status: string;
  canSuspend: boolean;
  canReinstate: boolean;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<"suspend" | "reinstate" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(reason: string) {
    if (!mode) return;
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/admin/shops/${profileId}/${mode}`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ reason }),
    });
    setBusy(false);
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      setError(`${body.error ?? res.status}`);
      return;
    }
    setMode(null);
    router.refresh();
  }

  const suspendable = canSuspend && status === "APPROVED";
  const reinstatable = canReinstate && status === "SUSPENDED";
  if (!suspendable && !reinstatable) return null;
  const isSuspend = mode === "suspend";
  return (
    <div className="flex flex-col gap-2">
      {suspendable ? (
        <button type="button" onClick={() => setMode("suspend")} className="w-fit rounded-kf-stamp border border-kf-warn px-3 py-1.5 text-sm text-kf-warn">
          <Bi en="Suspend shop" bn="দোকান স্থগিত করুন" />
        </button>
      ) : null}
      {reinstatable ? (
        <button type="button" onClick={() => setMode("reinstate")} className="w-fit rounded-kf-stamp border border-kf-good px-3 py-1.5 text-sm text-kf-good">
          <Bi en="Reinstate shop" bn="দোকান পুনর্বহাল করুন" />
        </button>
      ) : null}
      <ConfirmActionDialog
        open={!!mode}
        titleEn={isSuspend ? "Suspend this shop" : "Reinstate this shop"}
        titleBn={isSuspend ? "এই দোকান স্থগিত করুন" : "এই দোকান পুনর্বহাল করুন"}
        bodyEn={isSuspend
          ? "New loans, bids, signatures and group actions stop. Repayments continue as normal."
          : "The shop can take new commitments again. Requires all three documents verified and viewed by you."}
        bodyBn={isSuspend
          ? "নতুন ঋণ, বিড, স্বাক্ষর ও দলের কাজ বন্ধ হবে। পরিশোধ আগের মতো চলবে।"
          : "দোকান আবার নতুন দায় নিতে পারবে। তিনটি নথি যাচাইকৃত ও আপনার দেখা হতে হবে।"}
        confirmEn={isSuspend ? "Suspend" : "Reinstate"}
        confirmBn={isSuspend ? "স্থগিত" : "পুনর্বহাল"}
        requireReason
        busy={busy}
        error={error}
        onConfirm={run}
        onCancel={() => { setMode(null); setError(null); }}
      />
    </div>
  );
}
