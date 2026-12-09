"use client";

import type { MandateViewModel } from "../lib/mandate-view";
import type { UiLang } from "../data/kendraData";

const bdt = (value: number) =>
  `৳${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Full funding picture: principal, guarantee collateral, total encumbrance,
 * supplier payout, wholesaler MDR and the explicit owner subsidy.
 */
export function CapitalStackCard({
  model,
  lang = "en",
}: {
  model: MandateViewModel;
  lang?: UiLang;
}) {
  const isBn = lang === "bn";

  return (
    <div className="kf-capital-stack" data-testid="capital-stack-card" data-testid-lang={isBn ? "bn" : "en"}>
      <div className="kf-cnp-toolbar">
        <span className="kf-meta-label">
          {isBn ? "পুরো পুঁজির হিসাব" : "Full capital stack"}
        </span>
        <span className="kf-badge kf-badge--neutral">
          {isBn ? "সম্পূর্ণ জামানতভিত্তিক" : "Fully collateralized"}
        </span>
      </div>
      <dl className="kf-kv-list">
        <div>
          <dt>{isBn ? "ঋণের মূলধন" : "Loan principal"}</dt>
          <dd className="kf-tabular">{bdt(model.principalBdt)}</dd>
        </div>
        <div>
          <dt>{isBn ? "গ্যারান্টর জামানত" : "Guarantee collateral"}</dt>
          <dd className="kf-tabular">{bdt(model.guaranteeCollateralBdt)}</dd>
        </div>
        <div>
          <dt>{isBn ? "মোট আটকে থাকা তহবিল" : "Total encumbered"}</dt>
          <dd className="kf-tabular kf-text-valid">{bdt(model.totalEncumberedBdt)}</dd>
        </div>
        <div>
          <dt>{isBn ? "সরাসরি পাইকার পরিশোধ" : "Direct supplier payout"}</dt>
          <dd className="kf-tabular">{bdt(model.supplierPayoutBdt)}</dd>
        </div>
        <div>
          <dt>{isBn ? "পাইকার এমডিআর (১.৫০%)" : "Wholesaler MDR (1.50%)"}</dt>
          <dd className="kf-tabular">{bdt(model.mdrFeeBdt)}</dd>
        </div>
        {model.ownerSubsidyVisible && (
          <div data-testid="owner-subsidy-row">
            <dt>{isBn ? "ওনার অনুমোদিত ভর্তুকি" : "Owner-authorized subsidy"}</dt>
            <dd className="kf-tabular">{bdt(model.ownerSubsidyTotalBdt)}</dd>
          </div>
        )}
      </dl>
      <p className="kf-meta-label">
        {isBn
          ? "এটি একটি সম্পূর্ণ জামানতভিত্তিক প্রোটোকল ডেমো; গ্যারান্টরদের গ্রহণ ওনার-ভর্তুকির অধীনে। এটিকে নগদ-লাভজনক বলা হয় না।"
          : "This is a fully collateralized protocol demonstration under an owner-subsidized mandate; it is not claimed to be cash-profitable."}
      </p>
    </div>
  );
}
