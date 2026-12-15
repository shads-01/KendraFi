import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  ADMIN_ACTIONS,
  ADMIN_PERMISSIONS_MATRIX,
  ADMIN_ROLES,
  ADMIN_TAB_PERMISSIONS,
  canAdmin,
  type AdminAction,
  type AdminRole,
} from "@/lib/admin/rbac";

describe("canAdmin() — design §8 pins", () => {
  it("AUDITOR cannot reveal PII or review documents (metadata-only workspace)", () => {
    expect(canAdmin("AUDITOR", "pii:reveal")).toBe(false);
    expect(canAdmin("AUDITOR", "kyb:read_document")).toBe(false);
    expect(canAdmin("AUDITOR", "kyb:review")).toBe(false);
    expect(canAdmin("AUDITOR", "kyb:decide")).toBe(false);
    // AUDITOR still reads the queue and its metadata workspace
    expect(canAdmin("AUDITOR", "kyb:read")).toBe(true);
  });

  it("REVIEWER cannot read wallets or notifications", () => {
    expect(canAdmin("REVIEWER", "ledger:read")).toBe(false);
    expect(canAdmin("REVIEWER", "notice:read")).toBe(false);
  });

  it("SUPPORT can suspend but not reinstate", () => {
    expect(canAdmin("SUPPORT", "shop:suspend")).toBe(true);
    expect(canAdmin("SUPPORT", "shop:reinstate")).toBe(false);
  });

  it("only SUPER_ADMIN reinstates a suspended shop", () => {
    expect(canAdmin("SUPER_ADMIN", "shop:reinstate")).toBe(true);
    for (const role of ["REVIEWER", "SUPPORT", "AUDITOR"] as AdminRole[]) {
      expect(canAdmin(role, "shop:reinstate")).toBe(false);
    }
  });
});

describe("ADMIN_PERMISSIONS_MATRIX ⇄ canAdmin() full sweep (every role × action cell)", () => {
  it("matrix covers exactly the exported actions", () => {
    expect(Object.keys(ADMIN_PERMISSIONS_MATRIX).sort()).toEqual([...ADMIN_ACTIONS].sort());
  });

  for (const action of ADMIN_ACTIONS) {
    for (const role of ADMIN_ROLES) {
      it(`${role} × ${action} → ${ADMIN_PERMISSIONS_MATRIX[action].includes(role) ? "allowed" : "denied"}`, () => {
        expect(canAdmin(role, action)).toBe(ADMIN_PERMISSIONS_MATRIX[action].includes(role));
      });
    }
  }
});

describe("unknown roles/actions fail closed", () => {
  it("shop-team roles are never platform admins", () => {
    for (const role of ["OWNER", "ADMIN", "MEMBER", "VIEWER"]) {
      expect(canAdmin(role, "dashboard:read")).toBe(false);
    }
  });

  it("unknown platform roles → false (case-sensitive, no normalization)", () => {
    expect(canAdmin("SUPERUSER", "dashboard:read")).toBe(false);
    expect(canAdmin("", "dashboard:read")).toBe(false);
    expect(canAdmin("super_admin", "dashboard:read")).toBe(false);
  });

  it("unknown actions → false", () => {
    expect(canAdmin("SUPER_ADMIN", "wallet:move" as AdminAction)).toBe(false);
    expect(canAdmin("SUPER_ADMIN", "bogus:action" as AdminAction)).toBe(false);
    expect(canAdmin("SUPER_ADMIN", "" as AdminAction)).toBe(false);
  });
});

describe("ADMIN_TAB_PERMISSIONS — shop detail tab map", () => {
  it("every tab maps to the expected action", () => {
    expect(ADMIN_TAB_PERMISSIONS).toEqual({
      profile: "shop:read",
      documents: "shop:read",
      team: "shop:read",
      wallet: "ledger:read",
      loans: "loan:read",
      group: "kendra:read",
      evidence: "shop:read",
      notifications: "notice:read",
      activity: "audit:read_own",
    });
  });

  it("document metadata is readable by queue readers, bytes only by document reviewers", () => {
    expect(ADMIN_TAB_PERMISSIONS.documents).toBe("shop:read");
    // AUDITOR: queue reader — tab metadata via shop:read, never byte streaming
    expect(canAdmin("AUDITOR", ADMIN_TAB_PERMISSIONS.documents)).toBe(true);
    expect(canAdmin("AUDITOR", "kyb:read_document")).toBe(false);
    // REVIEWER: document reviewer — bytes; SUPPORT: neither
    expect(canAdmin("REVIEWER", "kyb:read_document")).toBe(true);
    expect(canAdmin("SUPPORT", ADMIN_TAB_PERMISSIONS.documents)).toBe(true);
    expect(canAdmin("SUPPORT", "kyb:read_document")).toBe(false);
  });

  it("activity tab is gated by audit:read_own; the query narrows to own rows without audit:read", () => {
    // Spec §8: read_own roles see their own rows through the activity tab. The tab gate is therefore the
    // read_own action; shopDetail narrows the rows to the caller's adminId unless the caller holds audit:read.
    expect(ADMIN_TAB_PERMISSIONS.activity).toBe("audit:read_own");
    for (const role of ["SUPER_ADMIN", "AUDITOR", "REVIEWER", "SUPPORT"] as AdminRole[]) {
      expect(canAdmin(role, ADMIN_TAB_PERMISSIONS.activity)).toBe(true);
    }
    for (const role of ["REVIEWER", "SUPPORT"] as AdminRole[]) {
      expect(canAdmin(role, "audit:read")).toBe(false);
    }
  });
});

/**
 * docs/permissions.md renders ADMIN_PERMISSIONS_MATRIX as a human table (design §8:
 * "docs/permissions.md mirrors it with a drift test"). Parse the platform-admin
 * table and assert it matches the exported matrix. Unlike the shop-team drift test,
 * the table is located by its SUPER_ADMIN header so shop-team rows never collide.
 */
function parseAdminPermissionsDoc(): Record<AdminAction, AdminRole[]> {
  const md = readFileSync(path.resolve(process.cwd(), "docs/permissions.md"), "utf8");
  const lines = md.split(/\r?\n/);
  const start = lines.findIndex((line) => line.startsWith("| Action | SUPER_ADMIN"));
  expect(start, "platform-admin table not found in docs/permissions.md").toBeGreaterThan(-1);

  const rows = lines.slice(start).filter((line) => line.startsWith("|"));
  const header = rows[0].split("|").map((c) => c.trim()).filter(Boolean);
  expect(header[0]).toBe("Action");
  const docRoles = header.slice(1) as AdminRole[];
  expect(docRoles).toEqual([...ADMIN_ROLES]); // column order mirrors ADMIN_ROLES

  const doc: Record<AdminAction, AdminRole[]> = {} as Record<AdminAction, AdminRole[]>;
  for (const row of rows.slice(2)) {
    const cells = row.split("|").map((c) => c.trim()).filter(Boolean);
    const action = cells[0] as AdminAction;
    if (!ADMIN_ACTIONS.includes(action)) continue; // past the matrix table
    doc[action] = docRoles.filter((_, i) => cells[i + 1] === "yes");
  }
  return doc;
}

describe("docs/permissions.md platform-admin table stays in sync with the exported matrix", () => {
  it("table actions match ADMIN_ACTIONS exactly", () => {
    const doc = parseAdminPermissionsDoc();
    expect(Object.keys(doc).sort()).toEqual([...ADMIN_ACTIONS].sort());
  });

  for (const action of ADMIN_ACTIONS) {
    it(`${action}: doc row === matrix row`, () => {
      const doc = parseAdminPermissionsDoc();
      expect(new Set(doc[action])).toEqual(new Set(ADMIN_PERMISSIONS_MATRIX[action]));
    });
  }
});
