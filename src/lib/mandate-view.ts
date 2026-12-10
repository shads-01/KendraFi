/**
 * Owner-mandate and capital-stack view model (contract pack v1.1).
 *
 * The canonical facility is a FULLY COLLATERALIZED protocol demonstration:
 * total encumbrance = principal + guarantee collateral. Guarantor acceptance
 * is an owner-subsidized mandate, never claimed as cash profit.
 */
import type { EscrowExecutionResult, PeerAgentVote } from "../../types";

export type ConsentActor = "AGENT_WITHIN_OWNER_MANDATE";

/** Only the fields the mandate model needs; derived receipts can map to it. */
export type MandateModelInput = Pick<
  EscrowExecutionResult,
  "principal_bdt" | "gross_repayment_bdt" | "capital_stack_bdt" | "net_supplier_payout_bdt"
> & {
  peer_votes: Array<Pick<PeerAgentVote, "stake_bdt" | "authorized_subsidy_bdt">>;
};

export interface MandateViewModel {
  principalBdt: number;
  grossRepaymentBdt: number;
  guaranteeCollateralBdt: number;
  totalEncumberedBdt: number;
  supplierPayoutBdt: number;
  mdrFeeBdt: number;
  ownerSubsidyTotalBdt: number;
  ownerSubsidyVisible: boolean;
  consentActor: ConsentActor;
}

const round2 = (value: number) => Number(value.toFixed(2));

export function buildMandateViewModel(result: MandateModelInput): MandateViewModel {
  const guaranteeCollateralBdt = round2(
    result.peer_votes.reduce((sum, vote) => sum + vote.stake_bdt, 0),
  );
  const ownerSubsidyTotalBdt = round2(
    result.peer_votes.reduce((sum, vote) => sum + vote.authorized_subsidy_bdt, 0),
  );

  return {
    principalBdt: result.principal_bdt,
    grossRepaymentBdt: result.gross_repayment_bdt,
    guaranteeCollateralBdt,
    // Encumbrance comes from the execution result; for a blocked run it is 0.
    totalEncumberedBdt: round2(result.capital_stack_bdt),
    supplierPayoutBdt: result.net_supplier_payout_bdt,
    mdrFeeBdt: round2(result.principal_bdt - result.net_supplier_payout_bdt),
    ownerSubsidyTotalBdt,
    ownerSubsidyVisible: ownerSubsidyTotalBdt > 0,
    // Agents sign independently, but only inside the pre-authorized owner mandate.
    consentActor: "AGENT_WITHIN_OWNER_MANDATE",
  };
}
