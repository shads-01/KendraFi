import { describe, expect, test } from "vitest";
import {
  ESCROW_SELECTORS,
  decodeAgentAction,
  encodeAgentAction,
  recoverUserOpSigner,
  toAgentSessionAccount,
} from "../../worker/src/agent-account.js";
import { createRelayer } from "../../worker/src/bundler.js";

// Hardhat/Anvil test key #1: public, valueless, never funded on any real network.
const SESSION_KEY = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
const SESSION_ADDRESS = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const ACCOUNT: `0x${string}` = "0x00000000000000000000000000000000000a0001";
const ESCROW: `0x${string}` = "0x00000000000000000000000000000000000e5c00";
const CHAIN_ID = 84532;

const TERMS = {
  invoiceId: "0x" + "11".repeat(32),
  borrower: ACCOUNT,
  supplier: "0x00000000000000000000000000000000000005b1",
  funder: "0x0000000000000000000000000000000000000f0d",
  principal: 45000n * 10n ** 18n,
  grossRepayment: 45462330000000000000000n,
  tenorDays: 30n,
  graceDays: 3n,
  peerYieldAprBps: 100n,
  deadline: 1_767_003_600n,
  guarantors: [
    "0x00000000000000000000000000000000000a0002",
    "0x00000000000000000000000000000000000a0003",
    "0x00000000000000000000000000000000000a0004",
  ],
  guarantorStakes: [1n, 2n, 3n],
  riskReportHash: "0x" + "00".repeat(32),
  zkProofHash: "0x" + "00".repeat(32),
  modelVersion: "0x" + "22".repeat(32),
};
const SIGS = ["0x01", "0x02", "0x03", "0x04"];

function account() {
  return toAgentSessionAccount({
    address: ACCOUNT,
    sessionPrivateKey: SESSION_KEY,
    escrow: ESCROW,
    chainId: CHAIN_ID,
    rpcUrl: "http://127.0.0.1:9", // never contacted: the mock bundler supplies the nonce
  });
}

type Op = Record<string, unknown> & { callData: `0x${string}`; signature: `0x${string}` };

/** Bundler double: records what it receives, optionally slow, receipts on demand. */
function mockBundler(opts: { sendDelayMs?: number; sendThrows?: unknown; receipt?: unknown } = {}) {
  const state = { inFlight: 0, maxInFlight: 0, sent: [] as Op[], lastAction: "" };
  return {
    state,
    async prepareUserOperation({ account: acct, calls }: { account: any; calls: any[] }) {
      return {
        sender: acct.address,
        nonce: BigInt(state.sent.length),
        callData: await acct.encodeCalls(calls),
        callGasLimit: 500_000n,
        verificationGasLimit: 200_000n,
        preVerificationGas: 60_000n,
        maxFeePerGas: 2_000_000n,
        maxPriorityFeePerGas: 1_000_000n,
        signature: await acct.getStubSignature(),
      };
    },
    async sendUserOperation(op: Op) {
      state.inFlight += 1;
      state.maxInFlight = Math.max(state.maxInFlight, state.inFlight);
      try {
        await new Promise((r) => setTimeout(r, opts.sendDelayMs ?? 0));
        state.sent.push(op);
        state.lastAction = decodeAgentAction(op.callData);
        if (opts.sendThrows) throw opts.sendThrows;
        return `0x${"ee".repeat(32)}` as const;
      } finally {
        state.inFlight -= 1;
      }
    },
    async waitForUserOperationReceipt() {
      if (opts.receipt) return opts.receipt;
      throw Object.assign(new Error("Timed out"), { name: "WaitForUserOperationReceiptTimeoutError" });
    },
    async getUserOperationReceipt() {
      if (opts.receipt) return opts.receipt;
      throw Object.assign(new Error("not found"), { name: "UserOperationReceiptNotFoundError" });
    },
  };
}

const originate = { action: "ORIGINATE", args: { terms: TERMS, signatures: SIGS } } as const;

describe("custom AgentSessionAccount adapter", () => {
  test("signs the EntryPoint hash and submits only allowlisted actions", async () => {
    const bundler = mockBundler();
    const relayer = createRelayer({ bundler, chainId: CHAIN_ID, receiptTimeoutMs: 5 });
    const acct = await account();

    const receipt = await relayer.submit({ account: acct, ...originate });

    expect(bundler.state.lastAction).toBe("ORIGINATE");
    expect(receipt.tx_mode).toBe("LIVE_AA_USEROP");
    expect(receipt.status).toBe("CHAIN_SETTLEMENT_PENDING");
    expect(receipt.userOpHash).toMatch(/^0x[0-9a-f]{64}$/);
    // The bundler got the session key's raw ECDSA signature over the v0.7 userOpHash.
    const sent = bundler.state.sent[0];
    expect(await recoverUserOpSigner({ userOperation: sent, chainId: CHAIN_ID })).toBe(SESSION_ADDRESS);

    await expect(
      relayer.submit({ account: acct, action: "WITHDRAW_COLLATERAL", args: {} } as any),
    ).rejects.toThrow("ACTION_NOT_ALLOWED");
    expect(bundler.state.sent).toHaveLength(1);
  });

  test("encodes only escrow calls with zero value through execute()", async () => {
    const acct = await account();
    const data = encodeAgentAction("REPAY", { invoiceId: TERMS.invoiceId, amount: 5n });
    expect(data.slice(0, 10)).toBe(ESCROW_SELECTORS.REPAY);
    expect(decodeAgentAction(await acct.encodeCalls([{ to: ESCROW, value: 0n, data }]))).toBe("REPAY");
    await expect(acct.encodeCalls([{ to: TERMS.supplier as `0x${string}`, value: 0n, data }])).rejects.toThrow("TARGET_NOT_ALLOWED");
    await expect(acct.encodeCalls([{ to: ESCROW, value: 1n, data }])).rejects.toThrow("VALUE_NOT_ALLOWED");
    await expect(acct.encodeCalls([{ to: ESCROW, data }, { to: ESCROW, data }])).rejects.toThrow("SINGLE_CALL_ONLY");
    await expect(acct.signMessage({ message: "hi" })).rejects.toThrow("SESSION_KEY_SIGNS_USEROPS_ONLY");
  });

  test("serializes relayer submissions and reconciles timeout by userOpHash", async () => {
    const bundler = mockBundler({ sendDelayMs: 20 });
    const relayer = createRelayer({ bundler, chainId: CHAIN_ID, receiptTimeoutMs: 5 });
    const acct = await account();
    const repay = { action: "REPAY", args: { invoiceId: TERMS.invoiceId, amount: 7n } } as const;

    const receipts = await Promise.all([
      relayer.submit({ account: acct, ...originate }),
      relayer.submit({ account: acct, ...repay }),
    ]);

    expect(bundler.state.maxInFlight).toBe(1);
    expect(receipts.map((r) => r.status)).toContain("CHAIN_SETTLEMENT_PENDING");
    expect(new Set(receipts.map((r) => r.userOpHash)).size).toBe(2);

    // Later the bundler has the receipt: reconcile by hash, never resubmit.
    const settled = createRelayer({
      bundler: mockBundler({
        receipt: { success: true, receipt: { transactionHash: "0x" + "ab".repeat(32) } },
      }),
      chainId: CHAIN_ID,
      explorerBaseUrl: "https://sepolia.basescan.org",
    });
    const done = await settled.reconcile(receipts[0].userOpHash!);
    expect(done.status).toBe("CHAIN_SETTLED");
    expect(done.tx_hash).toBe("0x" + "ab".repeat(32));
    expect(done.explorer_url).toBe("https://sepolia.basescan.org/tx/0x" + "ab".repeat(32));
  });

  test("a failed send still returns the locally computed hash and is not retried", async () => {
    const bundler = mockBundler({ sendThrows: new Error("socket hang up") });
    const relayer = createRelayer({ bundler, chainId: CHAIN_ID, receiptTimeoutMs: 5 });
    const r = await relayer.submit({ account: await account(), ...originate });
    expect(r.status).toBe("CHAIN_SETTLEMENT_PENDING");
    expect(r.userOpHash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(r.error).toMatch(/socket hang up/);
    expect(bundler.state.sent).toHaveLength(1);
  });

  test("a bundler refusal (JSON-RPC error) is failed, not pending", async () => {
    const refusal = Object.assign(new Error("AA23 reverted"), { code: -32500 });
    const relayer = createRelayer({ bundler: mockBundler({ sendThrows: refusal }), chainId: CHAIN_ID });
    const r = await relayer.submit({ account: await account(), ...originate });
    expect(r.status).toBe("CHAIN_SETTLEMENT_FAILED");
    expect(r.userOpHash).toMatch(/^0x[0-9a-f]{64}$/);
  });

  test("a reverted UserOperation is reported as failed", async () => {
    const bundler = mockBundler({
      receipt: { success: false, reason: "0x", receipt: { transactionHash: "0x" + "cd".repeat(32) } },
    });
    const relayer = createRelayer({ bundler, chainId: CHAIN_ID });
    const r = await relayer.submit({ account: await account(), ...originate });
    expect(r.status).toBe("CHAIN_SETTLEMENT_FAILED");
    expect(r.tx_hash).toBe("0x" + "cd".repeat(32));
  });
});
