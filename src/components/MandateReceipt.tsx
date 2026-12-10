"use client";

import type { MandateViewModel } from "../lib/mandate-view";
import type { UiLang } from "../data/kendraData";

/**
 * Plain-language consent explanation: a human owner pre-authorized this
 * facility inside a bounded mandate; each agent's signature is independent
 * consent within that mandate. Bilingual EN/BN.
 */
export function MandateReceipt({
  model,
  lang = "en",
}: {
  model: MandateViewModel;
  lang?: UiLang;
}) {
  const isBn = lang === "bn";

  return (
    <div className="kf-mandate-receipt" data-testid="mandate-receipt">
      <div className="kf-cnp-toolbar">
        <span className="kf-meta-label">
          {isBn ? "কে কী অনুমোদন করেছে" : "Who consented to what"}
        </span>
        <span className="kf-badge kf-badge--info">
          {isBn ? "ওনার ম্যান্ডেট + এজেন্ট সম্মতি" : "Owner mandate + agent consent"}
        </span>
      </div>
      <ol className="kf-mandate-steps">
        <li>
          <strong>{isBn ? "১ · মানুষ-ওনার" : "1 · Human owner"}</strong>{" "}
          {isBn
            ? "দোকানের মালিক আগে থেকেই সীমিত নিয়মে (সর্বোচ্চ ৪০% ঝুঁকি, নির্দিষ্ট সরবরাহকারী) এই ধরনের ঋণের অনুমতি দিয়েছেন।"
            : "The shop owner pre-authorized facilities like this one under bounded rules (≤40% exposure, approved suppliers only)."}
        </li>
        <li>
          <strong>{isBn ? "২ · এজেন্ট" : "2 · Agent"}</strong>{" "}
          {isBn
            ? "প্রতিটি এজেন্ট সেই নিয়মের ভেতরে নিজের হিসাব দেখে স্বাক্ষর করে — ওনারের ম্যান্ডেট ছাড়া কোনো এজেন্ট টাকা ছাড়াতে পারে না।"
            : "Each agent signs independently after checking its own books — no agent can release money outside the owner's mandate."}
        </li>
        {model.ownerSubsidyVisible && (
          <li>
            <strong>{isBn ? "৩ · ভর্তুকি" : "3 · Subsidy"}</strong>{" "}
            {isBn
              ? "গ্যারান্টরদের প্রত্যাশিত ক্ষতি ওনার-অনুমোদিত ভর্তুকি দিয়ে পূরণ করা হয়; এটি কোনো নগদ মুনাফা নয়।"
              : "Guarantors' expected losses are covered by an owner-authorized subsidy; this is not cash profit."}
          </li>
        )}
      </ol>
    </div>
  );
}
