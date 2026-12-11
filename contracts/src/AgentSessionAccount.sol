// SPDX-License-Identifier: MIT
pragma solidity 0.8.20;

import "./KendraTypes.sol";

/**
 * @dev PackedUserOperation struct defined in ERC-4337 v0.7
 */
struct PackedUserOperation {
    address sender;
    uint256 nonce;
    bytes initCode;
    bytes callData;
    bytes32 accountGasLimits;
    uint256 preVerificationGas;
    bytes32 gasFees;
    bytes paymasterAndData;
    bytes signature;
}

/**
 * @dev ERC-4337 Account interface
 */
interface IAccount {
    function validateUserOp(
        PackedUserOperation calldata userOp,
        bytes32 userOpHash,
        uint256 missingAccountFunds
    ) external returns (uint256 validationData);
}

/**
 * @title AgentSessionAccount
 * @notice ERC-4337 compliant smart contract wallet with bounded session key policies.
 * Enforces:
 * - Strict 40.0% (4,000 bps) maxAlphaBps joint-liability staking cap per session key.
 * - Session keys may only call execute(escrow, 0, ...) with executeSyndicateEscrow (this account must be a party,
 *   and as guarantor its decoded stake must fit the session cap) or repayFacility. Token approvals, collateral
 *   withdrawal, and every other call are owner-only setup operations.
 * - EIP-2 low-s malleability protection in signature recovery.
 * International AI Builders Congress 2026 — FinSphere AI / SME Capital Engine.
 */
contract AgentSessionAccount is IAccount, IAgentSessionPolicy {
    struct SessionPolicy {
        uint256 maxAlphaBps; // Max 4000 (40.0%)
        uint256 expiry;      // Expiration timestamp
        bool active;         // Authorization status
    }

    address public owner;
    address public entryPoint;
    address public allowedTarget;
    uint256 public constant MAX_STAKE_CAP_BPS = 4000; // 40.0% hard cap
    uint256 private constant _SECP256K1_HALF_N =
        0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D57617F1A13DDFF7FF75F57A08BFF86;

    bytes4 private constant _EXECUTE_SELECTOR = bytes4(keccak256("execute(address,uint256,bytes)"));

    mapping(address => SessionPolicy) public sessionPolicies;

    event SessionKeyRegistered(address indexed sessionKey, uint256 maxAlphaBps, uint256 expiry);
    event SessionKeyRevoked(address indexed sessionKey);
    event AllowedTargetUpdated(address indexed newTarget);
    event Executed(address indexed target, uint256 value, bytes data);

    modifier onlyOwner() {
        require(msg.sender == owner, "AgentSessionAccount: NOT_OWNER");
        _;
    }

    modifier onlyEntryPointOrOwner() {
        require(msg.sender == entryPoint || msg.sender == owner, "AgentSessionAccount: UNAUTHORIZED");
        _;
    }

    constructor(address _owner, address _entryPoint) {
        require(_owner != address(0), "AgentSessionAccount: ZERO_OWNER");
        owner = _owner;
        entryPoint = _entryPoint;
    }

    function setAllowedTarget(address _target) external onlyOwner {
        allowedTarget = _target;
        emit AllowedTargetUpdated(_target);
    }

    /**
     * @notice Registers or updates a bounded session key.
     * @dev Enforces the non-negotiable 40.0% single-agent liability cap.
     */
    function registerSessionKey(
        address sessionKey,
        uint256 maxAlphaBps,
        uint256 expiry
    ) public onlyOwner {
        require(sessionKey != address(0), "AgentSessionAccount: ZERO_KEY");
        require(maxAlphaBps <= MAX_STAKE_CAP_BPS, "AgentSessionAccount: ALPHA_EXCEEDS_40_PERCENT_CAP");
        require(expiry > block.timestamp, "AgentSessionAccount: INVALID_EXPIRY");

        sessionPolicies[sessionKey] = SessionPolicy({
            maxAlphaBps: maxAlphaBps,
            expiry: expiry,
            active: true
        });

        emit SessionKeyRegistered(sessionKey, maxAlphaBps, expiry);
    }

    function setSessionKey(
        address sessionKey,
        uint256 maxAlphaBps,
        uint256 expiry
    ) external onlyOwner {
        registerSessionKey(sessionKey, maxAlphaBps, expiry);
    }

    /**
     * @notice Revokes a previously authorized session key.
     */
    function revokeSessionKey(address sessionKey) external onlyOwner {
        delete sessionPolicies[sessionKey];
        emit SessionKeyRevoked(sessionKey);
    }

    function isSessionActive(address sessionKey) public view returns (bool) {
        SessionPolicy memory policy = sessionPolicies[sessionKey];
        return policy.active && block.timestamp <= policy.expiry;
    }

    /**
     * @notice Verifies whether a candidate stake ratio fits within a session key's on-chain policy.
     */
    function isStakeWithinSessionPolicy(
        address sessionKey,
        uint256 stakeAmount,
        uint256 grossRepayment
    ) public view returns (bool) {
        SessionPolicy memory policy = sessionPolicies[sessionKey];
        if (!policy.active || block.timestamp > policy.expiry || grossRepayment == 0) {
            return false;
        }
        // Contract pack v1.1 rounds stakes half-up to the paisa: allow 0.01 BDTc (18 decimals) of rounding, no more.
        return (stakeAmount * 10000) <= (grossRepayment * policy.maxAlphaBps) + 0.01 ether * 10000;
    }

    /**
     * @notice Validates an ERC-4337 user operation.
     * @dev Enforces bounded session key callData rules: only execute(dest, 0, ...) to allowedTarget.
     */
    function validateUserOp(
        PackedUserOperation calldata userOp,
        bytes32 userOpHash,
        uint256 missingAccountFunds
    ) external override returns (uint256 validationData) {
        require(msg.sender == entryPoint, "AgentSessionAccount: NOT_FROM_ENTRYPOINT");

        address signer = recoverSigner(userOpHash, userOp.signature);
        if (signer == address(0)) {
            return 1;
        }

        if (signer == owner) {
            validationData = 0;
        } else {
            SessionPolicy memory policy = sessionPolicies[signer];
            if (!policy.active || block.timestamp > policy.expiry || policy.maxAlphaBps > MAX_STAKE_CAP_BPS) {
                return 1;
            }
            if (!_validateSessionCallData(userOp.callData, policy.maxAlphaBps)) {
                return 1;
            }
            validationData = uint256(uint48(policy.expiry)) << 160;
        }

        if (missingAccountFunds > 0) {
            (bool success, ) = payable(entryPoint).call{value: missingAccountFunds}("");
            require(success, "AgentSessionAccount: GAS_PAYMENT_FAILED");
        }

        return validationData;
    }

    function _validateSessionCallData(bytes calldata callData, uint256 maxAlphaBps) internal view returns (bool) {
        if (callData.length < 4 || bytes4(callData[:4]) != _EXECUTE_SELECTOR) {
            return false;
        }
        (address dest, uint256 value, bytes memory inner) = abi.decode(callData[4:], (address, uint256, bytes));
        if (allowedTarget == address(0) || dest != allowedTarget || value != 0 || inner.length < 4) {
            return false;
        }
        bytes4 selector = bytes4(inner);
        if (selector == IKendraEscrow.repayFacility.selector) {
            return inner.length == 4 + 64; // (bytes32 invoiceId, uint256 amount), no trailing data
        }
        if (selector != IKendraEscrow.executeSyndicateEscrow.selector) {
            return false;
        }
        bytes memory args;
        assembly {
            // View the arguments in place: the new length word overwrites only inner's length and selector.
            args := add(inner, 4)
            mstore(args, sub(mload(inner), 4))
        }
        (FacilityTerms memory t,) = abi.decode(args, (FacilityTerms, bytes[4]));
        if (t.borrower == address(this)) {
            return true;
        }
        for (uint256 i = 0; i < 3; i++) {
            if (t.guarantors[i] == address(this)) {
                return t.guarantorStakes[i] * 10000 <= t.grossRepayment * maxAlphaBps;
            }
        }
        return false;
    }

    /**
     * @notice Executes transactions on behalf of the smart account.
     */
    function execute(
        address dest,
        uint256 value,
        bytes calldata func
    ) external onlyEntryPointOrOwner returns (bytes memory) {
        (bool success, bytes memory result) = dest.call{value: value}(func);
        require(success, "AgentSessionAccount: EXECUTION_FAILED");
        emit Executed(dest, value, func);
        return result;
    }

    /**
     * @dev Recovers signer from EIP-2 malleable-safe ECDSA signature.
     */
    function recoverSigner(bytes32 hash, bytes memory signature) internal pure returns (address) {
        if (signature.length != 65) {
            return address(0);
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
            return address(0);
        }
        if (uint256(s) > _SECP256K1_HALF_N) {
            return address(0);
        }
        return ecrecover(hash, v, r, s);
    }

    receive() external payable {}
}
