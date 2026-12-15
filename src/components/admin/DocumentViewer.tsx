"use client";

import { useEffect, useState } from "react";
import { Bi } from "@/components/admin/Bi";

/**
 * Loads the exact current bytes through the audited stream route. The SHA-256 the server sent with the bytes is
 * reported upward, so a review is bound to what was displayed, not to a value the browser computed or remembered.
 */
export function DocumentViewer(props: {
  profileId: string;
  kind: string;
  mimeType: string;
  fileName: string | null;
  onDisplayed: (sha256: string | null) => void;
}) {
  const { profileId, kind, mimeType, onDisplayed } = props;
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [turn, setTurn] = useState(0);

  useEffect(() => {
    let revoked = false;
    let objectUrl: string | null = null;
    setUrl(null);
    setError(null);
    onDisplayed(null);
    fetch(`/api/admin/shops/${profileId}/documents/${kind}`, { credentials: "same-origin", cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status));
        const sha = res.headers.get("x-document-sha256");
        const blob = await res.blob();
        if (revoked) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
        onDisplayed(sha);
      })
      .catch((e: unknown) => {
        if (!revoked) setError(e instanceof Error ? e.message : "error");
      });
    return () => {
      revoked = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
    // onDisplayed is a stable setter from the parent; re-running on identity change would refetch needlessly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profileId, kind]);

  if (error) {
    return (
      <p role="alert" className="text-sm text-kf-act">
        <Bi en={`Could not load this document (${error}).`} bn={`এই নথিটি লোড করা যায়নি (${error})।`} />
      </p>
    );
  }
  if (!url) {
    return <p role="status" className="text-sm text-kf-mute"><Bi en="Loading the document…" bn="নথি লোড হচ্ছে…" /></p>;
  }
  const title = `${kind} · ${props.fileName ?? kind}`;
  return (
    <div className="flex flex-col gap-3">
      {mimeType.startsWith("image/") ? (
        <>
          <div className="flex flex-wrap gap-2 text-sm">
            <button type="button" onClick={() => setZoom((z) => Math.min(3, +(z + 0.25).toFixed(2)))} className="rounded-kf-stamp border border-kf-line px-2 py-1">
              <Bi en="Zoom in" bn="জুম বাড়ান" />
            </button>
            <button type="button" onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)))} className="rounded-kf-stamp border border-kf-line px-2 py-1">
              <Bi en="Zoom out" bn="জুম কমান" />
            </button>
            <button type="button" onClick={() => setTurn((t) => (t + 90) % 360)} className="rounded-kf-stamp border border-kf-line px-2 py-1">
              <Bi en="Rotate" bn="ঘোরান" />
            </button>
          </div>
          <div className="max-h-[70vh] overflow-auto rounded-kf-card border border-kf-line bg-kf-input p-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={url} alt={title} style={{ transform: `scale(${zoom}) rotate(${turn}deg)`, transformOrigin: "top left" }} className="max-w-none" />
          </div>
        </>
      ) : (
        <iframe src={url} title={title} className="h-[70vh] w-full rounded-kf-card border border-kf-line" />
      )}
      <a href={url} download={props.fileName ?? `${kind.toLowerCase()}`} className="text-sm text-kf-accent underline">
        <Bi en="Download this copy" bn="এই কপি ডাউনলোড করুন" />
      </a>
    </div>
  );
}
