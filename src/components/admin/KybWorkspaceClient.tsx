"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Bi } from "@/components/admin/Bi";
import { AdminStatusChip } from "@/components/admin/AdminStatusChip";
import { ConfirmActionDialog } from "@/components/admin/ConfirmActionDialog";
import { DocumentViewer } from "@/components/admin/DocumentViewer";
import type { KybWorkspace } from "@/lib/admin/queries/shops";

type Kind = KybWorkspace["documents"][number]["kind"];
type Pending =
  | { type: "review"; kind: string; decision: "VERIFIED" | "REJECTED" }
  | { type: "approve" }
  | { type: "confirm-review" }
  | { type: "reject" }
  | { type: "request-changes" };

const LABEL: Record<Kind, { en: string; bn: string }> = {
  TRADE_LICENCE: { en: "Trade licence", bn: "ট্রেড লাইসেন্স" },
  NID_FRONT: { en: "NID (front)", bn: "NID (সামনে)" },
  NID_BACK: { en: "NID (back)", bn: "NID (পিছনে)" },
};

// Server codes → bilingual copy. Unknown codes fall back to the raw code so nothing is silently hidden.
const ERROR: Record<string, { en: string; bn: string }> = {
  document_changed: { en: "The document changed since you opened it. Reload and review the new copy.", bn: "খোলার পর নথিটি বদলেছে। নতুন কপি দেখে আবার পর্যালোচনা করুন।" },
  documents_not_verified: { en: "All three documents must be verified before approval.", bn: "অনুমোদনের আগে তিনটি নথিই যাচাইকৃত হতে হবে।" },
  documents_not_viewed: { en: "Open each current document before approving.", bn: "অনুমোদনের আগে প্রতিটি বর্তমান নথি খুলুন।" },
  already_decided: { en: "This decision was already recorded. Reload to see the current status.", bn: "এই সিদ্ধান্ত আগেই নথিভুক্ত হয়েছে। বর্তমান অবস্থা দেখতে রিলোড করুন।" },
  shop_suspended: { en: "This shop is suspended. Reinstatement is a separate action.", bn: "এই দোকান স্থগিত। পুনর্বহাল আলাদা একটি কাজ।" },
  shop_changed: { en: "The shop changed since you opened it. Reload and try again.", bn: "খোলার পর দোকানটি বদলেছে। রিলোড করে আবার চেষ্টা করুন।" },
  no_rejected_documents: { en: "Reject at least one document before requesting changes.", bn: "পরিবর্তনের অনুরোধের আগে অন্তত একটি নথি প্রত্যাখ্যান করুন।" },
  forbidden: { en: "Your role cannot make this decision.", bn: "আপনার ভূমিকায় এই সিদ্ধান্ত নেওয়া যায় না।" },
  rate_limited: { en: "Too many requests. Wait a minute and try again.", bn: "অনেক অনুরোধ। এক মিনিট পরে আবার চেষ্টা করুন।" },
};

function errorCopy(code: string | undefined) {
  return (code && ERROR[code]) || { en: `Request failed (${code ?? "unknown"}).`, bn: `অনুরোধ ব্যর্থ (${code ?? "অজানা"})।` };
}

export function KybWorkspaceClient({ data }: { data: KybWorkspace }) {
  const router = useRouter();
  const docs = data.documents;
  const [active, setActive] = useState(0);
  const [displayed, setDisplayed] = useState<Record<string, string | null>>({});
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ en: string; bn: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const current = docs[active];
  const currentSha = current ? displayed[current.kind] ?? null : null;
  const verifiedAll = docs.length === 3 && docs.every((d) => d.status === "VERIFIED");
  const anyRejected = docs.some((d) => d.status === "REJECTED");
  const shopPending = data.profile.status === "PENDING_REVIEW";
  const suspended = data.profile.status === "SUSPENDED";

  // Why an action is unavailable, shown next to it (never a silent disabled button).
  const why = {
    review: !data.can.review
      ? { en: "Your role can view documents but not decide them.", bn: "আপনার ভূমিকায় নথি দেখা যায়, সিদ্ধান্ত নেওয়া যায় না।" }
      : !currentSha
        ? { en: "Open this document first; review binds to the copy you saw.", bn: "আগে এই নথিটি খুলুন; পর্যালোচনা আপনার দেখা কপির সাথে যুক্ত থাকে।" }
        : null,
    approve: !data.can.decide
      ? { en: "Your role cannot approve shops.", bn: "আপনার ভূমিকায় দোকান অনুমোদন করা যায় না।" }
      : suspended
        ? { en: "Suspended shops are reinstated, not approved.", bn: "স্থগিত দোকান পুনর্বহাল হয়, অনুমোদন নয়।" }
        : !verifiedAll
          ? { en: "Approval needs all three documents verified.", bn: "অনুমোদনের জন্য তিনটি নথিই যাচাইকৃত হতে হবে।" }
          : null,
    reject: !data.can.decide ? { en: "Your role cannot reject shops.", bn: "আপনার ভূমিকায় দোকান প্রত্যাখ্যান করা যায় না।" } : null,
    requestChanges: !data.can.decide
      ? { en: "Your role cannot request changes.", bn: "আপনার ভূমিকায় পরিবর্তনের অনুরোধ করা যায় না।" }
      : !anyRejected
        ? { en: "Reject at least one document first.", bn: "আগে অন্তত একটি নথি প্রত্যাখ্যান করুন।" }
        : null,
  };

  async function call(path: string, body: unknown) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/shops/${data.profile.id}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(res.status === 429 ? ERROR.rate_limited : errorCopy(json.error));
        return false;
      }
      setPending(null);
      setNotice("Saved. The page has been refreshed.");
      router.refresh();
      return true;
    } finally {
      setBusy(false);
    }
  }

  async function onConfirm(reason: string) {
    if (!pending) return;
    if (pending.type === "review") {
      await call(`/documents/${pending.kind}/review`, {
        decision: pending.decision,
        note: reason,
        expectedSha256: displayed[pending.kind],
      });
    } else if (pending.type === "approve") {
      await call("/approve", { reason });
    } else if (pending.type === "confirm-review") {
      await call("/approve", { reason, confirmReview: true });
    } else if (pending.type === "reject") {
      await call("/reject", { reason });
    } else {
      await call("/request-changes", { reason });
    }
  }

  // Keyboard: 1/2/3 choose a document; V verify, R reject the chosen document; A approve the shop. Ignored while
  // typing in a field or while a dialog is open, so shortcuts never fire inside a form.
  function onKey(e: React.KeyboardEvent<HTMLDivElement>) {
    const t = e.target as HTMLElement;
    if (t.closest("input, textarea, select, dialog") || document.querySelector("dialog[open]")) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "1" || e.key === "2" || e.key === "3") {
      const idx = Number(e.key) - 1;
      if (docs[idx]) setActive(idx);
    } else if (e.key === "v" || e.key === "V") {
      if (!why.review && current) setPending({ type: "review", kind: current.kind, decision: "VERIFIED" });
    } else if (e.key === "r" || e.key === "R") {
      if (!why.review && current) setPending({ type: "review", kind: current.kind, decision: "REJECTED" });
    } else if (e.key === "a" || e.key === "A") {
      if (!why.approve && shopPending) setPending({ type: "approve" });
    }
  }

  const dialogCopy = (() => {
    if (!pending) return null;
    switch (pending.type) {
      case "review":
        return pending.decision === "VERIFIED"
          ? { t: ["Mark this document verified", "এই নথি যাচাইকৃত চিহ্নিত করুন"], b: ["Confirm that this copy is valid. The note is kept in the audit log.", "এই কপিটি বৈধ নিশ্চিত করুন। নোটটি অডিট লগে থাকবে।"], c: ["Verify", "যাচাই করুন"] }
          : { t: ["Reject this document", "এই নথি প্রত্যাখ্যান করুন"], b: ["Explain what is wrong. The shop sees this reason.", "কী সমস্যা তা লিখুন। দোকান এই কারণ দেখবে।"], c: ["Reject", "প্রত্যাখ্যান"] };
      case "approve":
        return { t: ["Approve this shop", "এই দোকান অনুমোদন করুন"], b: ["All three documents are verified. The shop is told it is approved.", "তিনটি নথিই যাচাইকৃত। দোকানকে অনুমোদনের কথা জানানো হবে।"], c: ["Approve", "অনুমোদন"] };
      case "confirm-review":
        return { t: ["Confirm this legacy approval", "এই পুরোনো অনুমোদন নিশ্চিত করুন"], b: ["Records that the review is complete. The status does not change.", "পর্যালোচনা সম্পূর্ণ বলে নথিভুক্ত হবে। অবস্থা বদলাবে না।"], c: ["Confirm", "নিশ্চিত"] };
      case "reject":
        return { t: ["Reject this shop", "এই দোকান প্রত্যাখ্যান করুন"], b: ["The shop is told it was rejected, with your reason.", "আপনার কারণসহ দোকানকে প্রত্যাখ্যানের কথা জানানো হবে।"], c: ["Reject shop", "দোকান প্রত্যাখ্যান"] };
      case "request-changes":
        return { t: ["Ask the shop to re-upload", "দোকানকে আবার নথি দিতে বলুন"], b: ["Only rejected documents are named to the shop.", "শুধু প্রত্যাখ্যাত নথিগুলো দোকানকে জানানো হবে।"], c: ["Send request", "অনুরোধ পাঠান"] };
    }
  })();

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]" onKeyDown={onKey}>
      <section aria-labelledby="doc-heading" className="flex flex-col gap-4">
        <h2 id="doc-heading" className="text-lg font-medium">
          <Bi en="Documents" bn="নথিসমূহ" />
        </h2>
        <div role="tablist" aria-label="Documents" className="flex flex-wrap gap-2">
          {docs.map((d, i) => (
            <button
              key={d.kind}
              role="tab"
              id={`tab-${d.kind}`}
              aria-selected={i === active}
              aria-controls="doc-panel"
              onClick={() => setActive(i)}
              className={`rounded-kf-chip border px-3 py-1 text-sm ${i === active ? "border-kf-accent bg-kf-surface2" : "border-kf-line"}`}
            >
              <span className="mr-1 text-kf-mute">{i + 1}</span>
              <Bi en={LABEL[d.kind].en} bn={LABEL[d.kind].bn} />
              <span className="ml-2"><AdminStatusChip status={d.status} /></span>
            </button>
          ))}
        </div>
        {current ? (
          <div id="doc-panel" role="tabpanel" aria-labelledby={`tab-${current.kind}`} className="flex flex-col gap-3">
            <p className="text-xs text-kf-mute tabular-nums">
              SHA-256 {displayed[current.kind] ?? "— (open to see)"} · {current.mimeType} · {current.sizeBytes} B
              {current.reuploadedAt ? " · re-uploaded" : ""}
            </p>
            <DocumentViewer
              key={current.kind}
              profileId={data.profile.id}
              kind={current.kind}
              mimeType={current.mimeType}
              fileName={current.fileName}
              onDisplayed={(sha) => setDisplayed((m) => ({ ...m, [current.kind]: sha }))}
            />
          </div>
        ) : (
          <p className="text-sm text-kf-mute"><Bi en="No documents uploaded yet." bn="এখনো কোনো নথি আপলোড হয়নি।" /></p>
        )}
        {data.missingKinds.length ? (
          <p className="text-sm text-kf-warn"><Bi en={`Missing: ${data.missingKinds.join(", ")}`} bn={`অনুপস্থিত: ${data.missingKinds.join(", ")}`} /></p>
        ) : null}
        {current && data.can.review ? (
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={!!why.review || busy} onClick={() => setPending({ type: "review", kind: current.kind, decision: "VERIFIED" })} className="rounded-kf-stamp bg-kf-good px-3 py-1.5 text-sm font-medium text-kf-on-accent disabled:opacity-50">
              <Bi en="Verify (V)" bn="যাচাই (V)" />
            </button>
            <button type="button" disabled={!!why.review || busy} onClick={() => setPending({ type: "review", kind: current.kind, decision: "REJECTED" })} className="rounded-kf-stamp border border-kf-act px-3 py-1.5 text-sm text-kf-act disabled:opacity-50">
              <Bi en="Reject document (R)" bn="নথি প্রত্যাখ্যান (R)" />
            </button>
            {why.review ? <p className="basis-full text-xs text-kf-mute"><Bi en={why.review.en} bn={why.review.bn} /></p> : null}
          </div>
        ) : null}
      </section>

      <aside aria-labelledby="decide-heading" className="flex flex-col gap-4 rounded-kf-card border border-kf-line bg-kf-surface p-4">
        <h2 id="decide-heading" className="text-lg font-medium">
          <Bi en="Decision" bn="সিদ্ধান্ত" />
        </h2>
        <p className="flex items-center gap-2 text-sm">
          <AdminStatusChip status={data.profile.status} />
          {data.legacyBacklog ? <span className="text-xs text-kf-warn"><Bi en="Legacy backlog" bn="পুরোনো বকেয়া" /></span> : null}
        </p>
        {data.legacyBacklog ? (
          <p className="text-xs text-kf-mute"><Bi en="This shop was approved before the review trail existed. Confirm the review or reject." bn="পর্যালোচনার নথি তৈরির আগে এই দোকান অনুমোদিত। পর্যালোচনা নিশ্চিত করুন বা প্রত্যাখ্যান করুন।" /></p>
        ) : null}
        <div className="flex flex-col gap-2">
          {data.legacyBacklog ? (
            <button type="button" disabled={!data.can.decide || !verifiedAll || busy} onClick={() => setPending({ type: "confirm-review" })} className="rounded-kf-stamp bg-kf-act px-3 py-1.5 text-sm font-medium text-kf-on-accent disabled:opacity-50">
              <Bi en="Confirm review" bn="পর্যালোচনা নিশ্চিত" />
            </button>
          ) : (
            <button type="button" disabled={!!why.approve || busy || !shopPending} onClick={() => setPending({ type: "approve" })} className="rounded-kf-stamp bg-kf-act px-3 py-1.5 text-sm font-medium text-kf-on-accent disabled:opacity-50">
              <Bi en="Approve shop (A)" bn="দোকান অনুমোদন (A)" />
            </button>
          )}
          {why.approve && !data.legacyBacklog ? <p className="text-xs text-kf-mute"><Bi en={why.approve.en} bn={why.approve.bn} /></p> : null}
          <button type="button" disabled={!data.can.decide || busy || suspended || data.profile.status === "REJECTED"} onClick={() => setPending({ type: "reject" })} className="rounded-kf-stamp border border-kf-act px-3 py-1.5 text-sm text-kf-act disabled:opacity-50">
            <Bi en="Reject shop" bn="দোকান প্রত্যাখ্যান" />
          </button>
          <button type="button" disabled={!!why.requestChanges || busy || suspended} onClick={() => setPending({ type: "request-changes" })} className="rounded-kf-stamp border border-kf-line px-3 py-1.5 text-sm disabled:opacity-50">
            <Bi en="Request re-upload" bn="আবার নথি চান" />
          </button>
          {why.requestChanges ? <p className="text-xs text-kf-mute"><Bi en={why.requestChanges.en} bn={why.requestChanges.bn} /></p> : null}
        </div>
        <p className="sr-only" aria-live="polite">{notice}</p>
        {notice ? <p className="text-sm text-kf-good">{notice}</p> : null}
        {error ? <p role="alert" className="text-sm text-kf-act"><Bi en={error.en} bn={error.bn} /></p> : null}
        <p className="text-xs text-kf-mute">
          <Bi en="Keys: 1–3 choose a document · V verify · R reject document · A approve shop" bn="কী: ১–৩ নথি বাছুন · V যাচাই · R নথি প্রত্যাখ্যান · A দোকান অনুমোদন" />
        </p>
      </aside>

      <ConfirmActionDialog
        open={!!pending}
        titleEn={dialogCopy?.t[0] ?? ""}
        titleBn={dialogCopy?.t[1] ?? ""}
        bodyEn={dialogCopy?.b[0] ?? ""}
        bodyBn={dialogCopy?.b[1] ?? ""}
        confirmEn={dialogCopy?.c[0] ?? ""}
        confirmBn={dialogCopy?.c[1] ?? ""}
        requireReason
        busy={busy}
        error={error ? `${error.en} · ${error.bn}` : null}
        onConfirm={onConfirm}
        onCancel={() => { setPending(null); setError(null); }}
      />
    </div>
  );
}
