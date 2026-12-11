// SPDX-License-Identifier: MIT
pragma solidity 0.8.20;

import "forge-std/Test.sol";
import "../src/MockBDTc.sol";
import "../src/KendraTypes.sol";
import "../src/KendraEscrow.sol";
import "../src/AgentSessionAccount.sol";

contract KendraEscrowTest is Test {
    MockBDTc internal bdtc;
    KendraEscrow internal escrow;

    address internal constant ENTRY_POINT = 0x0000000071727De22E5E9d8BAf0edAc6f37da032;
    address internal relayer = address(0x9999); // demo capital pool
    address internal supplier = 0x71c0000000000000000000000000000000000a91; // Meghna Group (KYB)
    address internal untrustedSupplier = address(0xDEAD);

    uint256 internal constant PRINCIPAL = 45000 ether;
    uint256 internal constant GROSS = 45462.33 ether;
    uint256 internal constant COLLATERAL_EACH = 30000 ether;

    // [0] borrower AGT-01, [1..3] guarantors AGT-04, AGT-02, AGT-03 (canonical 40/35/25)
    uint256[4] internal ownerPks = [uint256(0x0A01), 0x0A04, 0x0A02, 0x0A03];
    uint256[4] internal sessionPks = [uint256(0xA11CE), 0xB0B1, 0xB0B2, 0xB0B3];
    AgentSessionAccount[4] internal accts;

    function setUp() public {
        vm.warp(1_767_000_000);
        bdtc = new MockBDTc();
        escrow = new KendraEscrow(address(bdtc), relayer);
        escrow.setKYBSupplier(supplier, true);

        bdtc.mint(relayer, 300000 ether);
        vm.prank(relayer);
        bdtc.approve(address(escrow), type(uint256).max);

        bdtc.mint(address(this), 200000 ether);
        bdtc.approve(address(escrow), type(uint256).max);

        for (uint256 i = 0; i < 4; i++) {
            address owner = vm.addr(ownerPks[i]);
            accts[i] = new AgentSessionAccount(owner, ENTRY_POINT);
            vm.startPrank(owner);
            accts[i].setAllowedTarget(address(escrow));
            accts[i].registerSessionKey(vm.addr(sessionPks[i]), 4000, block.timestamp + 30 days);
            vm.stopPrank();
            escrow.registerAgentSessionSigner(address(accts[i]), vm.addr(sessionPks[i]));
            if (i > 0) escrow.depositCollateral(address(accts[i]), COLLATERAL_EACH);
        }

        // Borrower account holds its own test BDTc and grants a capped repayment allowance (owner setup).
        bdtc.mint(address(accts[0]), 100000 ether);
        vm.prank(vm.addr(ownerPks[0]));
        accts[0].execute(address(bdtc), 0, abi.encodeCall(bdtc.approve, (address(escrow), GROSS)));
    }

    // ------------------------------------------------------------------ helpers

    function canonicalInvoice() internal pure returns (bytes32) {
        return keccak256(bytes("INV-2026-DHAKA-001"));
    }

    function canonicalTerms() internal view returns (FacilityTerms memory t) {
        t.invoiceId = canonicalInvoice();
        t.borrower = address(accts[0]);
        t.supplier = supplier;
        t.funder = relayer;
        t.principal = PRINCIPAL;
        t.grossRepayment = GROSS;
        t.tenorDays = 30;
        t.graceDays = 3;
        t.peerYieldAprBps = 100;
        t.deadline = block.timestamp + 1 hours;
        t.guarantors = [address(accts[1]), address(accts[2]), address(accts[3])];
        t.guarantorStakes = [uint256(18184.93 ether), 15911.82 ether, 11365.58 ether];
        t.riskReportHash = keccak256("risk");
        t.zkProofHash = keccak256("zk");
        t.modelVersion = keccak256("kendrafi-risk-v1");
    }

    function _sign(uint256 pk, bytes32 structHash) internal view returns (bytes memory) {
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", escrow.DOMAIN_SEPARATOR(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }

    function signTerms(FacilityTerms memory t) internal view returns (bytes[4] memory sigs) {
        bytes32 th = escrow.hashFacilityTerms(t);
        sigs[0] = _sign(sessionPks[0], keccak256(abi.encode(escrow.BORROWER_INTENT_TYPEHASH(), th, t.borrower)));
        for (uint256 i = 0; i < 3; i++) {
            sigs[i + 1] = _sign(
                sessionPks[i + 1],
                keccak256(abi.encode(escrow.GUARANTEE_STAKE_TYPEHASH(), th, t.guarantors[i], t.guarantorStakes[i]))
            );
        }
    }

    function signCanonicalTerms() internal view returns (bytes[4] memory) {
        return signTerms(canonicalTerms());
    }

    function executeCanonicalEscrow() internal {
        FacilityTerms memory t = canonicalTerms();
        bytes[4] memory sigs = signTerms(t);
        vm.prank(relayer);
        escrow.executeSyndicateEscrow(t, sigs);
    }

    function executeCanonicalFromBorrowerAccount() internal {
        FacilityTerms memory t = canonicalTerms();
        bytes[4] memory sigs = signTerms(t);
        vm.prank(ENTRY_POINT);
        accts[0].execute(address(escrow), 0, abi.encodeCall(escrow.executeSyndicateEscrow, (t, sigs)));
    }

    function repayCanonical(uint256 amount) internal {
        vm.prank(ENTRY_POINT);
        accts[0].execute(address(escrow), 0, abi.encodeCall(escrow.repayFacility, (canonicalInvoice(), amount)));
    }

    function _status(bytes32 id) internal view returns (KendraEscrow.FacilityStatus s) {
        (,,,,,,, s) = escrow.getFacility(id);
    }

    function _expectRelayerRevert(FacilityTerms memory t, bytes[4] memory sigs, bytes memory reason) internal {
        vm.prank(relayer);
        vm.expectRevert(reason);
        escrow.executeSyndicateEscrow(t, sigs);
    }

    // ------------------------------------------------------------------ C1: complete terms + capital pool

    function test_hashFacilityTermsMatchesPythonFixture() public view {
        FacilityTerms memory t;
        t.invoiceId = keccak256("INV-2026-DHAKA-001");
        t.borrower = address(0x1111111111111111111111111111111111111111);
        t.supplier = supplier;
        t.funder = address(0x9999999999999999999999999999999999999999);
        t.principal = PRINCIPAL;
        t.grossRepayment = GROSS;
        t.tenorDays = 30;
        t.graceDays = 3;
        t.peerYieldAprBps = 100;
        t.deadline = 1767225600;
        t.guarantors = [
            address(0x4444444444444444444444444444444444444444),
            address(0x2222222222222222222222222222222222222222),
            address(0x3333333333333333333333333333333333333333)
        ];
        t.guarantorStakes = [uint256(18184.93 ether), 15911.82 ether, 11365.58 ether];
        t.riskReportHash = keccak256("risk");
        t.zkProofHash = keccak256("zk");
        t.modelVersion = keccak256("kendrafi-risk-v1");
        // Same constant is asserted in tests/test_contracts_evm.py (independent Python encoder).
        assertEq(escrow.hashFacilityTerms(t), 0xbaab8c3fb01b5b7b7f305a4935a65180463cd8d286e7e885e4b5313b7f3c7c48);
    }

    function test_executeSyndicateEscrow_success() public {
        uint256 supplierBefore = bdtc.balanceOf(supplier);
        executeCanonicalEscrow();
        assertEq(bdtc.balanceOf(supplier) - supplierBefore, 44325 ether); // principal * 985 / 1000
        (bytes32 id, address b, address s, uint256 p, uint256 gross, uint256 repaid, uint256 tenor, KendraEscrow.FacilityStatus st) =
            escrow.getFacility(canonicalInvoice());
        assertEq(id, canonicalInvoice());
        assertEq(b, address(accts[0]));
        assertEq(s, supplier);
        assertEq(p, PRINCIPAL);
        assertEq(gross, GROSS);
        assertEq(repaid, 0);
        assertEq(tenor, 30);
        assertTrue(st == KendraEscrow.FacilityStatus.ACTIVE);
        assertEq(escrow.facilityTermsHash(canonicalInvoice()), escrow.hashFacilityTerms(canonicalTerms()));
    }

    function test_revertOnTenorDeadlineFunderOrRiskMutation() public {
        bytes[4] memory sigs = signCanonicalTerms();
        bytes memory bad = "INVALID_BORROWER_EIP712_SIGNATURE";
        FacilityTerms memory c;

        c = canonicalTerms(); c.tenorDays += 1;              _expectRelayerRevert(c, sigs, bad);
        c = canonicalTerms(); c.graceDays += 1;              _expectRelayerRevert(c, sigs, bad);
        c = canonicalTerms(); c.peerYieldAprBps += 1;        _expectRelayerRevert(c, sigs, bad);
        c = canonicalTerms(); c.deadline += 1;               _expectRelayerRevert(c, sigs, bad);
        c = canonicalTerms(); c.riskReportHash = keccak256("other"); _expectRelayerRevert(c, sigs, bad);
        c = canonicalTerms(); c.zkProofHash = bytes32(0);    _expectRelayerRevert(c, sigs, bad);
        c = canonicalTerms(); c.modelVersion = keccak256("v2"); _expectRelayerRevert(c, sigs, bad);
        c = canonicalTerms(); c.principal -= 1 ether;        _expectRelayerRevert(c, sigs, bad);

        escrow.setKYBSupplier(0x82D0000000000000000000000000000000000B42, true);
        c = canonicalTerms(); c.supplier = 0x82D0000000000000000000000000000000000B42; _expectRelayerRevert(c, sigs, bad);
    }

    function test_revertOnStakeMutationEvenWithinCap() public {
        bytes[4] memory sigs = signCanonicalTerms();
        FacilityTerms memory c = canonicalTerms();
        c.guarantorStakes[0] -= 1 ether;
        c.guarantorStakes[2] += 1 ether;
        _expectRelayerRevert(c, sigs, "INVALID_BORROWER_EIP712_SIGNATURE");
    }

    function test_revertAfterDeadline() public {
        FacilityTerms memory t = canonicalTerms();
        bytes[4] memory sigs = signTerms(t);
        vm.warp(t.deadline + 1);
        _expectRelayerRevert(t, sigs, "TERMS_EXPIRED");
    }

    function test_revertOnUnauthorizedFunderEvenWhenSigned() public {
        FacilityTerms memory t = canonicalTerms();
        t.funder = address(accts[0]);
        bytes[4] memory sigs = signTerms(t);
        _expectRelayerRevert(t, sigs, "UNAUTHORIZED_FUNDER");
    }

    function test_revertOnUnauthorizedCaller() public {
        FacilityTerms memory t = canonicalTerms();
        bytes[4] memory sigs = signTerms(t);
        vm.prank(makeAddr("STRANGER"));
        vm.expectRevert("UNAUTHORIZED_CALLER");
        escrow.executeSyndicateEscrow(t, sigs);
    }

    function test_borrowerSubmissionDoesNotBecomeFunder() public {
        uint256 poolBefore = bdtc.balanceOf(relayer);
        uint256 borrowerBefore = bdtc.balanceOf(address(accts[0]));
        executeCanonicalFromBorrowerAccount();
        assertEq(escrow.facilityFunder(canonicalInvoice()), relayer);
        assertEq(poolBefore - bdtc.balanceOf(relayer), PRINCIPAL);
        assertEq(bdtc.balanceOf(address(accts[0])), borrowerBefore);
    }

    function test_revertOnForgedBorrowerSignature() public {
        FacilityTerms memory t = canonicalTerms();
        bytes[4] memory sigs = signTerms(t);
        sigs[0] = _sign(0xBADC0DE, keccak256(abi.encode(escrow.BORROWER_INTENT_TYPEHASH(), escrow.hashFacilityTerms(t), t.borrower)));
        _expectRelayerRevert(t, sigs, "INVALID_BORROWER_EIP712_SIGNATURE");
    }

    function test_revertOnForgedGuarantorSignature() public {
        FacilityTerms memory t = canonicalTerms();
        bytes[4] memory sigs = signTerms(t);
        sigs[2] = _sign(
            0xBADC0DE,
            keccak256(abi.encode(escrow.GUARANTEE_STAKE_TYPEHASH(), escrow.hashFacilityTerms(t), t.guarantors[1], t.guarantorStakes[1]))
        );
        _expectRelayerRevert(t, sigs, "INVALID_GUARANTOR_EIP712_SIGNATURE");
    }

    function test_revertOnStakeExceeding40PercentCap() public {
        FacilityTerms memory t = canonicalTerms();
        t.guarantorStakes = [uint256(GROSS / 2), GROSS / 4, GROSS - GROSS / 2 - GROSS / 4];
        _expectRelayerRevert(t, signTerms(t), "STAKE_EXCEEDS_40_PERCENT_CAP");
    }

    // I5 fault matrix F12: contract pack v1.1 rounds each stake half-up to the paisa, so a guarantor at the
    // 40% cap can sit up to 1 paisa above an exact 40%: 0.40 * 800.27 = 320.108 -> 320.11 BDT.
    function test_packRoundedStakeWithinOnePaisaOfCapSettles() public {
        FacilityTerms memory t = canonicalTerms();
        t.principal = 800 ether;
        t.grossRepayment = 800.27 ether;
        t.tenorDays = 1;
        t.guarantorStakes = [uint256(320.11 ether), 280.09 ether, 200.07 ether];
        bytes[4] memory sigs = signTerms(t);
        vm.prank(relayer);
        escrow.executeSyndicateEscrow(t, sigs);
        assertGt(escrow.dueAt(t.invoiceId), 0);
    }

    function test_revertOnStakeMoreThanOnePaisaOverCap() public {
        FacilityTerms memory t = canonicalTerms();
        uint256 over = (GROSS * 4000) / 10000 + 0.01 ether + 1;
        t.guarantorStakes = [over, GROSS / 4, GROSS - over - GROSS / 4];
        _expectRelayerRevert(t, signTerms(t), "STAKE_EXCEEDS_40_PERCENT_CAP");
    }

    function test_revertOnUnverifiedSupplierAddress() public {
        FacilityTerms memory t = canonicalTerms();
        t.supplier = untrustedSupplier;
        _expectRelayerRevert(t, signTerms(t), "X402_UNVERIFIED_SUPPLIER_ADDRESS");
    }

    function test_revertOnDuplicateGuarantor() public {
        FacilityTerms memory t = canonicalTerms();
        t.guarantors[1] = t.guarantors[0];
        _expectRelayerRevert(t, signTerms(t), "KendraEscrow: DUPLICATE_GUARANTOR");
    }

    function test_revertOnYieldExceedingInterest() public {
        FacilityTerms memory t = canonicalTerms();
        t.peerYieldAprBps = 20000; // 200% APR would pay guarantors out of other facilities' funds
        _expectRelayerRevert(t, signTerms(t), "YIELD_EXCEEDS_INTEREST");
    }

    function test_revertOnInsufficientRealCollateral() public {
        // Guarantor 1 withdraws its free collateral, so the lock must pull from an unapproved account.
        vm.prank(address(accts[1]));
        escrow.withdrawCollateral(COLLATERAL_EACH);
        FacilityTerms memory t = canonicalTerms();
        _expectRelayerRevert(t, signTerms(t), "MockBDTc: INSUFFICIENT_ALLOWANCE");
    }

    function test_repayFacility_borrowerFunded_settlement() public {
        executeCanonicalEscrow();
        assertEq(escrow.guarantorAvailableCollateral(address(accts[1])), COLLATERAL_EACH - 18184.93 ether);

        uint256 borrowerBefore = bdtc.balanceOf(address(accts[0]));
        uint256 poolBefore = bdtc.balanceOf(relayer);
        uint256 g1Before = bdtc.balanceOf(address(accts[1]));

        repayCanonical(20000 ether);
        assertTrue(_status(canonicalInvoice()) == KendraEscrow.FacilityStatus.ACTIVE);
        repayCanonical(GROSS - 20000 ether);
        assertTrue(_status(canonicalInvoice()) == KendraEscrow.FacilityStatus.REPAID);

        // Repayment came from the borrower account, not the pool.
        assertEq(borrowerBefore - bdtc.balanceOf(address(accts[0])), GROSS);

        uint256[3] memory st = canonicalTerms().guarantorStakes;
        uint256 y1 = (st[0] * 100 * 30) / (10000 * 365);
        uint256 y2 = (st[1] * 100 * 30) / (10000 * 365);
        uint256 y3 = (st[2] * 100 * 30) / (10000 * 365);
        assertEq(bdtc.balanceOf(address(accts[1])) - g1Before, y1);
        assertEq(escrow.guarantorAvailableCollateral(address(accts[1])), COLLATERAL_EACH);
        assertEq(bdtc.balanceOf(relayer) - poolBefore, GROSS - (y1 + y2 + y3));
        assertEq(escrow.syndicateCreditMultiplierBps(address(accts[0])), 1500);
    }

    function test_depositCollateralWithPermit_gasless() public {
        uint256 g4Pk = 0xC011;
        address g4 = vm.addr(g4Pk);
        bdtc.mint(g4, 25000 ether);
        uint256 amount = 20000 ether;
        uint256 deadline = block.timestamp + 1 hours;
        bytes32 structHash =
            keccak256(abi.encode(bdtc.PERMIT_TYPEHASH(), g4, address(escrow), amount, bdtc.nonces(g4), deadline));
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", bdtc.DOMAIN_SEPARATOR(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(g4Pk, digest);
        vm.prank(relayer);
        escrow.depositCollateralWithPermit(g4, amount, deadline, v, r, s);
        assertEq(escrow.guarantorAvailableCollateral(g4), amount);
    }

    // ------------------------------------------------------------------ C2: bounded authority everywhere

    function _exec(address dest, uint256 value, bytes memory inner) internal pure returns (bytes memory) {
        return abi.encodeCall(AgentSessionAccount.execute, (dest, value, inner));
    }

    function _validate(AgentSessionAccount a, uint256 sessionPk, bytes memory callData) internal returns (uint256) {
        bytes32 opHash = keccak256(abi.encode("USEROP", callData));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(sessionPk, opHash);
        PackedUserOperation memory op = PackedUserOperation({
            sender: address(a),
            nonce: 0,
            initCode: "",
            callData: callData,
            accountGasLimits: bytes32(0),
            preVerificationGas: 0,
            gasFees: bytes32(0),
            paymasterAndData: "",
            signature: abi.encodePacked(r, s, v)
        });
        vm.prank(ENTRY_POINT);
        return a.validateUserOp(op, opHash, 0);
    }

    /// true when the EntryPoint would accept the op (no signature failure in the low 160 bits).
    function callAsSession(bytes memory inner) internal returns (bool) {
        return uint160(_validate(accts[0], sessionPks[0], _exec(address(escrow), 0, inner))) == 0;
    }

    function validateAsSession(FacilityTerms memory t) internal returns (bool) {
        bytes memory inner = abi.encodeCall(escrow.executeSyndicateEscrow, (t, signTerms(t)));
        return uint160(_validate(accts[1], sessionPks[1], _exec(address(escrow), 0, inner))) == 0;
    }

    function test_sessionAllowsOnlyOriginationAndRepayment() public {
        FacilityTerms memory t = canonicalTerms();
        assertTrue(callAsSession(abi.encodeCall(escrow.executeSyndicateEscrow, (t, signTerms(t)))));
        assertTrue(callAsSession(abi.encodeCall(escrow.repayFacility, (canonicalInvoice(), 1 ether))));
        assertTrue(validateAsSession(t)); // guarantor at exactly its 40% policy
    }

    function test_revertOnArbitrarySelectorAndOverCapCalldata() public {
        assertFalse(callAsSession(abi.encodeWithSelector(escrow.withdrawCollateral.selector, 1 ether)));
        assertFalse(callAsSession(abi.encodeWithSelector(escrow.registerAgentSessionSigner.selector, address(1), address(2))));
        FacilityTerms memory changed = canonicalTerms();
        changed.guarantorStakes[0] = changed.grossRepayment * 5000 / 10000;
        assertFalse(validateAsSession(changed));
    }

    function test_sessionCannotApproveTokensSendValueOrLeaveTarget() public {
        bytes memory repay = abi.encodeCall(escrow.repayFacility, (canonicalInvoice(), 1 ether));
        assertEq(_validate(accts[0], sessionPks[0], _exec(address(bdtc), 0, abi.encodeCall(bdtc.approve, (address(1), 1)))), 1);
        assertEq(_validate(accts[0], sessionPks[0], _exec(address(escrow), 1, repay)), 1);
        assertEq(_validate(accts[0], sessionPks[0], _exec(address(escrow), 0, bytes.concat(repay, hex"00"))), 1);
        // No target configured: a fresh account rejects every session op.
        AgentSessionAccount fresh = new AgentSessionAccount(address(this), ENTRY_POINT);
        fresh.registerSessionKey(vm.addr(0x5E55), 4000, block.timestamp + 1 days);
        assertEq(_validate(fresh, 0x5E55, _exec(address(escrow), 0, repay)), 1);
    }

    function test_sessionRejectsOriginationWhereAccountIsNotAParty() public {
        AgentSessionAccount outsider = new AgentSessionAccount(address(this), ENTRY_POINT);
        outsider.setAllowedTarget(address(escrow));
        outsider.registerSessionKey(vm.addr(0x5E55), 4000, block.timestamp + 1 days);
        FacilityTerms memory t = canonicalTerms();
        bytes memory inner = abi.encodeCall(escrow.executeSyndicateEscrow, (t, signTerms(t)));
        assertEq(_validate(outsider, 0x5E55, _exec(address(escrow), 0, inner)), 1);
    }

    function test_revokedOrExpiredSessionFailsUserOperationPath() public {
        bytes memory repay = abi.encodeCall(escrow.repayFacility, (canonicalInvoice(), 1 ether));
        vm.prank(vm.addr(ownerPks[0]));
        accts[0].revokeSessionKey(vm.addr(sessionPks[0]));
        assertEq(_validate(accts[0], sessionPks[0], _exec(address(escrow), 0, repay)), 1);

        vm.warp(block.timestamp + 31 days);
        assertEq(_validate(accts[1], sessionPks[1], _exec(address(escrow), 0, repay)), 1);
    }

    function test_revertOnExpiredOrRevokedSessionInEscrow() public {
        vm.prank(vm.addr(ownerPks[2]));
        accts[2].revokeSessionKey(vm.addr(sessionPks[2]));
        bytes[4] memory sigs = signCanonicalTerms();
        _expectRelayerRevert(canonicalTerms(), sigs, "AGENT_SESSION_INACTIVE");
    }

    function test_revertOnExpiredSessionInEscrow() public {
        vm.warp(block.timestamp + 31 days); // sessions were registered for 30 days
        FacilityTerms memory t = canonicalTerms();
        _expectRelayerRevert(t, signTerms(t), "AGENT_SESSION_INACTIVE");
    }

    function test_revertOnRevokedBorrowerSessionInEscrow() public {
        vm.prank(vm.addr(ownerPks[0]));
        accts[0].revokeSessionKey(vm.addr(sessionPks[0]));
        FacilityTerms memory t = canonicalTerms();
        _expectRelayerRevert(t, signTerms(t), "AGENT_SESSION_INACTIVE");
    }

    function test_revertWhenStakeExceedsGuarantorSessionPolicy() public {
        vm.prank(vm.addr(ownerPks[1]));
        accts[1].registerSessionKey(vm.addr(sessionPks[1]), 3000, block.timestamp + 30 days); // 30% < 40% stake
        FacilityTerms memory t = canonicalTerms();
        _expectRelayerRevert(t, signTerms(t), "STAKE_EXCEEDS_SESSION_POLICY");
    }

    function test_revertOnUnregisteredAgent() public {
        uint256 pk = 0xBEEF01;
        FacilityTerms memory changed = canonicalTerms();
        changed.guarantors[0] = vm.addr(pk);
        bytes[4] memory sigs = signTerms(changed);
        bytes32 th = escrow.hashFacilityTerms(changed);
        sigs[1] = _sign(pk, keccak256(abi.encode(escrow.GUARANTEE_STAKE_TYPEHASH(), th, changed.guarantors[0], changed.guarantorStakes[0])));
        _expectRelayerRevert(changed, sigs, "UNREGISTERED_KENDRA_AGENT");
    }

    function test_revertOnDeregisteredBorrower() public {
        escrow.registerAgentSessionSigner(address(accts[0]), address(0));
        assertFalse(escrow.isKendraAgent(address(accts[0])));
        FacilityTerms memory t = canonicalTerms();
        _expectRelayerRevert(t, signTerms(t), "UNREGISTERED_KENDRA_AGENT");
    }

    function test_eoaAgentMayOnlySignForItself() public {
        uint256 pk = 0xE0A1;
        address eoa = vm.addr(pk);
        escrow.registerAgentSessionSigner(eoa, vm.addr(0xE0A2)); // delegation without an on-chain policy
        escrow.depositCollateral(eoa, COLLATERAL_EACH);
        FacilityTerms memory t = canonicalTerms();
        t.guarantors[0] = eoa;
        bytes[4] memory sigs = signTerms(t);
        sigs[1] = _sign(0xE0A2, keccak256(abi.encode(escrow.GUARANTEE_STAKE_TYPEHASH(), escrow.hashFacilityTerms(t), eoa, t.guarantorStakes[0])));
        _expectRelayerRevert(t, sigs, "EOA_AGENT_MUST_SIGN_ITSELF");

        escrow.registerAgentSessionSigner(eoa, eoa);
        sigs[1] = _sign(pk, keccak256(abi.encode(escrow.GUARANTEE_STAKE_TYPEHASH(), escrow.hashFacilityTerms(t), eoa, t.guarantorStakes[0])));
        vm.prank(relayer);
        escrow.executeSyndicateEscrow(t, sigs);
        assertTrue(_status(canonicalInvoice()) == KendraEscrow.FacilityStatus.ACTIVE);
    }

    function test_onlyGovernanceRegistersAgents() public {
        vm.prank(relayer);
        vm.expectRevert("KendraEscrow: ONLY_GOVERNANCE");
        escrow.registerAgentSessionSigner(address(1), address(1));
    }

    // ------------------------------------------------------------------ C3: default and monsoon grace

    bytes32 internal constant TEST_WEATHER_HASH = keccak256("TEST-LABELLED BMD flood attestation 2026-07-14");

    event MonsoonGraceExtended(bytes32 indexed invoiceId, bytes32 weatherAttestationHash, uint256 newDueAt);

    function lockedCollateralTotal() internal view returns (uint256 total) {
        for (uint256 i = 0; i < 3; i++) total += escrow.collateralLockedAmounts(canonicalInvoice(), i);
    }

    function advancePastDueAndGrace() internal {
        vm.warp(escrow.dueAt(canonicalInvoice()) + 3 days + 1);
    }

    function test_dueAtIsStartPlusTenor() public {
        executeCanonicalEscrow();
        assertEq(escrow.dueAt(canonicalInvoice()), block.timestamp + 30 days);
    }

    function test_partialDefaultUsesOutstandingAndReturnsResidual() public {
        executeCanonicalEscrow();
        repayCanonical(15000 ether);
        advancePastDueAndGrace();

        uint256 poolBefore = bdtc.balanceOf(relayer);
        uint256[3] memory freeBefore;
        uint256[3] memory walletBefore;
        for (uint256 i = 0; i < 3; i++) {
            freeBefore[i] = escrow.guarantorAvailableCollateral(address(accts[i + 1]));
            walletBefore[i] = bdtc.balanceOf(address(accts[i + 1]));
        }

        escrow.liquidateDefault(canonicalInvoice());

        uint256 outstanding = GROSS - 15000 ether;
        // Funder recovers collected repayments plus exactly the outstanding exposure from collateral.
        assertEq(bdtc.balanceOf(relayer) - poolBefore, 15000 ether + outstanding);
        uint256[3] memory st = canonicalTerms().guarantorStakes;
        uint256 residualTotal;
        uint256 liquidatedTotal;
        for (uint256 i = 0; i < 3; i++) {
            uint256 residual = escrow.guarantorAvailableCollateral(address(accts[i + 1])) - freeBefore[i];
            residualTotal += residual;
            liquidatedTotal += st[i] - residual;
            assertEq(bdtc.balanceOf(address(accts[i + 1])), walletBefore[i]); // no peer yield on default
            if (i < 2) assertEq(st[i] - residual, st[i] * outstanding / GROSS); // pro rata
        }
        assertEq(liquidatedTotal, outstanding);
        assertEq(residualTotal, GROSS - outstanding);
        assertEq(lockedCollateralTotal(), 0);
        assertTrue(_status(canonicalInvoice()) == KendraEscrow.FacilityStatus.DEFAULTED);

        vm.expectRevert("KendraEscrow: FACILITY_NOT_ACTIVE");
        escrow.liquidateDefault(canonicalInvoice());
        vm.expectRevert("KendraEscrow: FACILITY_NOT_ACTIVE");
        repayCanonicalDirect(1 ether);
    }

    function repayCanonicalDirect(uint256 amount) internal {
        vm.prank(address(accts[0]));
        escrow.repayFacility(canonicalInvoice(), amount);
    }

    function test_fullDefaultLiquidatesAllCollateral() public {
        executeCanonicalEscrow();
        advancePastDueAndGrace();
        uint256 poolBefore = bdtc.balanceOf(relayer);
        escrow.liquidateDefault(canonicalInvoice());
        assertEq(bdtc.balanceOf(relayer) - poolBefore, GROSS);
        assertEq(escrow.guarantorAvailableCollateral(address(accts[1])), COLLATERAL_EACH - 18184.93 ether);
    }

    function test_revertOnEarlyDefault() public {
        executeCanonicalEscrow();
        vm.warp(escrow.dueAt(canonicalInvoice()) + 3 days); // still inside the signed grace window
        vm.expectRevert("DEFAULT_BEFORE_GRACE_END");
        escrow.liquidateDefault(canonicalInvoice());
    }

    function test_zeroGraceOneDayFacilityDefaultsAfterMaturity() public {
        FacilityTerms memory t = canonicalTerms();
        t.tenorDays = 1;
        t.graceDays = 0;
        t.peerYieldAprBps = 0;
        bytes[4] memory sigs = signTerms(t);
        vm.prank(relayer);
        escrow.executeSyndicateEscrow(t, sigs);
        vm.warp(block.timestamp + 1 days);
        vm.expectRevert("DEFAULT_BEFORE_GRACE_END");
        escrow.liquidateDefault(t.invoiceId);
        vm.warp(block.timestamp + 1);
        escrow.liquidateDefault(t.invoiceId);
        assertTrue(_status(t.invoiceId) == KendraEscrow.FacilityStatus.DEFAULTED);
    }

    function test_monsoonExtendsFourteenDaysAndKeepsCollateralLocked() public {
        executeCanonicalEscrow();
        uint256 before = escrow.dueAt(canonicalInvoice());
        vm.expectEmit(true, false, false, true, address(escrow));
        emit MonsoonGraceExtended(canonicalInvoice(), TEST_WEATHER_HASH, before + 14 days);
        vm.prank(relayer);
        escrow.extendMonsoonGrace(canonicalInvoice(), TEST_WEATHER_HASH);
        assertEq(escrow.dueAt(canonicalInvoice()), before + 14 days);
        assertEq(lockedCollateralTotal(), GROSS);
        assertEq(escrow.weatherAttestationHash(canonicalInvoice()), TEST_WEATHER_HASH);
        assertTrue(_status(canonicalInvoice()) == KendraEscrow.FacilityStatus.ACTIVE);

        // The old default time no longer applies; the extended one does.
        vm.warp(before + 3 days + 1);
        vm.expectRevert("DEFAULT_BEFORE_GRACE_END");
        escrow.liquidateDefault(canonicalInvoice());
        vm.warp(before + 14 days + 3 days + 1);
        escrow.liquidateDefault(canonicalInvoice());
    }

    function test_monsoonIsRelayerOnlyOneShotAndAttested() public {
        executeCanonicalEscrow();
        vm.prank(makeAddr("ANYONE"));
        vm.expectRevert("KendraEscrow: ONLY_RELAYER");
        escrow.extendMonsoonGrace(canonicalInvoice(), TEST_WEATHER_HASH);
        vm.startPrank(relayer);
        vm.expectRevert("ZERO_ATTESTATION_HASH");
        escrow.extendMonsoonGrace(canonicalInvoice(), bytes32(0));
        escrow.extendMonsoonGrace(canonicalInvoice(), TEST_WEATHER_HASH);
        vm.expectRevert("GRACE_ALREADY_EXTENDED");
        escrow.extendMonsoonGrace(canonicalInvoice(), TEST_WEATHER_HASH);
        vm.stopPrank();
    }

    function test_revertOnMonsoonAfterDefaultOrRepay() public {
        // Unknown facility: monsoon never creates one.
        vm.prank(relayer);
        vm.expectRevert("KendraEscrow: FACILITY_NOT_ACTIVE");
        escrow.extendMonsoonGrace(canonicalInvoice(), TEST_WEATHER_HASH);

        executeCanonicalEscrow();
        advancePastDueAndGrace();
        vm.prank(relayer);
        vm.expectRevert("GRACE_WINDOW_CLOSED");
        escrow.extendMonsoonGrace(canonicalInvoice(), TEST_WEATHER_HASH);

        escrow.liquidateDefault(canonicalInvoice());
        vm.prank(relayer);
        vm.expectRevert("KendraEscrow: FACILITY_NOT_ACTIVE");
        escrow.extendMonsoonGrace(canonicalInvoice(), TEST_WEATHER_HASH);
    }

    function test_revertOnMonsoonAfterRepay() public {
        executeCanonicalEscrow();
        repayCanonical(GROSS);
        vm.prank(relayer);
        vm.expectRevert("KendraEscrow: FACILITY_NOT_ACTIVE");
        escrow.extendMonsoonGrace(canonicalInvoice(), TEST_WEATHER_HASH);
    }

    function test_legacyBailoutIsRemoved() public {
        executeCanonicalEscrow();
        (bool ok,) = address(escrow).call(abi.encodeWithSignature("triggerBesleyCoateBailout(bytes32)", canonicalInvoice()));
        assertFalse(ok);
        (ok,) = address(escrow).call(abi.encodeWithSignature("fundBailoutReserve(uint256)", 1 ether));
        assertFalse(ok);
    }
}
