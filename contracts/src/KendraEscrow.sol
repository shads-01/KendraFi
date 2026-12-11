// SPDX-License-Identifier: MIT
pragma solidity 0.8.20;

import "./MockBDTc.sol";
import "./KendraTypes.sol";

/**
 * @dev Cryptographic signature recovery utility strictly conforming to OpenZeppelin ECDSA standard.
 */
library ECDSA {
    function recover(bytes32 hash, bytes memory signature) internal pure returns (address) {
        if (signature.length != 65) {
            revert("ECDSA: invalid signature length");
        }
        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly {
            r := mload(add(signature, 0x20))
            s := mload(add(signature, 0x40))
            v := byte(0, mload(add(signature, 0x60)))
        }
        if (v < 27) {
            v += 27;
        }
        if (v != 27 && v != 28) {
            revert("ECDSA: invalid signature 'v' value");
        }
        // Protect against signature malleability (s in lower half of secp256k1 order)
        if (uint256(s) > 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D57617F1A13DDFF7FF75F57A08BFF86) {
            revert("ECDSA: invalid signature 's' value");
        }
        address signer = ecrecover(hash, v, r, s);
        require(signer != address(0), "ECDSA: invalid signature");
        return signer;
    }

    function toTypedDataHash(bytes32 domainSeparator, bytes32 structHash) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked("\x19\x01", domainSeparator, structHash));
    }
}

/**
 * @dev Reentrancy protection modifier.
 */
abstract contract ReentrancyGuard {
    uint256 private constant _NOT_ENTERED = 1;
    uint256 private constant _ENTERED = 2;
    uint256 private _status;

    constructor() {
        _status = _NOT_ENTERED;
    }

    modifier nonReentrant() {
        require(_status != _ENTERED, "ReentrancyGuard: REENTRANT_CALL");
        _status = _ENTERED;
        _;
        _status = _NOT_ENTERED;
    }
}

/**
 * @title KendraEscrow
 * @notice Layer-5 Programmable B2B Escrow & Autonomous Peer Syndicate Protocol for Bangladesh SME working capital.
 *
 * Core Guarantees:
 * 1. solc 0.8.20 + paris EVM: Bytecode compatibility across FISCO BCOS v3 and Base Sepolia.
 * 2. Full-terms EIP-712 consent: borrower + 3 guarantors sign hashFacilityTerms(terms), so any change to
 *    tenor, grace, yield, funder, deadline, stakes, or risk/proof/model hashes invalidates every signature.
 * 3. Enforces on-chain max 40.0% single-agent staking cap: guarantorStakes[i] <= (grossRepayment * 4000) / 10000.
 * 4. Explicit capital-pool funding: principal is pulled from terms.funder (must be the relayer pool), never
 *    from whoever submits, so a borrower UserOperation cannot make the borrower the lender.
 * 5. Direct 98.5% B2B settlement to whitelisted supplier (isKYBSupplier), deducting 1.50% Wholesale MDR.
 * 6. Borrower-funded repayment with the signed peer-yield APR paid to guarantors on full settlement.
 * 7. Ordinary default after dueAt + signed graceDays: pro-rata liquidation of locked collateral for the
 *    outstanding exposure only, residual collateral released, no peer yield, no second liquidation.
 * 8. Monsoon relief is a relayer-only, attested, one-shot 14-day extension; collateral stays locked.
 *    The legacy uncapped reserve bailout is removed (BAILED_OUT is kept only for ABI/storage compatibility).
 */
contract KendraEscrow is ReentrancyGuard {
    using ECDSA for bytes32;

    enum FacilityStatus {
        NONE,
        ACTIVE,
        REPAID,
        BAILED_OUT, // legacy value, never written (bailout removed in contract pack v1.1)
        INTERCEPTED,
        DEFAULTED
    }

    struct Facility {
        bytes32 invoiceId;
        address borrower;
        address supplier;
        address funder;
        uint256 principal;
        uint256 grossRepayment;
        uint256 amountRepaid;
        // One packed slot: lifecycle fields are bounded by origination checks.
        uint32 tenorDays;
        uint32 graceDays;
        uint32 peerYieldAprBps;
        uint64 startTime;
        uint64 dueAt;
        FacilityStatus status;
        bool graceExtended;
        bytes32 termsHash;
        bytes32 weatherAttestationHash;
        address[3] guarantors;
        uint256[3] guarantorStakes;
    }

    // ==============================================================================
    // STATE VARIABLES & CONSTANTS
    // ==============================================================================

    MockBDTc public immutable bdtcToken;
    address public relayer;
    address public governance;

    bytes32 public DOMAIN_SEPARATOR;

    bytes32 public constant FACILITY_TERMS_TYPEHASH = keccak256(
        "FacilityTerms(bytes32 invoiceId,address borrower,address supplier,address funder,uint256 principal,uint256 grossRepayment,uint256 tenorDays,uint256 graceDays,uint256 peerYieldAprBps,uint256 deadline,address[3] guarantors,uint256[3] guarantorStakes,bytes32 riskReportHash,bytes32 zkProofHash,bytes32 modelVersion)"
    );

    bytes32 public constant BORROWER_INTENT_TYPEHASH = keccak256("BorrowerIntent(bytes32 termsHash,address borrower)");

    bytes32 public constant GUARANTEE_STAKE_TYPEHASH =
        keccak256("GuaranteeStake(bytes32 termsHash,address guarantor,uint256 stakeAmount)");

    uint256 public constant MAX_STAKE_CAP_BPS = 4000; // 40.0% single-agent liability cap
    // Contract pack v1.1 rounds stakes half-up to the paisa (BDTc has 18 decimals): allow that rounding, no more.
    uint256 internal constant STAKE_ROUNDING_TOLERANCE = 0.01 ether;
    uint256 public constant WHOLESALER_MDR_BPS = 150; // 1.50% supplier early-settlement discount
    uint256 public constant MAX_GRACE_DAYS = 14;
    uint256 public constant MONSOON_EXTENSION = 14 days;

    uint256 public bailoutReserveBalance;
    mapping(address => bool) public isKYBSupplier;
    mapping(address => address) public agentSessionSigner;
    mapping(address => bool) public isKendraAgent;
    mapping(bytes32 => Facility) internal facilities; // read via getFacility, dueAt, facilityFunder, ... views
    mapping(address => uint256) public guarantorAvailableCollateral;
    mapping(bytes32 => uint256[3]) public collateralLockedAmounts;
    mapping(address => uint256) public syndicateCreditMultiplierBps;
    mapping(address => uint256) public totalYieldEarned;

    // ==============================================================================
    // EVENTS
    // ==============================================================================

    event SyndicateEscrowExecuted(
        bytes32 indexed invoiceId,
        address indexed borrower,
        address indexed supplier,
        uint256 principal,
        uint256 grossRepayment,
        uint256 netSupplierPayout,
        uint256 mdrFee
    );

    event CollateralDeposited(address indexed guarantor, uint256 amount, uint256 newAvailableBalance);
    event CollateralWithdrawn(address indexed guarantor, uint256 amount, uint256 remainingBalance);
    event CapitalReturnedToFunder(bytes32 indexed invoiceId, address indexed funder, uint256 amount);
    event CollateralLocked(bytes32 indexed invoiceId, address indexed guarantor, uint256 stakeAmount);
    event CollateralUnlocked(bytes32 indexed invoiceId, address indexed guarantor, uint256 stakeAmount, uint256 yieldPaid);
    event RepaymentReceived(bytes32 indexed invoiceId, address indexed payer, uint256 amount, uint256 totalRepaid);
    event FacilitySettled(bytes32 indexed invoiceId, address indexed borrower, uint256 totalAmountRepaid);
    event CollateralLiquidated(bytes32 indexed invoiceId, address indexed guarantor, uint256 liquidated, uint256 residualReleased);
    event FacilityDefaulted(bytes32 indexed invoiceId, uint256 outstanding, uint256 collateralLiquidated, uint256 funderRecovery);
    event MonsoonGraceExtended(bytes32 indexed invoiceId, bytes32 weatherAttestationHash, uint256 newDueAt);
    event AdversarialInterceptRecorded(bytes32 indexed invoiceId, address indexed invalidSupplier, string reason);
    event KYBSupplierUpdated(address indexed supplier, bool whitelisted);
    event AgentSessionSignerRegistered(address indexed agentWallet, address indexed sessionKey);
    event FacilityTermsBound(bytes32 indexed invoiceId, bytes32 termsHash, address indexed funder);

    // ==============================================================================
    // MODIFIERS
    // ==============================================================================

    modifier onlyRelayer() {
        require(msg.sender == relayer, "KendraEscrow: ONLY_RELAYER");
        _;
    }

    modifier onlyGovernance() {
        require(msg.sender == governance, "KendraEscrow: ONLY_GOVERNANCE");
        _;
    }

    // ==============================================================================
    // CONSTRUCTOR
    // ==============================================================================

    constructor(address _bdtcToken, address _relayer) {
        require(_bdtcToken != address(0), "KendraEscrow: ZERO_BDTC_ADDRESS");
        require(_relayer != address(0), "KendraEscrow: ZERO_RELAYER_ADDRESS");

        bdtcToken = MockBDTc(_bdtcToken);
        relayer = _relayer;
        governance = msg.sender;

        DOMAIN_SEPARATOR = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256(bytes("KendraFi")),
                keccak256(bytes("1")),
                block.chainid,
                address(this)
            )
        );

        // Pre-configure canonical Karwan Bazar suppliers
        isKYBSupplier[0x71c0000000000000000000000000000000000a91] = true; // Meghna Group Wholesale
        isKYBSupplier[0x82D0000000000000000000000000000000000B42] = true; // Islampur Fabric Mills
        isKYBSupplier[0x93E0000000000000000000000000000000000c18] = true; // Shyamoli Cold Storage
        isKYBSupplier[0xA4f0000000000000000000000000000000000D77] = true; // Square Pharma Depot
    }

    // ==============================================================================
    // GUARANTOR COLLATERAL VAULT & RESERVE FUNDING (REAL ERC-20 LOCKING)
    // ==============================================================================

    function depositCollateral(address guarantor, uint256 amount) external nonReentrant {
        require(guarantor != address(0), "KendraEscrow: ZERO_GUARANTOR");
        require(amount > 0, "KendraEscrow: ZERO_AMOUNT");
        require(
            bdtcToken.transferFrom(msg.sender, address(this), amount),
            "KendraEscrow: COLLATERAL_DEPOSIT_FAILED"
        );
        guarantorAvailableCollateral[guarantor] += amount;
        emit CollateralDeposited(guarantor, amount, guarantorAvailableCollateral[guarantor]);
    }

    function depositCollateralWithPermit(
        address guarantor,
        uint256 amount,
        uint256 deadline,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external nonReentrant {
        require(guarantor != address(0), "KendraEscrow: ZERO_GUARANTOR");
        require(amount > 0, "KendraEscrow: ZERO_AMOUNT");
        bdtcToken.permit(guarantor, address(this), amount, deadline, v, r, s);
        require(
            bdtcToken.transferFrom(guarantor, address(this), amount),
            "KendraEscrow: COLLATERAL_DEPOSIT_FAILED"
        );
        guarantorAvailableCollateral[guarantor] += amount;
        emit CollateralDeposited(guarantor, amount, guarantorAvailableCollateral[guarantor]);
    }

    function withdrawCollateral(uint256 amount) external nonReentrant {
        require(amount > 0, "KendraEscrow: ZERO_AMOUNT");
        require(
            guarantorAvailableCollateral[msg.sender] >= amount,
            "KendraEscrow: INSUFFICIENT_FREE_COLLATERAL"
        );
        guarantorAvailableCollateral[msg.sender] -= amount;
        require(bdtcToken.transfer(msg.sender, amount), "KendraEscrow: COLLATERAL_WITHDRAW_FAILED");
        emit CollateralWithdrawn(msg.sender, amount, guarantorAvailableCollateral[msg.sender]);
    }

    // ==============================================================================
    // CORE ESCROW SETTLEMENT WITH ON-CHAIN EIP-712 SIGNATURE VERIFICATION
    // ==============================================================================

    /// @notice EIP-712 struct hash of the complete terms; both quorum structs sign this value.
    function hashFacilityTerms(FacilityTerms calldata t) public pure returns (bytes32) {
        // Two static-word halves concatenate to exactly abi.encode(all 16); split only to avoid stack-too-deep.
        return keccak256(
            bytes.concat(
                abi.encode(
                    FACILITY_TERMS_TYPEHASH,
                    t.invoiceId,
                    t.borrower,
                    t.supplier,
                    t.funder,
                    t.principal,
                    t.grossRepayment,
                    t.tenorDays
                ),
                abi.encode(
                    t.graceDays,
                    t.peerYieldAprBps,
                    t.deadline,
                    keccak256(abi.encode(t.guarantors)),
                    keccak256(abi.encode(t.guarantorStakes)),
                    t.riskReportHash,
                    t.zkProofHash,
                    t.modelVersion
                )
            )
        );
    }

    /**
     * @notice Executes a syndicated escrow after verifying full-terms consent from borrower + 3 guarantors.
     * @param t Complete facility terms (see KendraTypes.sol).
     * @param quorumSignatures [0] BorrowerIntent, [1..3] GuaranteeStake in guarantor order.
     */
    function executeSyndicateEscrow(FacilityTerms calldata t, bytes[4] calldata quorumSignatures)
        external
        nonReentrant
        returns (uint256 netSupplierPayout)
    {
        require(msg.sender == t.borrower || msg.sender == relayer, "UNAUTHORIZED_CALLER");
        require(t.funder == relayer, "UNAUTHORIZED_FUNDER");
        require(block.timestamp <= t.deadline, "TERMS_EXPIRED");
        require(facilities[t.invoiceId].status == FacilityStatus.NONE, "KendraEscrow: FACILITY_ALREADY_EXISTS");
        require(t.principal > 0, "KendraEscrow: INVALID_PRINCIPAL");
        require(t.grossRepayment >= t.principal, "KendraEscrow: INVALID_GROSS_REPAYMENT");
        require(t.tenorDays > 0 && t.tenorDays <= 180, "KendraEscrow: INVALID_TENOR");
        require(t.graceDays <= MAX_GRACE_DAYS, "KendraEscrow: INVALID_GRACE");
        // Peer yield is paid out of repayment; it may never exceed the facility's own interest.
        require(
            (t.grossRepayment * t.peerYieldAprBps * t.tenorDays) / (10000 * 365) <= t.grossRepayment - t.principal,
            "YIELD_EXCEEDS_INTEREST"
        );
        require(isKYBSupplier[t.supplier], "X402_UNVERIFIED_SUPPLIER_ADDRESS");

        bytes32 termsHash = hashFacilityTerms(t);
        _verifyBorrowerSignature(termsHash, t.borrower, quorumSignatures[0]);
        _verifyGuarantorsQuorum(t, termsHash, quorumSignatures);

        uint256 mdrFee = (t.principal * WHOLESALER_MDR_BPS) / 10000;
        netSupplierPayout = t.principal - mdrFee; // 98.5%

        // Principal always comes from the named capital pool, never from msg.sender.
        require(bdtcToken.transferFrom(t.funder, address(this), t.principal), "KendraEscrow: PRINCIPAL_FUNDING_FAILED");
        bailoutReserveBalance += mdrFee;
        require(bdtcToken.transfer(t.supplier, netSupplierPayout), "KendraEscrow: SUPPLIER_PAYOUT_FAILED");

        Facility storage fac = facilities[t.invoiceId];
        fac.invoiceId = t.invoiceId;
        fac.borrower = t.borrower;
        fac.supplier = t.supplier;
        fac.funder = t.funder;
        fac.principal = t.principal;
        fac.grossRepayment = t.grossRepayment;
        fac.tenorDays = uint32(t.tenorDays); // <= 180
        fac.graceDays = uint32(t.graceDays); // <= MAX_GRACE_DAYS
        fac.peerYieldAprBps = uint32(t.peerYieldAprBps); // YIELD_EXCEEDS_INTEREST bounds it below 10000 * 365
        fac.startTime = uint64(block.timestamp);
        fac.dueAt = uint64(block.timestamp + t.tenorDays * 1 days);
        fac.status = FacilityStatus.ACTIVE;
        fac.termsHash = termsHash;
        fac.guarantors = t.guarantors;
        fac.guarantorStakes = t.guarantorStakes;

        emit SyndicateEscrowExecuted(
            t.invoiceId, t.borrower, t.supplier, t.principal, t.grossRepayment, netSupplierPayout, mdrFee
        );
        emit FacilityTermsBound(t.invoiceId, termsHash, t.funder);
        return netSupplierPayout;
    }

    /// @dev Membership + live account policy for one party; returns the session key that must have signed.
    /// Smart accounts are queried for an active session (and the guarantor's stake cap); an EOA agent has no
    /// on-chain policy, so it may only sign for itself.
    function _authorizedSigner(address party, bool isGuarantor, uint256 stake, uint256 gross)
        internal
        view
        returns (address session)
    {
        require(isKendraAgent[party], "UNREGISTERED_KENDRA_AGENT");
        session = agentSessionSigner[party];
        if (party.code.length == 0) {
            require(session == party, "EOA_AGENT_MUST_SIGN_ITSELF");
            return session;
        }
        IAgentSessionPolicy account = IAgentSessionPolicy(party);
        require(account.isSessionActive(session), "AGENT_SESSION_INACTIVE");
        if (isGuarantor) {
            require(account.isStakeWithinSessionPolicy(session, stake, gross), "STAKE_EXCEEDS_SESSION_POLICY");
        }
    }

    function _verifyBorrowerSignature(bytes32 termsHash, address borrower, bytes calldata signature) internal view {
        address expected = _authorizedSigner(borrower, false, 0, 0);
        bytes32 structHash = keccak256(abi.encode(BORROWER_INTENT_TYPEHASH, termsHash, borrower));
        address recovered = ECDSA.toTypedDataHash(DOMAIN_SEPARATOR, structHash).recover(signature);
        require(recovered == expected, "INVALID_BORROWER_EIP712_SIGNATURE");
    }

    function _verifyGuarantorsQuorum(FacilityTerms calldata t, bytes32 termsHash, bytes[4] calldata quorumSignatures)
        internal
    {
        // Reject duplicate guarantors so a single wallet cannot split stakes across 3 slots to bypass 40% cap
        require(
            t.guarantors[0] != t.guarantors[1] && t.guarantors[1] != t.guarantors[2]
                && t.guarantors[0] != t.guarantors[2],
            "KendraEscrow: DUPLICATE_GUARANTOR"
        );

        uint256 totalStaked = 0;
        for (uint256 i = 0; i < 3; i++) {
            totalStaked += _verifyAndLockGuarantor(t, termsHash, i, quorumSignatures[i + 1]);
        }

        require(totalStaked == t.grossRepayment, "KendraEscrow: TOTAL_STAKE_MUST_EQUAL_GROSS_REPAYMENT");
    }

    function _verifyAndLockGuarantor(FacilityTerms calldata t, bytes32 termsHash, uint256 i, bytes calldata signature)
        internal
        returns (uint256 stake)
    {
        address guarantor = t.guarantors[i];
        stake = t.guarantorStakes[i];

        require(guarantor != address(0), "KendraEscrow: ZERO_GUARANTOR");
        require(guarantor != t.borrower, "KendraEscrow: BORROWER_CANNOT_GUARANTEE_OWN_LOAN");
        require(stake > 0, "KendraEscrow: ZERO_STAKE");
        require(
            stake <= (t.grossRepayment * MAX_STAKE_CAP_BPS) / 10000 + STAKE_ROUNDING_TOLERANCE,
            "STAKE_EXCEEDS_40_PERCENT_CAP"
        );
        address expected = _authorizedSigner(guarantor, true, stake, t.grossRepayment);

        bytes32 structHash = keccak256(abi.encode(GUARANTEE_STAKE_TYPEHASH, termsHash, guarantor, stake));
        address recovered = ECDSA.toTypedDataHash(DOMAIN_SEPARATOR, structHash).recover(signature);
        require(recovered == expected, "INVALID_GUARANTOR_EIP712_SIGNATURE");

        // Lock real BDTc collateral from pre-deposited vault or direct guarantor transferFrom
        uint256 available = guarantorAvailableCollateral[guarantor];
        if (available >= stake) {
            guarantorAvailableCollateral[guarantor] = available - stake;
        } else {
            guarantorAvailableCollateral[guarantor] = 0;
            require(
                bdtcToken.transferFrom(guarantor, address(this), stake - available),
                "KendraEscrow: INSUFFICIENT_GUARANTOR_COLLATERAL"
            );
        }
        collateralLockedAmounts[t.invoiceId][i] = stake;
        emit CollateralLocked(t.invoiceId, guarantor, stake);
    }

    // ==============================================================================
    // REPAYMENT SWEEPS & MICRO-GUARANTEE YIELD (ySCT) PAYOUT
    // ==============================================================================

    /**
     * @notice Sweeps daily MFS repayments into escrow, unlocks real peer collateral,
     * pays the signed peer-yield APR, and returns principal + net interest to the capital funder.
     */
    function repayFacility(bytes32 invoiceId, uint256 amount) external nonReentrant {
        Facility storage fac = facilities[invoiceId];
        require(fac.status == FacilityStatus.ACTIVE, "KendraEscrow: FACILITY_NOT_ACTIVE");
        require(amount > 0, "KendraEscrow: ZERO_REPAYMENT");

        uint256 remaining = fac.grossRepayment - fac.amountRepaid;
        uint256 acceptedAmount = amount > remaining ? remaining : amount;
        require(acceptedAmount > 0, "KendraEscrow: ALREADY_SETTLED");

        fac.amountRepaid += acceptedAmount;
        require(
            bdtcToken.transferFrom(msg.sender, address(this), acceptedAmount),
            "KendraEscrow: REPAYMENT_TRANSFER_FAILED"
        );

        emit RepaymentReceived(invoiceId, msg.sender, acceptedAmount, fac.amountRepaid);

        // Check if fully settled
        if (fac.amountRepaid >= fac.grossRepayment) {
            fac.status = FacilityStatus.REPAID;

            uint256 totalYieldPaid = 0;

            // Unlock locked peer collateral and distribute 1.0% APR annualized yield
            for (uint256 i = 0; i < 3; i++) {
                address guarantor = fac.guarantors[i];
                uint256 stake = fac.guarantorStakes[i];
                uint256 locked = collateralLockedAmounts[invoiceId][i];
                if (locked > 0) {
                    collateralLockedAmounts[invoiceId][i] = 0;
                    guarantorAvailableCollateral[guarantor] += locked;
                }

                // Yield = stake * signed APR * (tenorDays / 365)
                uint256 yieldAmount = (stake * fac.peerYieldAprBps * fac.tenorDays) / (10000 * 365);
                if (yieldAmount > 0) {
                    require(bdtcToken.transfer(guarantor, yieldAmount), "KendraEscrow: YIELD_TRANSFER_FAILED");
                    totalYieldEarned[guarantor] += yieldAmount;
                    totalYieldPaid += yieldAmount;
                }

                emit CollateralUnlocked(invoiceId, guarantor, stake, yieldAmount);
            }

            // Return principal + net protocol interest back to the original funder (zero trapped capital)
            uint256 funderReturn = fac.amountRepaid > totalYieldPaid ? fac.amountRepaid - totalYieldPaid : 0;
            if (funderReturn > 0) {
                require(bdtcToken.transfer(fac.funder, funderReturn), "KendraEscrow: CAPITAL_RETURN_FAILED");
                emit CapitalReturnedToFunder(invoiceId, fac.funder, funderReturn);
            }

            // Expand borrower dynamic credit ceiling by +15% (1500 bps)
            syndicateCreditMultiplierBps[fac.borrower] += 1500;

            emit FacilitySettled(invoiceId, fac.borrower, fac.amountRepaid);
        }
    }

    // ==============================================================================
    // ORDINARY DEFAULT & MONSOON GRACE (contract pack v1.1 waterfall, docs/research/contract-accounting.md)
    // ==============================================================================

    /**
     * @notice Liquidates an ACTIVE facility strictly after dueAt + graceDays. Anyone may call; proceeds go only
     * to the stored funder. Collateral is taken pro rata up to the outstanding exposure (last guarantor absorbs
     * rounding, clamped to its own lock); the residual is released; no peer yield is paid on default.
     */
    function liquidateDefault(bytes32 invoiceId) external nonReentrant {
        Facility storage fac = facilities[invoiceId];
        require(fac.status == FacilityStatus.ACTIVE, "KendraEscrow: FACILITY_NOT_ACTIVE");
        require(block.timestamp > uint256(fac.dueAt) + uint256(fac.graceDays) * 1 days, "DEFAULT_BEFORE_GRACE_END");
        fac.status = FacilityStatus.DEFAULTED;

        uint256 outstanding = fac.grossRepayment - fac.amountRepaid;
        uint256 totalLocked;
        for (uint256 i = 0; i < 3; i++) {
            totalLocked += collateralLockedAmounts[invoiceId][i];
        }
        uint256 toLiquidate = outstanding < totalLocked ? outstanding : totalLocked;

        uint256 liquidated;
        for (uint256 i = 0; i < 3; i++) {
            uint256 locked = collateralLockedAmounts[invoiceId][i];
            uint256 take = i < 2 ? (locked * toLiquidate) / totalLocked : toLiquidate - liquidated;
            if (take > locked) take = locked;
            liquidated += take;
            collateralLockedAmounts[invoiceId][i] = 0;
            uint256 residual = locked - take;
            if (residual > 0) {
                guarantorAvailableCollateral[fac.guarantors[i]] += residual;
            }
            emit CollateralLiquidated(invoiceId, fac.guarantors[i], take, residual);
        }

        // Funder recovers collected repayments (held in escrow until settlement) plus liquidated collateral.
        uint256 recovery = fac.amountRepaid + liquidated;
        if (recovery > 0) {
            require(bdtcToken.transfer(fac.funder, recovery), "KendraEscrow: DEFAULT_RECOVERY_FAILED");
        }
        emit FacilityDefaulted(invoiceId, outstanding, liquidated, recovery);
    }

    /**
     * @notice One-shot 14-day extension for an ACTIVE facility still inside dueAt + graceDays, bound to a
     * weather attestation verified off-chain before the relayer submits. Never creates a facility, releases
     * collateral, or pays anyone.
     */
    function extendMonsoonGrace(bytes32 invoiceId, bytes32 attestationHash) external onlyRelayer {
        Facility storage fac = facilities[invoiceId];
        require(fac.status == FacilityStatus.ACTIVE, "KendraEscrow: FACILITY_NOT_ACTIVE");
        require(block.timestamp <= uint256(fac.dueAt) + uint256(fac.graceDays) * 1 days, "GRACE_WINDOW_CLOSED");
        require(attestationHash != bytes32(0), "ZERO_ATTESTATION_HASH");
        require(!fac.graceExtended, "GRACE_ALREADY_EXTENDED");
        fac.graceExtended = true;
        fac.weatherAttestationHash = attestationHash;
        fac.dueAt += uint64(MONSOON_EXTENSION);
        emit MonsoonGraceExtended(invoiceId, attestationHash, fac.dueAt);
    }

    /**
     * @notice Records adversarial security intercepts on-chain for transparent auditability.
     */
    function recordAdversarialIntercept(
        bytes32 invoiceId,
        address invalidSupplier,
        string calldata reason
    ) external onlyRelayer {
        emit AdversarialInterceptRecorded(invoiceId, invalidSupplier, reason);
    }

    // ==============================================================================
    // ADMINISTRATIVE CONFIGURATION
    // ==============================================================================

    function setKYBSupplier(address supplier, bool whitelisted) external onlyGovernance {
        isKYBSupplier[supplier] = whitelisted;
        emit KYBSupplierUpdated(supplier, whitelisted);
    }

    /// @notice Registers a Kendra member account and its session signer; sessionKey == 0 removes membership.
    function registerAgentSessionSigner(address agentWallet, address sessionKey) external onlyGovernance {
        agentSessionSigner[agentWallet] = sessionKey;
        isKendraAgent[agentWallet] = sessionKey != address(0);
        emit AgentSessionSignerRegistered(agentWallet, sessionKey);
    }

    function setRelayer(address _relayer) external onlyGovernance {
        require(_relayer != address(0), "KendraEscrow: ZERO_ADDRESS");
        relayer = _relayer;
    }

    function dueAt(bytes32 invoiceId) external view returns (uint256) {
        return facilities[invoiceId].dueAt;
    }

    function weatherAttestationHash(bytes32 invoiceId) external view returns (bytes32) {
        return facilities[invoiceId].weatherAttestationHash;
    }

    function facilityFunder(bytes32 invoiceId) external view returns (address) {
        return facilities[invoiceId].funder;
    }

    function facilityTermsHash(bytes32 invoiceId) external view returns (bytes32) {
        return facilities[invoiceId].termsHash;
    }

    function getFacility(bytes32 invoiceId) external view returns (
        bytes32 invId,
        address borrower,
        address supplier,
        uint256 principal,
        uint256 grossRepayment,
        uint256 amountRepaid,
        uint256 tenorDays,
        FacilityStatus status
    ) {
        Facility storage fac = facilities[invoiceId];
        return (
            fac.invoiceId,
            fac.borrower,
            fac.supplier,
            fac.principal,
            fac.grossRepayment,
            fac.amountRepaid,
            fac.tenorDays,
            fac.status
        );
    }
}

