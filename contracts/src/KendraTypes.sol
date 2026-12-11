// SPDX-License-Identifier: MIT
pragma solidity 0.8.20;

/// @notice Complete facility terms every party signs (contract pack v1.1, interface-v1.json#FacilityTerms).
/// Amounts are 18-decimal test BDTc minor units; invoiceId/modelVersion are keccak256(utf8(...)).
struct FacilityTerms {
    bytes32 invoiceId;
    address borrower;
    address supplier;
    address funder;
    uint256 principal;
    uint256 grossRepayment;
    uint256 tenorDays;
    uint256 graceDays;
    uint256 peerYieldAprBps;
    uint256 deadline;
    address[3] guarantors;
    uint256[3] guarantorStakes;
    bytes32 riskReportHash;
    bytes32 zkProofHash;
    bytes32 modelVersion;
}

/// @notice Escrow entry points a session key may reach through AgentSessionAccount.execute.
interface IKendraEscrow {
    function executeSyndicateEscrow(FacilityTerms calldata terms, bytes[4] calldata quorumSignatures)
        external
        returns (uint256);

    function repayFacility(bytes32 invoiceId, uint256 amount) external;
}

/// @notice Session policy the escrow queries on every registered smart account, even for direct EIP-712 consent.
interface IAgentSessionPolicy {
    function isSessionActive(address sessionKey) external view returns (bool);

    function isStakeWithinSessionPolicy(address sessionKey, uint256 stakeAmount, uint256 grossRepayment)
        external
        view
        returns (bool);
}
