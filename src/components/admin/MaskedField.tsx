"use client";

import { useEffect, useState } from "react";
import { Bi } from "@/components/admin/Bi";
import { ConfirmActionDialog } from "@/components/admin/ConfirmActionDialog";

/**
 * Masked by default. Reveal asks for a reason, calls the audited reveal route (one field, 5 per minute), shows the
 * value until hidden, and never stores it anywhere else.
 */
export function MaskedField({ profileId, field, labelEn, labelBn, masked, canReveal }: {
  profileId: string;
  field: "nid" | "mfs" | "dob";
  labelEn: string;
  labelBn: string;
  masked: string;
  canReveal: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A revealed value is masked again after 60 seconds (design §12), without a reload.
  useEffect(() => {
    if (value === null) return;
    const timer = setTimeout(() => setValue(null), 60_000);
    return () => clearTimeout(timer);
  }, [value]);

  async function reveal(reason: string) {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/admin/shops/${profileId}/reveal`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ field, reason }),
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.status === 429 ? "Too many reveals. Try again in a minute." : "Could not reveal this field.");
      return;
    }
    const body = (await res.json()) as { value: string };
    setValue(body.value);
    setOpen(false);
  }

  return (
    <div className="flex items-center justify-between gap-3 py-1 text-sm">
      <Bi en={labelEn} bn={labelBn} className="text-kf-mute" />
      <span className="flex items-center gap-2">
        <span className="tabular-nums" data-testid={`masked-${field}`}>{value ?? masked}</span>
        {canReveal ? (
          value ? (
            <button type="button" onClick={() => setValue(null)} className="text-xs text-kf-accent underline">
              <Bi en="Hide" bn="লুকান" />
            </button>
          ) : (
            <button type="button" onClick={() => setOpen(true)} className="text-xs text-kf-accent underline">
              <Bi en="Reveal" bn="দেখান" />
            </button>
          )
        ) : null}
      </span>
      <ConfirmActionDialog
        open={open}
        titleEn="Reveal personal data"
        titleBn="ব্যক্তিগত তথ্য দেখান"
        bodyEn="This is recorded in the audit log with your reason. The value is not stored in the log."
        bodyBn="এটি আপনার কারণসহ অডিট লগে নথিভুক্ত হবে। মানটি লগে সংরক্ষিত হয় না।"
        confirmEn="Reveal"
        confirmBn="দেখান"
        requireReason
        busy={busy}
        error={error}
        onConfirm={reveal}
        onCancel={() => { setOpen(false); setError(null); }}
      />
    </div>
  );
}
