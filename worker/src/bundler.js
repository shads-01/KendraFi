// The single serialized relayer: one UserOperation in flight at a time, hash computed locally
// before sending so a lost response is reconciled by userOpHash, never blindly resubmitted.
import { entryPoint07Address, getUserOperationHash } from "viem/account-abstraction";
import { encodeAgentAction } from "./agent-account.js";

/** @typedef {`0x${string}`} Hex */
/**
 * TransactionResult v1.1 (docs/superpowers/contracts).
 * @typedef {{ tx_mode: "LIVE_AA_USEROP", status: "CHAIN_SETTLEMENT_PENDING" | "CHAIN_SETTLEMENT_FAILED" | "CHAIN_SETTLED",
 *   userOpHash: Hex | null, tx_hash: Hex | null, explorer_url: string | null, simulation_id: null, error: string | null }} TransactionResult
 */
/**
 * The subset of a viem BundlerClient the relayer uses (injectable for tests).
 * @typedef {{
 *   prepareUserOperation: (p: { account: any, calls: { to: Hex, value: bigint, data: Hex }[] }) => Promise<any>,
 *   sendUserOperation: (op: any) => Promise<Hex>,
 *   waitForUserOperationReceipt: (p: { hash: Hex, timeout?: number }) => Promise<any>,
 *   getUserOperationReceipt: (p: { hash: Hex }) => Promise<any>,
 * }} BundlerLike
 */

/** In-process FIFO: each task starts only after the previous one settled. */
export function createSerialQueue() {
  /** @type {Promise<unknown>} */
  let tail = Promise.resolve();
  let depth = 0;
  return {
    get depth() {
      return depth;
    },
    /** @template T @param {() => Promise<T>} task @returns {Promise<T>} */
    run(task) {
      depth += 1;
      const result = tail.then(task).finally(() => {
        depth -= 1;
      });
      tail = result.catch(() => undefined);
      return result;
    },
  };
}

/** @param {unknown} err @param {string} name */
function isError(err, name) {
  for (let e = /** @type {any} */ (err); e; e = e.cause) if (e.name === name) return true;
  return false;
}

/** A JSON-RPC error object means the bundler answered and refused the operation. */
function isBundlerRejection(/** @type {any} */ err) {
  for (let e = err; e; e = e.cause) if (typeof e.code === "number") return true;
  return false;
}

/**
 * @param {{ bundler: BundlerLike, chainId: number, receiptTimeoutMs?: number, explorerBaseUrl?: string }} p
 */
export function createRelayer({ bundler, chainId, receiptTimeoutMs = 40_000, /* answers inside Vercel's 60s maxDuration */ explorerBaseUrl = "https://sepolia.basescan.org" }) {
  const queue = createSerialQueue();

  /** @param {Partial<TransactionResult>} r @returns {TransactionResult} */
  const result = (r) => ({
    tx_mode: "LIVE_AA_USEROP",
    status: "CHAIN_SETTLEMENT_PENDING",
    userOpHash: null,
    tx_hash: null,
    explorer_url: r.tx_hash ? `${explorerBaseUrl}/tx/${r.tx_hash}` : null,
    simulation_id: null,
    error: null,
    ...r,
  });

  /** @param {Hex} userOpHash @param {any} receipt */
  const fromReceipt = (userOpHash, receipt) =>
    result({
      userOpHash,
      status: receipt.success ? "CHAIN_SETTLED" : "CHAIN_SETTLEMENT_FAILED",
      tx_hash: receipt.receipt?.transactionHash ?? null,
      error: receipt.success ? null : `USEROP_REVERTED${receipt.reason ? `: ${receipt.reason}` : ""}`,
    });

  return {
    get queueDepth() {
      return queue.depth;
    },

    /**
     * @param {{ account: any, action: string, args: any }} p
     * @returns {Promise<TransactionResult>}
     */
    async submit({ account, action, args }) {
      const data = encodeAgentAction(action, args); // throws ACTION_NOT_ALLOWED before queueing
      return queue.run(async () => {
        const prepared = await bundler.prepareUserOperation({
          account,
          calls: [{ to: account.escrow, value: 0n, data }],
        });
        const signature = await account.signUserOperation({ ...prepared, chainId });
        const userOperation = { ...prepared, sender: account.address, signature };
        const userOpHash = getUserOperationHash({
          chainId,
          entryPointAddress: entryPoint07Address,
          entryPointVersion: "0.7",
          userOperation,
        });

        try {
          await bundler.sendUserOperation(userOperation);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          // Refused by the bundler: definitely not included. Anything else (network, timeout):
          // it may have landed, so report pending and let reconcile() decide.
          return result({
            userOpHash,
            status: isBundlerRejection(err) ? "CHAIN_SETTLEMENT_FAILED" : "CHAIN_SETTLEMENT_PENDING",
            error: message,
          });
        }

        try {
          const receipt = await bundler.waitForUserOperationReceipt({ hash: userOpHash, timeout: receiptTimeoutMs });
          return fromReceipt(userOpHash, receipt);
        } catch (err) {
          if (isError(err, "WaitForUserOperationReceiptTimeoutError")) return result({ userOpHash });
          throw err;
        }
      });
    },

    /** @param {Hex} userOpHash @returns {Promise<TransactionResult>} */
    async reconcile(userOpHash) {
      try {
        return fromReceipt(userOpHash, await bundler.getUserOperationReceipt({ hash: userOpHash }));
      } catch (err) {
        if (isError(err, "UserOperationReceiptNotFoundError")) return result({ userOpHash });
        throw err;
      }
    },
  };
}
