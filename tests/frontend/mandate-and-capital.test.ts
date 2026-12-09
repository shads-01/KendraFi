import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { parseExecutionResult } from "@/lib/execution-result";
import { buildMandateViewModel } from "@/lib/mandate-view";

const canonicalApiJson = JSON.parse(
  fs.readFileSync(
    path.resolve(__dirname, "../../docs/superpowers/contracts/canonical-result-v1.json"),
    "utf8",
  ),
);

describe("buildMandateViewModel", () => {
  test("builds the complete canonical capital stack and subsidized mandate model", () => {
    const model = buildMandateViewModel(parseExecutionResult(canonicalApiJson));

    expect(model.totalEncumberedBdt).toBe(90462.33);
    expect(model.guaranteeCollateralBdt).toBeCloseTo(45462.33, 2);
    expect(model.principalBdt).toBe(45000);
    expect(model.mdrFeeBdt).toBe(675);
    expect(model.ownerSubsidyVisible).toBe(true);
    expect(model.ownerSubsidyTotalBdt).toBe(1200);
    expect(model.consentActor).toBe("AGENT_WITHIN_OWNER_MANDATE");
  });

  test("a blocked run with no votes reports no encumbrance and no subsidy", () => {
    const blocked = JSON.parse(
      fs.readFileSync(
        path.resolve(__dirname, "../../docs/superpowers/contracts/blocked-result-v1.json"),
        "utf8",
      ),
    );
    const model = buildMandateViewModel(parseExecutionResult(blocked));

    expect(model.totalEncumberedBdt).toBe(0);
    expect(model.ownerSubsidyVisible).toBe(false);
    expect(model.ownerSubsidyTotalBdt).toBe(0);
    expect(model.consentActor).toBe("AGENT_WITHIN_OWNER_MANDATE");
  });
});
