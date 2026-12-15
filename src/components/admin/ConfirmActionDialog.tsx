"use client";

import { useEffect, useRef, useState } from "react";
import { Bi } from "@/components/admin/Bi";

/**
 * Native modal dialog. Focus moves into it, Esc cancels, and the confirm button stays disabled until a reason of
 * the required length is typed. Its open state blocks the page's keyboard shortcuts (see KybWorkspaceClient).
 */
export function ConfirmActionDialog(props: {
  open: boolean;
  titleEn: string;
  titleBn: string;
  bodyEn: string;
  bodyBn: string;
  confirmEn: string;
  confirmBn: string;
  requireReason?: boolean;
  busy?: boolean;
  error?: string | null;
  onConfirm: (reason: string) => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [reason, setReason] = useState("");
  const minLen = props.requireReason ? 5 : 0;
  const ready = !props.requireReason || (reason.trim().length >= minLen && reason.trim().length <= 500);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (props.open && !d.open) {
      setReason("");
      d.showModal();
    }
    if (!props.open && d.open) d.close();
  }, [props.open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby="confirm-title"
      aria-describedby="confirm-body"
      onCancel={(e) => { e.preventDefault(); props.onCancel(); }}
      className="w-[min(92vw,28rem)] rounded-kf-card border border-kf-line bg-kf-surface p-6 text-kf-ink backdrop:bg-black/50"
    >
      <h2 id="confirm-title" className="text-lg font-medium">
        <Bi en={props.titleEn} bn={props.titleBn} />
      </h2>
      <p id="confirm-body" className="mt-2 text-sm text-kf-mute">
        <Bi en={props.bodyEn} bn={props.bodyBn} />
      </p>
      {props.requireReason ? (
        <label className="mt-4 flex flex-col gap-1 text-sm">
          <Bi en="Reason (required)" bn="কারণ (আবশ্যক)" className="text-kf-mute" />
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={500}
            rows={3}
            autoFocus
            className="rounded-kf-stamp border border-kf-line bg-kf-input px-2 py-1 text-kf-ink"
          />
          <span className="text-xs text-kf-mute">{reason.trim().length}/500</span>
        </label>
      ) : null}
      {props.error ? <p role="alert" className="mt-3 text-sm text-kf-act">{props.error}</p> : null}
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" onClick={props.onCancel} className="rounded-kf-stamp border border-kf-line px-3 py-1.5 text-sm">
          <Bi en="Cancel" bn="বাতিল" />
        </button>
        <button
          type="button"
          disabled={!ready || props.busy}
          onClick={() => props.onConfirm(reason.trim())}
          className="rounded-kf-stamp bg-kf-act px-3 py-1.5 text-sm font-medium text-kf-on-accent disabled:opacity-50"
        >
          <Bi en={props.confirmEn} bn={props.confirmBn} />
        </button>
      </div>
    </dialog>
  );
}
