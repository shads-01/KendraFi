import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import {
  ExecutionResultError,
  NOT_PRODUCED,
  hasNegotiationEvidence,
  hasVerifiedProof,
  parseExecutionResult,
  toLiveChainReceipt,
} from "@/lib/execution-result";

// The frozen v1.1 contract pack is the only API mock used by these tests.
const fixture = (name: string) =>
  JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../docs/superpowers/contracts", name), "utf8"));

const canonicalApiJson = fixture("canonical-result-v1.json");
const custom25kApiJson = fixture("custom-result-v1.json");
const blockedWashApiJson = fixture("blocked-result-v1.json");

describe("parseExecutionResult", () => {
  test("preserves nullable evidence instead of inventing it", () => {
    const result = parseExecutionResult(blockedWashApiJson);

    expect(result.zk_proof).toBeNull();
    expect(result.risk_report?.dscr).toBeNull();
    expect(result.cnp_negotiation_log).toEqual([]);
    expect(result.peer_votes).toEqual([]);
    expect(result.tx_result).toBeNull();
    expect(result.intercept_logs.map((x) => x.reason)).toContain("SYBIL_WASH_COLLUSION_HOLD");
    expect(result.status).toBe("SYBIL_WASH_COLLUSION_HOLD");
  });

  test("keeps canonical evidence verbatim and quantifies coverage", () => {
    const result = parseExecutionResult(canonicalApiJson);

    expect(result.status).toBe("ACTIVE");
    expect(result.zk_proof?.bit_range_proofs).toHaveLength(16);
    expect(result.cnp_negotiation_log.at(-1)?.message_type).toBe("QUORUM_LOCKED");
    expect(result.peer_votes.map((v) => v.stake_bdt)).toEqual([18184.93, 15911.82, 11365.58, 0]);
    expect(result.peer_votes.reduce((sum, v) => sum + v.stake_bdt, 0)).toBeCloseTo(45462.33, 2);
    expect(result.cnp_negotiation_log[1].expected_cash_utility_bdt).toBe(-262.82);
    expect(result.tx_result?.tx_mode).toBe("OFFLINE_SIMULATION");
    expect(result.tx_result?.status).toBe("OFFLINE_SIMULATED");
    expect(result.tx_result?.signer_proofs).toHaveLength(4);
  });

  test("rejects a transient SUCCESS status and names the offending field", () => {
    const payload = { ...canonicalApiJson, status: "SUCCESS" };

    expect(() => parseExecutionResult(payload)).toThrowError(ExecutionResultError);
    try {
      parseExecutionResult(payload);
    } catch (error) {
      expect((error as ExecutionResultError).field).toBe("status");
      expect((error as Error).message).toContain("durable state");
    }
  });

  test("rejects a malformed message instead of dropping evidence silently", () => {
    const payload = {
      ...canonicalApiJson,
      cnp_negotiation_log: [
        { ...canonicalApiJson.cnp_negotiation_log[0], message_type: "NASH_EQUILIBRIUM_CLEARED" },
      ],
    };

    expect(() => parseExecutionResult(payload)).toThrowError(/cnp_negotiation_log\[0\]\.message_type/);
  });

  test("rejects a forged signer address and a non-hash tx", () => {
    const forgedSigner = structuredClone(canonicalApiJson);
    forgedSigner.tx_result.signer_proofs[0].address = "0xnot-an-address";
    expect(() => parseExecutionResult(forgedSigner)).toThrowError(
      /signer_proofs\[0\]\.address/,
    );

    const badHash = structuredClone(canonicalApiJson);
    badHash.tx_result.tx_hash = "0x1234";
    expect(() => parseExecutionResult(badHash)).toThrowError(/tx_hash/);
  });
});

describe("toLiveChainReceipt", () => {
  test("maps complete custom evidence and capital stack", () => {
    const receipt = toLiveChainReceipt(parseExecutionResult(custom25kApiJson));

    expect(receipt.principalBdt).toBe(25000);
    expect(receipt.tenorDays).toBe(15);
    expect(receipt.peerVotes[0].stakeBdt).not.toBe(15911.82);
    expect(receipt.peerVotes).toHaveLength(3);
    expect(receipt.capitalStackBdt).toBeCloseTo(receipt.principalBdt + receipt.grossRepaymentBdt, 2);
    expect(receipt.zkProof).toBeNull();
    expect(receipt.signers).toEqual([]);
    expect(receipt.txMode).toBe("OFFLINE_SIMULATION");
    expect(hasNegotiationEvidence(receipt)).toBe(true);
    expect(hasVerifiedProof(receipt)).toBe(false);
  });

  test("marks missing chain evidence as NOT_PRODUCED, never as success", () => {
    const receipt = toLiveChainReceipt(parseExecutionResult(blockedWashApiJson));

    expect(receipt.txMode).toBe(NOT_PRODUCED);
    expect(receipt.txStatus).toBe(NOT_PRODUCED);
    expect(receipt.txHash).toBeNull();
    expect(receipt.explorerUrl).toBeNull();
    expect(receipt.tenorDays).toBeUndefined();
    expect(receipt.signers).toHaveLength(0);
    expect(receipt.capitalStackBdt).toBe(0);
    expect(hasNegotiationEvidence(receipt)).toBe(false);
    expect(hasVerifiedProof(receipt)).toBe(false);
  });

  test("surfaces a failed chain settlement instead of masking it", () => {
    const failed = {
      ...canonicalApiJson,
      status: "CHAIN_SETTLEMENT_FAILED",
      tx_result: {
        tx_mode: "ONCHAIN_ERROR",
        status: "CHAIN_SETTLEMENT_FAILED",
        userOpHash: null,
        tx_hash: null,
        explorer_url: null,
        simulation_id: null,
        error: "INSUFFICIENT_TEST_BDTC",
      },
    };

    const receipt = toLiveChainReceipt(parseExecutionResult(failed));
    expect(receipt.txStatus).toBe("CHAIN_SETTLEMENT_FAILED");
    expect(receipt.chainError).toBe("INSUFFICIENT_TEST_BDTC");
    expect(receipt.txHash).toBeNull();
  });
});
