import type { DocumentKind } from "@/lib/shop-onboarding";

// Shop-facing bilingual notices for admin decisions (design §5/§10). Plain text
// only: React renders them as text, so no template ever contains markup. The
// English reason is shop-facing; optional reviewer Bangla text is appended
// after the generic Bangla sentence.
// Bangla copy must be reviewed by a native speaker before launch (design §4).

export type AdminNotice = { kind: string; titleEn: string; titleBn: string; bodyEn: string; bodyBn: string };

const KIND_LABEL: Record<DocumentKind, { en: string; bn: string }> = {
  TRADE_LICENCE: { en: "trade licence", bn: "ট্রেড লাইসেন্স" },
  NID_FRONT: { en: "NID front", bn: "এনআইডির সামনের দিক" },
  NID_BACK: { en: "NID back", bn: "এনআইডির পেছনের দিক" },
};

// Reasons are free text; end the sentence so following copy never runs on.
const sentence = (s: string) => (/[.!?।]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);
const bn = (reasonBn: string | null | undefined, fallback: string) => (reasonBn ? `${fallback} ${reasonBn}` : fallback);

export const NOTICES = {
  SHOP_APPROVED: (reasonEn: string, reasonBn?: string | null): AdminNotice => ({
    kind: "SHOP_APPROVED",
    titleEn: "Your shop is verified",
    titleBn: "আপনার দোকান যাচাই করা হয়েছে",
    bodyEn: `We checked your documents and approved your shop. You can now request loans and back neighbours. Note: ${sentence(reasonEn)}`,
    bodyBn: bn(reasonBn, "আমরা আপনার কাগজপত্র যাচাই করে দোকানটি অনুমোদন করেছি। এখন আপনি ঋণের আবেদন করতে ও প্রতিবেশীদের পাশে দাঁড়াতে পারবেন।"),
  }),
  SHOP_REJECTED: (reasonEn: string, reasonBn?: string | null): AdminNotice => ({
    kind: "SHOP_REJECTED",
    titleEn: "Your shop was not approved",
    titleBn: "আপনার দোকান অনুমোদিত হয়নি",
    bodyEn: `We could not approve your shop. Reason: ${sentence(reasonEn)} Upload corrected documents from your profile to ask for another review.`,
    bodyBn: bn(reasonBn, "আমরা আপনার দোকানটি অনুমোদন করতে পারিনি। আবার যাচাইয়ের জন্য প্রোফাইল থেকে সঠিক কাগজ আপলোড করুন।"),
  }),
  KYB_CHANGES_REQUESTED: (reasonEn: string, reasonBn: string | null, kinds: readonly DocumentKind[]): AdminNotice => {
    if (kinds.length === 0) throw new Error("KYB_CHANGES_REQUESTED needs at least one document kind");
    return {
    kind: "KYB_CHANGES_REQUESTED",
    titleEn: "Please upload new documents",
    titleBn: "অনুগ্রহ করে নতুন কাগজ আপলোড করুন",
    bodyEn: `Please upload a new ${kinds.map((k) => KIND_LABEL[k].en).join(", ")}. Reason: ${sentence(reasonEn)}`,
    bodyBn: bn(reasonBn, `অনুগ্রহ করে নতুন ${kinds.map((k) => KIND_LABEL[k].bn).join(", ")} আপলোড করুন।`),
    };
  },
  SHOP_SUSPENDED: (reasonEn: string, reasonBn?: string | null): AdminNotice => ({
    kind: "SHOP_SUSPENDED",
    titleEn: "Your shop is suspended",
    titleBn: "আপনার দোকান স্থগিত করা হয়েছে",
    bodyEn: `Your shop cannot make new loan requests, bids or signatures for now. Keep repaying your existing loans as usual. Reason: ${sentence(reasonEn)}`,
    bodyBn: bn(reasonBn, "আপাতত আপনার দোকান নতুন ঋণের আবেদন, বিড বা স্বাক্ষর করতে পারবে না। চলমান ঋণের কিস্তি আগের মতোই পরিশোধ করুন।"),
  }),
  SHOP_REINSTATED: (reasonEn: string, reasonBn?: string | null): AdminNotice => ({
    kind: "SHOP_REINSTATED",
    titleEn: "Your shop is active again",
    titleBn: "আপনার দোকান আবার সক্রিয়",
    bodyEn: `Your suspension has been lifted. You can request loans and back neighbours again. Note: ${sentence(reasonEn)}`,
    bodyBn: bn(reasonBn, "আপনার দোকানের স্থগিতাদেশ তুলে নেওয়া হয়েছে। আপনি আবার ঋণের আবেদন করতে ও প্রতিবেশীদের পাশে দাঁড়াতে পারবেন।"),
  }),
} as const;
