import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { parseExecutionResult, toLiveChainReceipt, withoutEvidence } from "@/lib/execution-result";
import { buildSafetyGates, intentFields, parseEnvironment, parseNetworkState, parseQuote, railStatus, receiptStamp, requiredSigners } from "@/lib/receipt-view";

const fixture = (name: string) =>
  JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../docs/superpowers/contracts", name), "utf8"));
const receipt = (name: string) => toLiveChainReceipt(parseExecutionResult(fixture(name)));
const statusOf = (gates: ReturnType<typeof buildSafetyGates>) =>
  Object.fromEntries(gates.map((g) => [g.key, g.status]));

describe("buildSafetyGates", () => {
  test("no receipt: every gate is pending, none claims a pass", () => {
    expect(new Set(buildSafetyGates(undefined).map((g) => g.status))).toEqual(new Set(["pending"]));
  });

  test("canonical run passes every gate from its own evidence", () => {
    const r = receipt("canonical-result-v1.json");
    expect(statusOf(buildSafetyGates(r))).toEqual({
      invoice: "pass", supplier: "pass", cashflow: "pass", wash: "pass", cosign: "pass",
    });
    expect(requiredSigners(r)).toBe(4);
    expect(buildSafetyGates(r).find((g) => g.key === "cashflow")!.detail).toBe("DSCR 1.6800×");
  });

  test("wash hold blocks the wash gate and never reaches co-signing", () => {
    const g = statusOf(buildSafetyGates(receipt("blocked-result-v1.json")));
    expect(g.wash).toBe("blocked");
    expect(g.cosign).toBe("not_run");
  });

  test("parallel firewall: injection and unregistered supplier both block", () => {
    const r = receipt("canonical-result-v1.json");
    const blocked = {
      ...r,
      status: "BLOCKED_ADVERSARIAL" as const,
      riskReport: null,
      peerVotes: [],
      signers: [],
      interceptLogs: ["TIER0_PROMPT_INJECTION_DETECTED", "X402_UNVERIFIED_SUPPLIER_ADDRESS"].map((reason) => ({
        incident_id: reason, timestamp: "", threat_tier: "TIER-0", reason, payload_digest: "", action_taken: "",
      })),
    };
    expect(statusOf(buildSafetyGates(blocked))).toEqual({
      invoice: "blocked", supplier: "blocked", cashflow: "not_run", wash: "not_run", cosign: "not_run",
    });
    expect(railStatus(blocked, 2)).toBe("blocked");
    expect(receiptStamp(blocked).en).toBe("Blocked");
  });

  test("a run with no evidence shows nothing as passed", () => {
    const r = withoutEvidence("boom");
    expect(buildSafetyGates(r).some((g) => g.status === "pass")).toBe(false);
    expect(railStatus(r, 4)).toBe("pending");
  });
});

describe("receiptStamp", () => {
  test("offline simulation is never stamped as paid", () => {
    expect(receiptStamp(receipt("canonical-result-v1.json")).en).toBe("Simulated");
    expect(receiptStamp(undefined).en).toBe("Not run");
  });
});

describe("parseNetworkState / intentFields", () => {
  test("reads only well-typed server values", () => {
    const s = parseNetworkState({
      macro_parameters: { apr: 12.5, wholesaler_mdr_fee: "1.5" },
      agent_mandates: [{ agent_id: "AGT-04", max_alpha_bps: 4000, min_yield_apr_bps: 100, max_cv: 0.55 }, { agent_id: 7 }],
    });
    expect(s).toEqual({ aprPct: 12.5, mdrPct: null, mandates: { "AGT-04": { max_alpha_bps: 4000, min_yield_apr_bps: 100, max_cv: 0.55 } } });
    expect(parseNetworkState(null)).toEqual({ aprPct: null, mdrPct: null, mandates: {} });
  });

  test("intent fields never invent a value", () => {
    expect(intentFields({ extracted_intent: { supplier_id: "MEGHNA-01", raw_ocr_text: "" } })).toEqual({
      borrowerAgentId: undefined, supplierName: "MEGHNA-01", rawOcrText: undefined, perceptionSource: undefined, blockReason: undefined,
    });
  });
});

describe("parseEnvironment", () => {
  test("keeps reported modes and nulls anything missing or mistyped", () => {
    expect(parseEnvironment({ production: false, chain_mode: "OFFLINE_SIMULATION", mfs_mode: 3 })).toEqual({
      production: false, chainMode: "OFFLINE_SIMULATION", mfsMode: null, weatherAttestor: null, perception: null,
    });
  });
});

describe("parseQuote", () => {
  const terms = {
    borrower_agent_id: "AGT-01", supplier_id: "MEGHNA-01", supplier_wallet: "0x71c0000000000000000000000000000000000a91",
    principal_bdt: 25000, tenor_days: 15, gross_repayment_bdt: 25128.42, net_supplier_payout_bdt: 24625, dscr: 1.4446,
  };
  test("accepts only a complete signed quote", () => {
    const q = parseQuote({ status: "QUOTED", quote_hash: "0xab", quote: { terms, expires_at: 99 }, risk_report: { model_version: "m1" } });
    expect(q?.terms.principal_bdt).toBe(25000);
    expect(q?.modelVersion).toBe("m1");
    expect(parseQuote({ status: "BLOCKED_ADVERSARIAL", block_reason: "TIER2_INSUFFICIENT_DSCR" })).toBeNull();
    expect(parseQuote({ status: "QUOTED", quote_hash: "0xab", quote: { terms: { ...terms, dscr: "1.4" }, expires_at: 99 } })).toBeNull();
  });
});
