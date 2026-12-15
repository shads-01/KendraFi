// Admin-panel P0 (Task 2): migration symmetry + hardening proofs on real
// Postgres (docker container kendrafi-part4-test, PG17, port 5544 — see
// ../vitest.config.ts + ../global-setup.ts).
//
// Proves, against clean databases:
//   - the two new migrations are byte-identical across prisma/migrations and
//     supabase/migrations, and each tree applies independently;
//   - platform_admins.role_check, shop_profiles SUSPENDED, kyb reuploaded_at;
//   - admin_audit_log is append-only (UPDATE/DELETE row trigger + TRUNCATE
//     statement trigger);
//   - admin_session_activity updates and one-row-per-session;
//   - RLS on all touched tables, no anon/authenticated policies, split
//     service-role SELECT/INSERT policies on the audit table, and that a real
//     non-owner/non-service role can neither read nor write the admin tables.
//
// Scratch databases are plain fresh PG databases created by this file (the
// same clean-slate contract as global-setup's migrate deploy) — never an
// existing Supabase baseline.
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { ADMIN_ROLES } from "@/lib/admin/rbac";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const PRISMA_MIGRATIONS = path.join(ROOT, "prisma", "migrations");
const SUPABASE_MIGRATIONS = path.join(ROOT, "supabase", "migrations");
const PRISMA_CLI = path.join(ROOT, "node_modules", "prisma", "build", "index.js");

const MAIN_DB_URL = "postgresql://postgres:part4test@localhost:5544/postgres";
const DB_A_URL = "postgresql://postgres:part4test@localhost:5544/kendrafi_admin_p0_test_a";
const DB_B_URL = "postgresql://postgres:part4test@localhost:5544/kendrafi_admin_p0_test_b";

const ADMIN_TABLES = ["platform_admins", "admin_session_activity", "admin_audit_log"] as const;
const IDENTITY_TABLES = ["organizations", "users", "invites"] as const;
const NEW_MIGRATIONS = ["admin_identity_hardening", "admin_panel_p0"] as const;

type MigrationPair = { name: string; prismaSql: string; supabaseSql: string };

/** Read both copies of each new migration pair (throws → RED when absent). */
function loadMigrationPairs(): MigrationPair[] {
  return NEW_MIGRATIONS.map((name) => {
    const prismaDir = readdirSync(PRISMA_MIGRATIONS).find((d) => d.endsWith(`_${name}`));
    const supabaseFile = readdirSync(SUPABASE_MIGRATIONS).find((f) => f.endsWith(`_${name}.sql`));
    if (!prismaDir || !supabaseFile) {
      throw new Error(
        `migration pair for '${name}' not found (prismaDir=${prismaDir ?? "MISSING"}, supabaseFile=${supabaseFile ?? "MISSING"})`
      );
    }
    return {
      name,
      prismaSql: readFileSync(path.join(PRISMA_MIGRATIONS, prismaDir, "migration.sql"), "utf8"),
      supabaseSql: readFileSync(path.join(SUPABASE_MIGRATIONS, supabaseFile), "utf8"),
    };
  });
}

async function withClient(url: string, fn: (c: Client) => Promise<void>): Promise<void> {
  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    await fn(c);
  } finally {
    await c.end();
  }
}

let migrations: MigrationPair[];

/** pg_policies.roles is name[]; node-postgres returns it as "{a,b}" text. */
function rolesOf(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw as string[];
  return String(raw)
    .replace(/^\{|\}$/g, "")
    .split(",")
    .filter(Boolean);
}

beforeAll(async () => {
  migrations = loadMigrationPairs();

  // Fresh scratch databases (idempotent across reruns; FORCE terminates strays).
  await withClient(MAIN_DB_URL, async (c) => {
    for (const db of ["kendrafi_admin_p0_test_a", "kendrafi_admin_p0_test_b"]) {
      await c.query(`DROP DATABASE IF EXISTS "${db}" WITH (FORCE)`);
    }
    await c.query(`CREATE DATABASE kendrafi_admin_p0_test_a`);
    await c.query(`CREATE DATABASE kendrafi_admin_p0_test_b`);
  });

  // Tree A: the prisma migration tree applies on a clean database, exactly as
  // global-setup does for the shared test DB.
  const deploy = spawnSync(process.execPath, [PRISMA_CLI, "migrate", "deploy"], {
    encoding: "utf8",
    env: { ...process.env, DATABASE_URL: DB_A_URL },
  });
  if (deploy.status !== 0) {
    throw new Error(`prisma migrate deploy (tree A) failed:\n${deploy.stdout}\n${deploy.stderr}`);
  }

  // Tree B: baseline = every pre-existing prisma migration replayed in order
  // on a second clean database, then the SUPABASE copies of the two new
  // migrations — proving the supabase SQL applies standalone on the same
  // baseline (fresh scratch DBs only, never an existing Supabase project).
  const baselineDirs = readdirSync(PRISMA_MIGRATIONS)
    .filter((d) => d !== "migration_lock.toml" && !NEW_MIGRATIONS.some((n) => d.endsWith(`_${n}`)))
    .sort();
  await withClient(DB_B_URL, async (c) => {
    for (const dir of baselineDirs) {
      await c.query(readFileSync(path.join(PRISMA_MIGRATIONS, dir, "migration.sql"), "utf8"));
    }
    for (const pair of migrations) {
      await c.query(pair.supabaseSql);
    }
  });
}, 120_000);

afterAll(async () => {
  await withClient(MAIN_DB_URL, async (c) => {
    for (const db of ["kendrafi_admin_p0_test_a", "kendrafi_admin_p0_test_b"]) {
      await c.query(`DROP DATABASE IF EXISTS "${db}" WITH (FORCE)`);
    }
  });
});

describe("admin-panel P0 migrations", () => {
  it("are byte-identical in both migration trees", () => {
    for (const pair of migrations) {
      expect(pair.supabaseSql, pair.name).toBe(pair.prismaSql);
    }
  });

  it("apply independently to clean databases in both trees", async () => {
    for (const url of [DB_A_URL, DB_B_URL]) {
      await withClient(url, async (c) => {
        for (const table of [...ADMIN_TABLES, ...IDENTITY_TABLES]) {
          const r = await c.query("SELECT to_regclass($1) IS NOT NULL AS present", [`public.${table}`]);
          expect(r.rows[0].present, `${table} on ${url.endsWith("a") ? "tree A" : "tree B"}`).toBe(true);
        }
      });
    }
  });

  it("hardened identity tables enable RLS and deny anon/authenticated", async () => {
    await withClient(DB_A_URL, async (c) => {
      const rls = await c.query(
        `SELECT relname, relrowsecurity FROM pg_class WHERE relname = ANY($1) ORDER BY relname`,
        [IDENTITY_TABLES]
      );
      expect(rls.rowCount).toBe(IDENTITY_TABLES.length);
      for (const row of rls.rows) expect(row.relrowsecurity, row.relname).toBe(true);

      await c.query("SET ROLE anon");
      try {
        await expect(c.query("SELECT count(*) FROM users")).rejects.toThrow();
        await expect(c.query("SELECT count(*) FROM organizations")).rejects.toThrow();
        await expect(c.query("SELECT count(*) FROM invites")).rejects.toThrow();
      } finally {
        await c.query("RESET ROLE");
      }
    });
  });

  it("platform_admins.role_check accepts the four ADMIN_ROLES and rejects ADMIN/OWNER/unknown", async () => {
    await withClient(DB_A_URL, async (c) => {
      const org = await c.query<{ id: string }>(
        `INSERT INTO organizations (name) VALUES ('Admin P0 Role Check Org') RETURNING id`
      );
      const orgId = org.rows[0].id;
      const mkUser = async () =>
        (
          await c.query<{ id: string }>(
            `INSERT INTO users (organization_id, email, role) VALUES ($1, $2, 'MEMBER') RETURNING id`,
            [orgId, `${randomUUID()}@admin-p0.test`]
          )
        ).rows[0].id;

      for (const role of ADMIN_ROLES) {
        const userId = await mkUser();
        await expect(
          c.query(`INSERT INTO platform_admins (user_id, role) VALUES ($1, $2)`, [userId, role])
        ).resolves.toBeTruthy();
      }
      // user_id is unique: a second admin row for the same user must fail.
      const dup = await mkUser();
      await c.query(`INSERT INTO platform_admins (user_id, role) VALUES ($1, 'SUPPORT')`, [dup]);
      await expect(
        c.query(`INSERT INTO platform_admins (user_id, role) VALUES ($1, 'REVIEWER')`, [dup])
      ).rejects.toMatchObject({ code: "23505" });

      for (const bad of ["ADMIN", "OWNER", "NOT_A_PLATFORM_ROLE"]) {
        const userId = await mkUser();
        await expect(
          c.query(`INSERT INTO platform_admins (user_id, role) VALUES ($1, $2)`, [userId, bad])
        ).rejects.toMatchObject({ code: "23514" });
      }
    });
  });

  it("shop_profiles_status_check accepts SUSPENDED and still rejects unknown statuses", async () => {
    await withClient(MAIN_DB_URL, async (c) => {
      const user = await c.query<{ id: string }>(
        `INSERT INTO users (organization_id, email, role)
         VALUES ('a0000000-0000-4000-8000-000000000001', $1, 'MEMBER') RETURNING id`,
        [`${randomUUID()}@admin-p0.test`]
      );
      const userId = user.rows[0].id;
      const shop = await c.query<{ id: string }>(
        `INSERT INTO shop_profiles
           (organization_id, user_id, full_name, date_of_birth, shop_name, community,
            shop_address, mfs_number, nid_number, trade_licence_number)
         VALUES ('a0000000-0000-4000-8000-000000000001', $1, 'Admin P0 Shop', '1995-01-01',
                 'P0 Migration Shop', 'KARWAN_BAZAR', 'Shop 1, Karwan Bazar', '01700000000',
                 $2, 'TRAD-LIC-' || $2)
         RETURNING id`,
        [userId, randomUUID()]
      );
      const shopId = shop.rows[0].id;
      try {
        await c.query(`UPDATE shop_profiles SET status = 'SUSPENDED' WHERE id = $1`, [shopId]);
        const after = await c.query<{ status: string }>(
          `SELECT status FROM shop_profiles WHERE id = $1`,
          [shopId]
        );
        expect(after.rows[0].status).toBe("SUSPENDED");

        await expect(
          c.query(`UPDATE shop_profiles SET status = 'BANNED' WHERE id = $1`, [shopId])
        ).rejects.toMatchObject({ code: "23514" });
      } finally {
        await c.query(`DELETE FROM shop_profiles WHERE id = $1`, [shopId]);
        await c.query(`DELETE FROM users WHERE id = $1`, [userId]);
      }
    });
  });

  it("kyb_documents.reuploaded_at exists and is nullable", async () => {
    await withClient(DB_A_URL, async (c) => {
      const r = await c.query<{ is_nullable: string; data_type: string }>(
        `SELECT is_nullable, data_type FROM information_schema.columns
         WHERE table_name = 'kyb_documents' AND column_name = 'reuploaded_at'`
      );
      expect(r.rowCount).toBe(1);
      expect(r.rows[0]).toEqual({ is_nullable: "YES", data_type: "timestamp with time zone" });
    });
  });

  it("admin_audit_log is append-only: UPDATE, DELETE and TRUNCATE all rejected", async () => {
    await withClient(DB_A_URL, async (c) => {
      // System-bootstrap shape: both actor FKs null.
      await c.query(`INSERT INTO admin_audit_log (action) VALUES ('ADMIN_BOOTSTRAP')`);
      await expect(c.query(`UPDATE admin_audit_log SET reason = 'tamper'`)).rejects.toThrow(
        /admin_audit_log is append-only/
      );
      await expect(c.query(`DELETE FROM admin_audit_log`)).rejects.toThrow(
        /admin_audit_log is append-only/
      );
      await expect(c.query(`TRUNCATE admin_audit_log`)).rejects.toThrow(
        /admin_audit_log is append-only/
      );
      const n = await c.query<{ n: number }>(`SELECT count(*)::int AS n FROM admin_audit_log`);
      expect(n.rows[0].n).toBe(1);
    });
  });

  it("admin_session_activity allows updates and keeps one row per session id", async () => {
    await withClient(DB_A_URL, async (c) => {
      const org = await c.query<{ id: string }>(
        `INSERT INTO organizations (name) VALUES ('Admin P0 Session Org') RETURNING id`
      );
      const user = await c.query<{ id: string }>(
        `INSERT INTO users (organization_id, email, role) VALUES ($1, $2, 'MEMBER') RETURNING id`,
        [org.rows[0].id, `${randomUUID()}@admin-p0.test`]
      );
      const admin = await c.query<{ id: string }>(
        `INSERT INTO platform_admins (user_id, role) VALUES ($1, 'SUPER_ADMIN') RETURNING id`,
        [user.rows[0].id]
      );
      const adminId = admin.rows[0].id;
      const sessionId = randomUUID();

      await c.query(`INSERT INTO admin_session_activity (session_id, admin_id) VALUES ($1, $2)`, [
        sessionId,
        adminId,
      ]);
      // Idle tracking: the minute-throttled refresh is an UPDATE, never a re-INSERT.
      await c.query(
        `UPDATE admin_session_activity SET last_seen_at = now() WHERE session_id = $1`,
        [sessionId]
      );
      await expect(
        c.query(`INSERT INTO admin_session_activity (session_id, admin_id) VALUES ($1, $2)`, [
          sessionId,
          adminId,
        ])
      ).rejects.toMatchObject({ code: "23505" });

      const n = await c.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM admin_session_activity WHERE session_id = $1`,
        [sessionId]
      );
      expect(n.rows[0].n).toBe(1);
    });
  });

  it("admin tables have RLS with no anon/authenticated policies and split audit service policies", async () => {
    await withClient(DB_A_URL, async (c) => {
      const rls = await c.query(
        `SELECT relname, relrowsecurity FROM pg_class WHERE relname = ANY($1)`,
        [ADMIN_TABLES]
      );
      expect(rls.rowCount).toBe(ADMIN_TABLES.length);
      for (const row of rls.rows) expect(row.relrowsecurity, row.relname).toBe(true);

      const policies = await c.query<{
        tablename: string;
        policyname: string;
        cmd: string;
        roles: unknown;
      }>(
        `SELECT tablename, policyname, cmd, roles FROM pg_policies
         WHERE schemaname = 'public' AND tablename = ANY($1)
         ORDER BY tablename, policyname`,
        [ADMIN_TABLES]
      );
      for (const p of policies.rows) {
        const roles = rolesOf(p.roles);
        expect(roles, `${p.tablename}.${p.policyname}`).not.toContain("anon");
        expect(roles, `${p.tablename}.${p.policyname}`).not.toContain("authenticated");
      }
      // Least privilege: no catch-all FOR ALL policy on any admin table.
      expect(policies.rows.every((p) => p.cmd !== "ALL")).toBe(true);
      // The audit table exposes exactly service-role SELECT + INSERT.
      const audit = policies.rows
        .filter((p) => p.tablename === "admin_audit_log")
        .map((p) => `${p.cmd}:${rolesOf(p.roles).join(",")}`)
        .sort();
      expect(audit).toEqual(["INSERT:service_role", "SELECT:service_role"]);
    });
  });

  it("a non-owner/non-service role cannot read or write admin tables; service_role gets least privilege", async () => {
    await withClient(DB_A_URL, async (c) => {
      // anon and authenticated are the real non-owner/non-service database
      // roles created by the init migration (same names as Supabase).
      for (const role of ["anon", "authenticated"]) {
        await c.query(`SET ROLE ${role}`);
        try {
          for (const table of ADMIN_TABLES) {
            await expect(c.query(`SELECT count(*) FROM ${table}`)).rejects.toThrow(
              /permission denied|row-level security/
            );
          }
          await expect(
            c.query(`INSERT INTO admin_audit_log (action) VALUES ('SPOOF')`)
          ).rejects.toThrow();
        } finally {
          await c.query("RESET ROLE");
        }
      }

      // service_role: audit reads + appends work; mutation of evidence does not.
      await c.query("SET ROLE service_role");
      try {
        await expect(c.query(`SELECT count(*) FROM admin_audit_log`)).resolves.toBeTruthy();
        await expect(
          c.query(`INSERT INTO admin_audit_log (action) VALUES ('ADMIN_BOOTSTRAP')`)
        ).resolves.toBeTruthy();
        await expect(c.query(`UPDATE admin_audit_log SET reason = 'x'`)).rejects.toThrow();
        await expect(c.query(`DELETE FROM admin_audit_log`)).rejects.toThrow();
      } finally {
        await c.query("RESET ROLE");
      }
    });
  });
});
