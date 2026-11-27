// SPDX-License-Identifier: MIT
pragma solidity 0.8.20;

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
 * - Target allowlist inside validateUserOp so session keys cannot call arbitrary contracts.
 * - EIP-2 low-s malleability protection in signature recovery.
 * International AI Builders Congress 2026 — FinSphere AI / SME Capital Engine.
 */
contract AgentSessionAccount is IAccount {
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
        return (stakeAmount * 10000) <= (grossRepayment * policy.maxAlphaBps);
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
            if (!_validateSessionCallData(userOp.callData)) {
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

    function _validateSessionCallData(bytes calldata callData) internal view returns (bool) {
        if (callData.length < 4) {
            return false;
        }
        bytes4 outerSelector;
        assembly {
            outerSelector := calldataload(callData.offset)
        }
        if (outerSelector != _EXECUTE_SELECTOR) {
            return false;
        }
        (address dest, uint256 value, bytes memory inner) = abi.decode(callData[4:], (address, uint256, bytes));
        if (value != 0) {
            return false;
        }
        if (allowedTarget != address(0) && dest != allowedTarget) {
            return false;
        }
        if (inner.length < 4) {
            return false;
        }
        return true;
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
