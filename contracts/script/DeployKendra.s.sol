// SPDX-License-Identifier: MIT
pragma solidity 0.8.20;

import "../src/MockBDTc.sol";
import "../src/KendraEscrow.sol";
import "../src/AgentSessionAccount.sol";

interface Vm {
    function startBroadcast() external;
    function stopBroadcast() external;
    function envOr(string calldata name, address defaultVal) external view returns (address);
}

/**
 * @title DeployKendraScript
 * @notice Deterministic deployment & funding script for KendraFi Layer-5 contracts on Base Sepolia / Anvil / FISCO BCOS.
 * International AI Builders Congress 2026.
 */
contract DeployKendraScript {
    Vm private constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    address public constant ENTRYPOINT_V07 = 0x0000000071727De22E5E9d8BAf0edAc6f37da032;

    MockBDTc public bdtc;
    KendraEscrow public escrow;

    address public deployer;
    address public relayer;

    event Deployed(address bdtcAddress, address escrowAddress);
    event AgentAccountDeployed(string indexed agentId, address smartAccount, address sessionSigner);

    function run() external returns (address bdtcAddress, address escrowAddress) {
        vm.startBroadcast();

        deployer = msg.sender;
        relayer = msg.sender;

        // Resolve canonical session signer wallets from environment (fallback to deployer only if unset)
        address agt01Signer = vm.envOr("AGT_01_ADDRESS", deployer);
        address agt02Signer = vm.envOr("AGT_02_ADDRESS", deployer);
        address agt03Signer = vm.envOr("AGT_03_ADDRESS", deployer);
        address agt04Signer = vm.envOr("AGT_04_ADDRESS", deployer);

        // 1. Deploy MockBDTc (mints 1,000,000 BDTc to deployer/relayer)
        bdtc = new MockBDTc();

        // 2. Deploy KendraEscrow
        escrow = new KendraEscrow(address(bdtc), relayer);

        // 3. Whitelist Karwan Bazar Wholesalers
        escrow.setKYBSupplier(0x71c0000000000000000000000000000000000a91, true); // Meghna Group
        escrow.setKYBSupplier(0x82D0000000000000000000000000000000000B42, true); // Islampur Textiles
        escrow.setKYBSupplier(0x93E0000000000000000000000000000000000c18, true); // Shyamoli Agro
        escrow.setKYBSupplier(0xA4f0000000000000000000000000000000000D77, true); // Square Pharma

        // 4. Deploy ERC-4337 AgentSessionAccounts for AGT-01..AGT-04 with 40% session key policy
        uint256 sessionExpiry = block.timestamp + 365 days;
        AgentSessionAccount acc01 = _deployAgentAccount("AGT-01", agt01Signer, sessionExpiry);
        AgentSessionAccount acc02 = _deployAgentAccount("AGT-02", agt02Signer, sessionExpiry);
        AgentSessionAccount acc03 = _deployAgentAccount("AGT-03", agt03Signer, sessionExpiry);
        AgentSessionAccount acc04 = _deployAgentAccount("AGT-04", agt04Signer, sessionExpiry);

        // Register smart wallet -> session signer mapping on KendraEscrow so AA or direct EOA signatures recover cleanly
        if (agt01Signer != deployer) {
            escrow.registerAgentSessionSigner(address(acc01), agt01Signer);
            escrow.registerAgentSessionSigner(address(acc02), agt02Signer);
            escrow.registerAgentSessionSigner(address(acc03), agt03Signer);
            escrow.registerAgentSessionSigner(address(acc04), agt04Signer);
        }

        // 5. Mint & Approve Capital Pool + Fund On-Chain Bailout Reserve + Deposit Real Peer Collateral
        bdtc.approve(address(escrow), type(uint256).max);
        escrow.fundBailoutReserve(150_000 ether);

        // Seed guarantor collateral vaults so multiple sequential live facilities are 100% token-backed on-chain
        if (agt04Signer != deployer) {
            bdtc.mint(deployer, 600_000 ether);
            escrow.depositCollateral(agt04Signer, 200_000 ether);
            escrow.depositCollateral(agt02Signer, 200_000 ether);
            escrow.depositCollateral(agt03Signer, 200_000 ether);
        }

        emit Deployed(address(bdtc), address(escrow));
        vm.stopBroadcast();

        return (address(bdtc), address(escrow));
    }

    function _deployAgentAccount(
        string memory agentId,
        address signer,
        uint256 expiry
    ) internal returns (AgentSessionAccount account) {
        account = new AgentSessionAccount(deployer, ENTRYPOINT_V07);
        account.setAllowedTarget(address(escrow));
        account.registerSessionKey(signer, 4000, expiry);
        emit AgentAccountDeployed(agentId, address(account), signer);
    }
}
