import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Client } from "pg";
import { ADMIN_ROLES } from "@/lib/admin/rbac";
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore -- plain ESM CLI module without type declarations
import * as cli from "../../../scripts/admin-provision.mjs";

// Real PostgreSQL (Docker, migrated by global-setup). Only the Supabase Admin
// seam (identity lookup/invite, session revocation) is faked: the test DB has
// no GoTrue `auth` schema. Transactions, locks, CHECKs and the append-only
// audit trigger are all real.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const DB_URL = "postgresql://postgres:part4test@localhost:5544/postgres";
const DOMAIN = "@admin-provision.test";

type FakeAuth = {
  users: Map<string, string>;
  invited: string[];
  revoked: string[];
  unconfirmed: Set<string>;
  findUserByEmail(email: string): Promise<{ id: string; confirmed: boolean; invited: boolean } | null>;
  inviteUserByEmail(email: string): Promise<{ id: string }>;
  revokeSessions(authUserId: string): Promise<void>;
};

function fakeAuth(): FakeAuth {
  const users = new Map<string, string>();
  const invited: string[] = [];
  const revoked: string[] = [];
  const unconfirmed = new Set<string>();
  return {
    users,
    unconfirmed,
    invited,
    revoked,
    async findUserByEmail(email) {
      const id = users.get(email.toLowerCase());
      return id ? { id, confirmed: !unconfirmed.has(email.toLowerCase()), invited: false } : null;
    },
    async inviteUserByEmail(email) {
      const id = randomUUID();
      users.set(email.toLowerCase(), id);
      invited.push(email);
      return { id };
    },
    async revokeSessions(authUserId) {
      revoked.push(authUserId);
    },
  };
}

let db: Client;
let auth: FakeAuth;
const silent = { log: () => {}, error: () => {} } as unknown as Console;

async function cleanup() {
  // Only rows owned by this file; CLI audit rows carry admin_id/user_id NULL, so
  // removing grants never triggers the append-only FK SET NULL update.
  await db.query(
    `DELETE FROM platform_admins WHERE user_id IN (SELECT id FROM users WHERE email LIKE $1)`,
    [`%${DOMAIN}`],
  );
  const orgs = await db.query(`SELECT organization_id FROM users WHERE email LIKE $1`, [`%${DOMAIN}`]);
  await db.query(`DELETE FROM shop_profiles WHERE user_id IN (SELECT id FROM users WHERE email LIKE $1)`, [`%${DOMAIN}`]);
  await db.query(`DELETE FROM users WHERE email LIKE $1`, [`%${DOMAIN}`]);
  const ids = orgs.rows.map((r) => r.organization_id);
  if (ids.length) await db.query(`DELETE FROM organizations WHERE id = ANY($1::uuid[])`, [ids]);
}

async function audits(targetId: string) {
  const { rows } = await db.query(
    `SELECT action, admin_id, user_id, reason, meta, before, after FROM admin_audit_log WHERE target_id = $1 ORDER BY created_at`,
    [targetId],
  );
  return rows;
}

async function grantFor(email: string) {
  const { rows } = await db.query(
    `SELECT pa.id, pa.role, pa.disabled_at, u.auth_user_id, u.organization_id, u.role AS team_role
       FROM platform_admins pa JOIN users u ON u.id = pa.user_id WHERE u.email = $1`,
    [email.toLowerCase()],
  );
  return rows[0];
}

const provision = (args: { email: string; role: string; name: string }) => cli.provision(db, auth, args, silent);
const disable = (args: { email: string; reason: string; forceLastSuperAdmin?: boolean }) =>
  cli.disable(db, auth, args, silent);

beforeAll(async () => {
  db = new Client({ connectionString: DB_URL });
  await db.connect();
  await cleanup();
  const other = await db.query(`SELECT count(*)::int AS n FROM platform_admins WHERE disabled_at IS NULL AND role = 'SUPER_ADMIN'`);
  // The first-SUPER_ADMIN rules are global; fail loudly instead of passing on a polluted DB.
  expect(other.rows[0].n, "another active SUPER_ADMIN exists in the shared test DB").toBe(0);
});

beforeEach(async () => {
  await cleanup();
  auth = fakeAuth();
});

afterAll(async () => {
  await cleanup();
  await db.end();
});

describe("CLI role list", () => {
  it("matches ADMIN_ROLES from src/lib/admin/rbac.ts (drift guard)", () => {
    expect([...cli.ADMIN_ROLES]).toEqual([...ADMIN_ROLES]);
  });
});

describe("provision", () => {
  it("creates an operations org with no shop, a VIEWER user linked to the auth id, the grant and ADMIN_BOOTSTRAP", async () => {
    const email = `First.Admin${DOMAIN}`;
    const out = await provision({ email, role: "SUPER_ADMIN", name: "First Admin" });
    const g = await grantFor(email);
    expect(g).toBeTruthy();
    expect(g.role).toBe("SUPER_ADMIN");
    expect(g.disabled_at).toBeNull();
    expect(g.team_role).toBe("VIEWER");
    expect(g.auth_user_id).toBe(auth.users.get(email.toLowerCase()));
    expect(auth.invited).toEqual([email.toLowerCase()]);
    const shops = await db.query(`SELECT count(*)::int AS n FROM shop_profiles WHERE organization_id = $1`, [g.organization_id]);
    expect(shops.rows[0].n).toBe(0);
    const rows = await audits(g.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: "ADMIN_BOOTSTRAP", admin_id: null, user_id: null });
    expect(rows[0].meta).toMatchObject({ first: true, role: "SUPER_ADMIN", identity: "invited" });
    expect(out.adminId).toBe(g.id);
  });

  it("reuses an existing Auth identity instead of inviting", async () => {
    const email = `existing${DOMAIN}`;
    const id = randomUUID();
    auth.users.set(email, id);
    await provision({ email, role: "SUPER_ADMIN", name: "Existing" });
    expect(auth.invited).toEqual([]);
    expect((await grantFor(email)).auth_user_id).toBe(id);
  });

  it("refuses an existing Auth identity that is unconfirmed and was never invited", async () => {
    const email = `selfreg${DOMAIN}`;
    auth.users.set(email, randomUUID());
    auth.unconfirmed.add(email);
    await expect(provision({ email, role: "SUPER_ADMIN", name: "Self" })).rejects.toThrow(/unconfirmed/);
    expect(await grantFor(email)).toBeUndefined();
  });

  it("tells the operator an invitation already went out when the transaction later fails", async () => {
    const email = `orphan${DOMAIN}`;
    const failing = {
      query: (sql: string, params?: unknown[]) =>
        /INSERT INTO platform_admins/.test(sql) ? Promise.reject(new Error("insert failed")) : db.query(sql, params),
    };
    await expect(cli.provision(failing, auth, { email, role: "SUPER_ADMIN", name: "O" }, silent)).rejects.toThrow(
      /invitation was already sent/,
    );
  });

  it("refuses an email attached to a shop user", async () => {
    const email = `shop.owner${DOMAIN}`;
    const org = await db.query(`INSERT INTO organizations (name) VALUES ('Shop org') RETURNING id`);
    const user = await db.query(
      `INSERT INTO users (organization_id, email, role, auth_user_id) VALUES ($1, $2, 'OWNER', $3) RETURNING id`,
      [org.rows[0].id, email, randomUUID()],
    );
    await db.query(
      `INSERT INTO shop_profiles (organization_id, user_id, full_name, date_of_birth, shop_name, community, shop_address,
         mfs_number, nid_number, trade_licence_number, status)
       VALUES ($1, $2, 'Owner', '1980-01-01', 'Shop', 'KARWAN_BAZAR', 'Addr', '01700000000', $3, 'TL-1', 'APPROVED')`,
      [org.rows[0].id, user.rows[0].id, String(Date.now()).padStart(13, "9")],
    );
    await expect(provision({ email, role: "SUPER_ADMIN", name: "Owner" })).rejects.toThrow(/shop/);
    expect(await grantFor(email)).toBeUndefined();
  });

  it("refuses an Auth identity already linked to any public user", async () => {
    const email = `linked${DOMAIN}`;
    const authId = randomUUID();
    auth.users.set(email, authId);
    const org = await db.query(`INSERT INTO organizations (name) VALUES ('Other org') RETURNING id`);
    await db.query(`INSERT INTO users (organization_id, email, role, auth_user_id) VALUES ($1, $2, 'MEMBER', $3)`, [
      org.rows[0].id,
      `alias${DOMAIN}`,
      authId,
    ]);
    await expect(provision({ email, role: "SUPER_ADMIN", name: "X" })).rejects.toThrow(/already linked/);
  });

  it("refuses a duplicate active grant", async () => {
    const email = `dup${DOMAIN}`;
    await provision({ email, role: "SUPER_ADMIN", name: "Dup" });
    await expect(provision({ email, role: "SUPER_ADMIN", name: "Dup" })).rejects.toThrow(/already/);
  });

  it("refuses an unknown role, including shop-team roles", async () => {
    for (const role of ["ADMIN", "OWNER", "root", ""]) {
      await expect(provision({ email: `r${DOMAIN}`, role, name: "R" })).rejects.toThrow(/role/);
    }
  });

  it("refuses a second SUPER_ADMIN while one is active", async () => {
    await provision({ email: `sa1${DOMAIN}`, role: "SUPER_ADMIN", name: "SA1" });
    await expect(provision({ email: `sa2${DOMAIN}`, role: "SUPER_ADMIN", name: "SA2" })).rejects.toThrow(/SUPER_ADMIN/);
    expect(await grantFor(`sa2${DOMAIN}`)).toBeUndefined();
  });

  it("non-first staff requires an active SUPER_ADMIN", async () => {
    await expect(provision({ email: `rev${DOMAIN}`, role: "REVIEWER", name: "Rev" })).rejects.toThrow(/active SUPER_ADMIN/);
    await provision({ email: `sa${DOMAIN}`, role: "SUPER_ADMIN", name: "SA" });
    for (const role of ["REVIEWER", "SUPPORT", "AUDITOR"]) {
      const email = `${role.toLowerCase()}${DOMAIN}`;
      await provision({ email, role, name: role });
      const g = await grantFor(email);
      expect(g.role).toBe(role);
      expect((await audits(g.id))[0].meta).toMatchObject({ first: false, role });
    }
  });

  it("refuses re-provisioning a disabled grant (users.email and platform_admins.user_id are unique)", async () => {
    await provision({ email: `sa${DOMAIN}`, role: "SUPER_ADMIN", name: "SA" });
    await provision({ email: `gone${DOMAIN}`, role: "SUPPORT", name: "Gone" });
    await disable({ email: `gone${DOMAIN}`, reason: "left the team" });
    await expect(provision({ email: `gone${DOMAIN}`, role: "SUPPORT", name: "Gone" })).rejects.toThrow(/disabled/);
  });

  it("validates email and name", async () => {
    await expect(provision({ email: "not-an-email", role: "SUPER_ADMIN", name: "X" })).rejects.toThrow(/email/);
    await expect(provision({ email: `n${DOMAIN}`, role: "SUPER_ADMIN", name: "" })).rejects.toThrow(/name/);
  });

  it("rolls back every row when the audit insert fails", async () => {
    const email = `rollback${DOMAIN}`;
    const failing = {
      query: (sql: string, params?: unknown[]) =>
        /INSERT INTO admin_audit_log/.test(sql) ? Promise.reject(new Error("audit down")) : db.query(sql, params),
    };
    await expect(cli.provision(failing, auth, { email, role: "SUPER_ADMIN", name: "R" }, silent)).rejects.toThrow("audit down");
    expect(await grantFor(email)).toBeUndefined();
    const u = await db.query(`SELECT count(*)::int AS n FROM users WHERE email = $1`, [email]);
    expect(u.rows[0].n).toBe(0);
  });
});

describe("disable", () => {
  beforeEach(async () => {
    await provision({ email: `sa${DOMAIN}`, role: "SUPER_ADMIN", name: "SA" });
    await provision({ email: `support${DOMAIN}`, role: "SUPPORT", name: "Support" });
  });

  it("sets disabled_at, writes ADMIN_DISABLE with the reason, then revokes sessions by authUserId", async () => {
    const before = await grantFor(`support${DOMAIN}`);
    await disable({ email: `support${DOMAIN}`, reason: "  offboarded staff  " });
    const g = await grantFor(`support${DOMAIN}`);
    expect(g.disabled_at).toBeInstanceOf(Date);
    const rows = await audits(g.id);
    const row = rows.find((r) => r.action === "ADMIN_DISABLE");
    expect(row).toMatchObject({ admin_id: null, user_id: null, reason: "offboarded staff" });
    expect(row.before).toEqual({ disabledAt: null });
    expect(row.after.disabledAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(row.meta).toMatchObject({ role: "SUPPORT" });
    expect(row.meta.emergency).toBeUndefined();
    expect(auth.revoked).toEqual([before.auth_user_id]);
    // The user row is never soft-deleted.
    const u = await db.query(`SELECT deleted_at FROM users WHERE email = $1`, [`support${DOMAIN}`]);
    expect(u.rows[0].deleted_at).toBeNull();
  });

  it("requires a 5–500 character reason", async () => {
    await expect(disable({ email: `support${DOMAIN}`, reason: "bye" })).rejects.toThrow(/reason/);
    await expect(disable({ email: `support${DOMAIN}`, reason: "x".repeat(501) })).rejects.toThrow(/reason/);
    expect((await grantFor(`support${DOMAIN}`)).disabled_at).toBeNull();
  });

  it("refuses an unknown or already-disabled admin", async () => {
    await expect(disable({ email: `nobody${DOMAIN}`, reason: "no such admin" })).rejects.toThrow(/no active/);
    await disable({ email: `support${DOMAIN}`, reason: "first disable" });
    await expect(disable({ email: `support${DOMAIN}`, reason: "second disable" })).rejects.toThrow(/no active/);
    const g = await grantFor(`support${DOMAIN}`);
    expect((await audits(g.id)).filter((r) => r.action === "ADMIN_DISABLE")).toHaveLength(1);
  });

  it("refuses the last active SUPER_ADMIN without the emergency flag", async () => {
    await expect(disable({ email: `sa${DOMAIN}`, reason: "routine rotation" })).rejects.toThrow(/last active SUPER_ADMIN/);
    expect((await grantFor(`sa${DOMAIN}`)).disabled_at).toBeNull();
    expect(auth.revoked).toEqual([]);
  });

  it("emergency flag disables the last SUPER_ADMIN and records emergency: true", async () => {
    await disable({ email: `sa${DOMAIN}`, reason: "compromised account", forceLastSuperAdmin: true });
    const g = await grantFor(`sa${DOMAIN}`);
    expect(g.disabled_at).toBeInstanceOf(Date);
    const row = (await audits(g.id)).find((r) => r.action === "ADMIN_DISABLE");
    expect(row.meta).toMatchObject({ emergency: true, role: "SUPER_ADMIN" });
  });

  it("a failed session revocation is reported after the committed disable", async () => {
    auth.revokeSessions = async () => {
      throw new Error("gotrue down");
    };
    await expect(disable({ email: `support${DOMAIN}`, reason: "offboarded staff" })).rejects.toThrow(/sessions/);
    expect((await grantFor(`support${DOMAIN}`)).disabled_at).toBeInstanceOf(Date);
  });
});

describe("CLI process", () => {
  function runCli(args: string[], env: Record<string, string> = {}) {
    return spawnSync(process.execPath, [path.join(ROOT, "scripts/admin-provision.mjs"), ...args], {
      cwd: ROOT,
      encoding: "utf8",
      windowsHide: true,
      env: { PATH: process.env.PATH ?? "", SystemRoot: process.env.SystemRoot ?? "", ...env } as unknown as NodeJS.ProcessEnv,
    });
  }

  it("exits nonzero with usage on bad arguments and never echoes secrets", () => {
    const secret = "sb_secret_DO_NOT_PRINT_123";
    const r = runCli(["provision", "--email", "x@y.z"], {
      DATABASE_URL: "postgresql://postgres:hunter2pass@localhost:1/none",
      SUPABASE_SERVICE_ROLE_KEY: secret,
      SUPABASE_URL: "https://example.supabase.co",
    });
    expect(r.status).not.toBe(0);
    expect(r.stdout + r.stderr).toMatch(/usage/i);
    expect(r.stdout + r.stderr).not.toContain(secret);
    expect(r.stdout + r.stderr).not.toContain("hunter2pass");
  });

  it("exits nonzero without service-role configuration and does not print the database URL", () => {
    const r = runCli(["provision", "--email", `cli${DOMAIN}`, "--role", "SUPER_ADMIN", "--name", "Cli"], {
      DATABASE_URL: "postgresql://postgres:hunter2pass@localhost:1/none",
    });
    expect(r.status).not.toBe(0);
    expect(r.stdout + r.stderr).not.toContain("hunter2pass");
  });
});
