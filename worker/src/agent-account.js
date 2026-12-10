// Custom viem SmartAccount for contracts/src/AgentSessionAccount.sol (EntryPoint v0.7).
// Plain ESM + JSDoc so the root Next.js typecheck never needs worker/node_modules;
// worker/tsconfig.json type-checks this file strictly (checkJs).
import {
  createPublicClient,
  decodeFunctionData,
  encodeFunctionData,
  getAddress,
  http,
  isAddressEqual,
  parseAbi,
  recoverAddress,
  toFunctionSelector,
} from "viem";
import {
  entryPoint07Abi,
  entryPoint07Address,
  getUserOperationHash,
  toSmartAccount,
} from "viem/account-abstraction";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";

/** @typedef {`0x${string}`} Hex */
/** @typedef {"ORIGINATE" | "REPAY"} AgentAction */

export const ACCOUNT_ABI = parseAbi(["function execute(address dest, uint256 value, bytes func) returns (bytes)"]);

// Field order must match contracts/src/KendraTypes.sol FacilityTerms.
export const ESCROW_ABI = parseAbi([
  "struct FacilityTerms { bytes32 invoiceId; address borrower; address supplier; address funder; uint256 principal; uint256 grossRepayment; uint256 tenorDays; uint256 graceDays; uint256 peerYieldAprBps; uint256 deadline; address[3] guarantors; uint256[3] guarantorStakes; bytes32 riskReportHash; bytes32 zkProofHash; bytes32 modelVersion; }",
  "function executeSyndicateEscrow(FacilityTerms t, bytes[4] quorumSignatures) returns (uint256)",
  "function repayFacility(bytes32 invoiceId, uint256 amount)",
]);

/** The only escrow calls a session key may reach; mirrors the on-chain session validator. */
export const ESCROW_SELECTORS = Object.freeze({
  ORIGINATE: toFunctionSelector("executeSyndicateEscrow((bytes32,address,address,address,uint256,uint256,uint256,uint256,uint256,uint256,address[3],uint256[3],bytes32,bytes32,bytes32),bytes[4])"),
  REPAY: toFunctionSelector("repayFacility(bytes32,uint256)"),
});

// Well-formed 65-byte placeholder (low-s, v=28) for gas estimation; recovers to a non-session address.
const STUB_SIGNATURE = /** @type {Hex} */ (
  "0xfffffffffffffffffffffffffffffff0000000000000000000000000000000007aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1c"
);

/** @param {unknown} v */
const big = (v) => BigInt(/** @type {any} */ (v));

/**
 * Encode the inner escrow call for an allowlisted action. Values may arrive as JSON
 * decimal strings and are converted to bigint here.
 * @param {string} action
 * @param {any} args
 * @returns {Hex}
 */
export function encodeAgentAction(action, args) {
  if (action === "ORIGINATE") {
    const t = args?.terms;
    const sigs = args?.signatures;
    if (!t || !Array.isArray(sigs) || sigs.length !== 4) throw new Error("ORIGINATE_REQUIRES_TERMS_AND_4_SIGNATURES");
    const terms = {
      invoiceId: t.invoiceId,
      borrower: getAddress(t.borrower),
      supplier: getAddress(t.supplier),
      funder: getAddress(t.funder),
      principal: big(t.principal),
      grossRepayment: big(t.grossRepayment),
      tenorDays: big(t.tenorDays),
      graceDays: big(t.graceDays),
      peerYieldAprBps: big(t.peerYieldAprBps),
      deadline: big(t.deadline),
      guarantors: /** @type {[Hex, Hex, Hex]} */ (t.guarantors.map((/** @type {string} */ a) => getAddress(a))),
      guarantorStakes: /** @type {[bigint, bigint, bigint]} */ (t.guarantorStakes.map(big)),
      riskReportHash: t.riskReportHash,
      zkProofHash: t.zkProofHash,
      modelVersion: t.modelVersion,
    };
    return encodeFunctionData({
      abi: ESCROW_ABI,
      functionName: "executeSyndicateEscrow",
      args: [terms, /** @type {[Hex, Hex, Hex, Hex]} */ (sigs)],
    });
  }
  if (action === "REPAY") {
    return encodeFunctionData({
      abi: ESCROW_ABI,
      functionName: "repayFacility",
      args: [args?.invoiceId, big(args?.amount)],
    });
  }
  throw new Error("ACTION_NOT_ALLOWED");
}

/**
 * Name the escrow action inside an account `execute(...)` callData (for logs and checks).
 * @param {Hex} callData
 * @returns {AgentAction}
 */
export function decodeAgentAction(callData) {
  const { args } = decodeFunctionData({ abi: ACCOUNT_ABI, data: callData });
  const selector = args[2].slice(0, 10);
  if (selector === ESCROW_SELECTORS.ORIGINATE) return "ORIGINATE";
  if (selector === ESCROW_SELECTORS.REPAY) return "REPAY";
  throw new Error("ACTION_NOT_ALLOWED");
}

/**
 * Recover the signer of a signed v0.7 UserOperation (raw ECDSA over userOpHash, no EIP-191 prefix,
 * exactly what AgentSessionAccount.validateUserOp checks).
 * @param {{ userOperation: any, chainId: number }} p
 */
export async function recoverUserOpSigner({ userOperation, chainId }) {
  const hash = getUserOperationHash({
    chainId,
    entryPointAddress: entryPoint07Address,
    entryPointVersion: "0.7",
    userOperation,
  });
  return recoverAddress({ hash, signature: userOperation.signature });
}

/**
 * Build the custom account. The account is already deployed (no factory); the session key only
 * signs UserOperations, never messages or typed data.
 * @param {{ address: string, sessionPrivateKey: Hex, escrow: string, chainId: number, rpcUrl: string }} p
 */
export async function toAgentSessionAccount({ address, sessionPrivateKey, escrow, chainId, rpcUrl }) {
  const account = getAddress(address);
  const escrowAddress = getAddress(escrow);
  const session = privateKeyToAccount(sessionPrivateKey);
  const client = createPublicClient({ chain: { ...baseSepolia, id: chainId }, transport: http(rpcUrl) });

  return toSmartAccount({
    client,
    entryPoint: { abi: entryPoint07Abi, address: entryPoint07Address, version: "0.7" },
    extend: { sessionAddress: session.address, escrow: escrowAddress },
    async getAddress() {
      return account;
    },
    async encodeCalls(calls) {
      if (calls.length !== 1) throw new Error("SINGLE_CALL_ONLY");
      const [call] = calls;
      if (!isAddressEqual(call.to, escrowAddress)) throw new Error("TARGET_NOT_ALLOWED");
      if ((call.value ?? 0n) !== 0n) throw new Error("VALUE_NOT_ALLOWED");
      const data = call.data ?? "0x";
      const selector = data.slice(0, 10);
      if (selector !== ESCROW_SELECTORS.ORIGINATE && selector !== ESCROW_SELECTORS.REPAY) {
        throw new Error("ACTION_NOT_ALLOWED");
      }
      return encodeFunctionData({ abi: ACCOUNT_ABI, functionName: "execute", args: [escrowAddress, 0n, data] });
    },
    async decodeCalls(callData) {
      const { args } = decodeFunctionData({ abi: ACCOUNT_ABI, data: callData });
      return [{ to: args[0], value: args[1], data: args[2] }];
    },
    async getFactoryArgs() {
      return { factory: undefined, factoryData: undefined };
    },
    async getStubSignature() {
      return STUB_SIGNATURE;
    },
    async signMessage(/** @type {unknown} */ _p) {
      throw new Error("SESSION_KEY_SIGNS_USEROPS_ONLY");
    },
    async signTypedData(/** @type {unknown} */ _p) {
      throw new Error("SESSION_KEY_SIGNS_USEROPS_ONLY");
    },
    async signUserOperation(parameters) {
      const { chainId: opChainId = chainId, ...userOperation } = parameters;
      const hash = getUserOperationHash({
        chainId: opChainId,
        entryPointAddress: entryPoint07Address,
        entryPointVersion: "0.7",
        userOperation: { ...userOperation, sender: account },
      });
      return session.sign({ hash });
    },
  });
}
