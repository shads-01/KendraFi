import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

// Launch switch (Task 13): new shops wait for review, the direct SQL review CLI is gone, and the runbook and
// architecture docs point to the audited admin workflow.
vi.mock("server-only", () => ({}));

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

describe("launch switch", () => {
  it("new shops are created PENDING_REVIEW, never APPROVED", async () => {
    const { NEW_SHOP_STATUS } = await import("@/lib/shop-create");
    expect(NEW_SHOP_STATUS).toBe("PENDING_REVIEW");
  });

  it("the direct SQL review script is retired and not left as a bypass", () => {
    expect(existsSync(join(ROOT, "scripts/review-shop.mjs"))).toBe(false);
    expect(read("docs/RUNNING_LOCALLY.md")).not.toMatch(/scripts\/review-shop\.mjs (approve|reject|list|docs)/);
  });

  it("the runbook documents the audited admin workflow and the provisioning commands", () => {
    const runbook = read("docs/RUNNING_LOCALLY.md");
    expect(runbook).toMatch(/\/admin\b/);
    expect(runbook).toMatch(/npm run admin:provision/);
    expect(runbook).toMatch(/admin_audit_log/);
  });

  it("architecture docs describe P0 with its test-ledger boundary and limits", () => {
    const readme = read("architecture/README.md");
    expect(readme).toMatch(/13-admin\.md/);
    const doc = read("architecture/13-admin.md");
    expect(doc).toMatch(/Test ledger only/);
    expect(doc).toMatch(/Known limits/);
    expect(doc).not.toMatch(/empirical (backtest|validation) (proves|shows)/i);
  });
});
