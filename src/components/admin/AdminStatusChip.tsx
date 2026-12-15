import { Bi } from "@/components/admin/Bi";

const STATES: Record<string, { en: string; bn: string; tone: string }> = {
  APPROVED: { en: "Approved", bn: "অনুমোদিত", tone: "border-kf-good text-kf-good" },
  PENDING_REVIEW: { en: "Pending review", bn: "পর্যালোচনা বাকি", tone: "border-kf-peer text-kf-peer" },
  REJECTED: { en: "Rejected", bn: "প্রত্যাখ্যাত", tone: "border-kf-act text-kf-act" },
  SUSPENDED: { en: "Suspended", bn: "স্থগিত", tone: "border-kf-warn text-kf-warn" },
  VERIFIED: { en: "Verified", bn: "যাচাইকৃত", tone: "border-kf-good text-kf-good" },
  PENDING: { en: "Pending", bn: "অপেক্ষমাণ", tone: "border-kf-line text-kf-mute" },
};

/** Status chip: colour plus text, never colour alone. Unknown statuses show the raw code. */
export function AdminStatusChip({ status }: { status: string }) {
  const s = STATES[status];
  return (
    <span className={`inline-flex items-center rounded-kf-chip border px-2 py-0.5 text-xs font-medium ${s?.tone ?? "border-kf-line text-kf-mute"}`}>
      {s ? <Bi en={s.en} bn={s.bn} /> : status}
    </span>
  );
}
