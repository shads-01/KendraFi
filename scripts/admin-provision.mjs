// Platform-admin provisioning and offboarding (admin-panel P0, ADR-0010, design §7).
// There is no admin-management UI in P0, so this audited CLI is the only way to
// grant or remove platform authority. Every change writes an append-only
// admin_audit_log row in the same transaction.
//
//   npm run admin:provision -- --email <email> --role <SUPER_ADMIN|REVIEWER|SUPPORT|AUDITOR> --name <name>
//   npm run admin:disable   -- --email <email> --reason <reason> [--force-last-super-admin]
//
// Rules: staff use a dedicated email (never a shop account). The first grant
// must be SUPER_ADMIN; later REVIEWER/SUPPORT/AUDITOR grants need an active
// SUPER_ADMIN; a second SUPER_ADMIN is deferred to P2. Disabling the last
// active SUPER_ADMIN needs --force-last-super-admin (break-glass, audited as
// emergency). Secrets, tokens and passwords are never printed.
import { pathToFileURL } from "node:url";
import pg from "pg";
import { createClient } from "@supabase/supabase-js";

// Mirrors ADMIN_ROLES in src/lib/admin/rbac.ts (drift-tested in tests/part4/admin-db/admin-provision.test.ts).
export const ADMIN_ROLES = ["SUPER_ADMIN", "REVIEWER", "SUPPORT", "AUDITOR"];

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UNSAFE_RE = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u061C\u200E\u200F\u2028\u2029\u202A-\u202E\u2066-\u2069]/;
const LOCK_KEY = "kendrafi_admin_provision";

class CliError extends Error {}

function normEmail(v) {
  const email = typeof v === "string" ? v.trim().toLowerCase() : "";
  if (!EMAIL_RE.test(email) || email.length > 254) throw new CliError("invalid email");
  return email;
}

function normText(v, what, min, max) {
  const s = typeof v === "string" ? v.trim() : "";
  if (s.length < min || s.length > max || UNSAFE_RE.test(s)) throw new CliError(`invalid ${what} (${min}-${max} characters)`);
  return s;
}

async function inTransaction(db, fn) {
  await db.query("BEGIN");
  try {
    // Serializes provision/disable so the SUPER_ADMIN counts cannot race.
    await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [LOCK_KEY]);
    const out = await fn();
    await db.query("COMMIT");
    return out;
  } catch (e) {
    await db.query("ROLLBACK").catch(() => undefined);
    throw e;
  }
}

async function activeSuperAdmins(db) {
  const { rows } = await db.query(
    "SELECT count(*)::int AS n FROM platform_admins WHERE role = 'SUPER_ADMIN' AND disabled_at IS NULL",
  );
  return rows[0].n;
}

/**
 * Create the operations organization, VIEWER public user and platform grant for a
 * dedicated staff identity, with ADMIN_BOOTSTRAP evidence (system actor).
 */
export async function provision(db, auth, args, out = console) {
  const email = normEmail(args.email);
  if (!ADMIN_ROLES.includes(args.role)) throw new CliError(`invalid role (one of ${ADMIN_ROLES.join(", ")})`);
  const role = args.role;
  const name = normText(args.name, "name", 1, 100);

  let invitedOrphan = false;
  const result = await inTransaction(db, async () => {
    const existing = await db.query(
      `SELECT u.id, sp.id AS shop_id, own.id AS org_shop_id, pa.id AS grant_id, pa.disabled_at
         FROM users u
         LEFT JOIN shop_profiles sp ON sp.user_id = u.id
         LEFT JOIN shop_profiles own ON own.organization_id = u.organization_id
         LEFT JOIN platform_admins pa ON pa.user_id = u.id
        WHERE lower(u.email) = $1`,
      [email],
    );
    const row = existing.rows[0];
    if (row?.shop_id || row?.org_shop_id) throw new CliError("email belongs to a shop user; staff must use a dedicated email");
    if (row?.grant_id && !row.disabled_at) throw new CliError("an active platform grant already exists for this email");
    if (row?.grant_id) {
      throw new CliError("this email has a disabled grant; re-provisioning disabled staff is not supported in P0");
    }
    if (row) throw new CliError("email already has an account; staff must use a dedicated email");

    const supers = await activeSuperAdmins(db);
    if (role === "SUPER_ADMIN" && supers > 0) {
      throw new CliError("an active SUPER_ADMIN exists; additional SUPER_ADMIN accounts are deferred to P2");
    }
    if (role !== "SUPER_ADMIN" && supers === 0) throw new CliError("provisioning staff requires an active SUPER_ADMIN");

    let identity = "existing";
    let authUser = await auth.findUserByEmail(email);
    if (authUser) {
      // A self-registered, never-confirmed identity could carry a password chosen by someone else.
      if (!authUser.confirmed && !authUser.invited) {
        throw new CliError("the existing Auth identity for this email is unconfirmed and was not invited; delete it in Supabase first");
      }
      const linked = await db.query("SELECT 1 FROM users WHERE auth_user_id = $1::uuid", [authUser.id]);
      if (linked.rowCount) throw new CliError("this Auth identity is already linked to another account");
    } else {
      authUser = await auth.inviteUserByEmail(email);
      identity = "invited";
    }
    invitedOrphan = identity === "invited";

    const org = await db.query("INSERT INTO organizations (name) VALUES ($1) RETURNING id", [`KendraFi Operations (${name})`]);
    const user = await db.query(
      `INSERT INTO users (organization_id, email, auth_user_id, role, name) VALUES ($1, $2, $3::uuid, 'VIEWER', $4) RETURNING id`,
      [org.rows[0].id, email, authUser.id, name],
    );
    const grant = await db.query(
      "INSERT INTO platform_admins (user_id, role) VALUES ($1, $2) RETURNING id",
      [user.rows[0].id, role],
    );
    const adminId = grant.rows[0].id;
    await db.query(
      `INSERT INTO admin_audit_log (admin_id, user_id, admin_role, action, target_type, target_id, after, meta)
       VALUES (NULL, NULL, NULL, 'ADMIN_BOOTSTRAP', 'platform_admin', $1, $2::jsonb, $3::jsonb)`,
      [
        adminId,
        JSON.stringify({ role, userId: user.rows[0].id }),
        JSON.stringify({ first: supers === 0, role, identity, via: "cli" }),
      ],
    );
    return { adminId, identity };
  }).catch((e) => {
    if (invitedOrphan) {
      throw new CliError(`${e.message}; note: a Supabase invitation was already sent for this email and the identity remains (a re-run reuses it)`);
    }
    throw e;
  });

  out.log(`provisioned ${role} grant ${result.adminId} for ${email} (${result.identity} Auth identity)`);
  if (result.identity === "invited") out.log("an invitation email was sent; the staff member sets their own password");
  return result;
}

/**
 * Disable a platform grant (sets disabled_at, ADMIN_DISABLE audit), then revoke
 * every Auth session by authUserId. The public user row is never soft-deleted.
 */
export async function disable(db, auth, args, out = console) {
  const email = normEmail(args.email);
  const reason = normText(args.reason, "reason", 5, 500);
  const force = args.forceLastSuperAdmin === true;

  const result = await inTransaction(db, async () => {
    const { rows } = await db.query(
      `SELECT pa.id, pa.role, u.auth_user_id
         FROM platform_admins pa JOIN users u ON u.id = pa.user_id
        WHERE lower(u.email) = $1 AND pa.disabled_at IS NULL
        FOR UPDATE OF pa`,
      [email],
    );
    const grant = rows[0];
    if (!grant) throw new CliError("no active platform grant for this email");

    let emergency = false;
    if (grant.role === "SUPER_ADMIN" && (await activeSuperAdmins(db)) <= 1) {
      if (!force) throw new CliError("refusing to disable the last active SUPER_ADMIN (use --force-last-super-admin for break-glass)");
      emergency = true;
    }

    const upd = await db.query(
      "UPDATE platform_admins SET disabled_at = now(), updated_at = now() WHERE id = $1 AND disabled_at IS NULL RETURNING disabled_at",
      [grant.id],
    );
    if (upd.rowCount !== 1) throw new CliError("grant changed concurrently; nothing disabled");
    await db.query(
      `INSERT INTO admin_audit_log (admin_id, user_id, admin_role, action, target_type, target_id, before, after, reason, meta)
       VALUES (NULL, NULL, NULL, 'ADMIN_DISABLE', 'platform_admin', $1, $2::jsonb, $3::jsonb, $4, $5::jsonb)`,
      [
        grant.id,
        JSON.stringify({ disabledAt: null }),
        JSON.stringify({ disabledAt: upd.rows[0].disabled_at.toISOString() }),
        reason,
        JSON.stringify({ role: grant.role, via: "cli", ...(emergency ? { emergency: true } : {}) }),
      ],
    );
    return { adminId: grant.id, authUserId: grant.auth_user_id, emergency };
  });

  out.log(`disabled grant ${result.adminId}${result.emergency ? " (EMERGENCY: last SUPER_ADMIN)" : ""}`);
  if (!result.authUserId) throw new CliError("grant disabled, but the account has no Auth identity to sign out");
  try {
    await auth.revokeSessions(result.authUserId);
  } catch {
    throw new CliError("grant disabled, but revoking Auth sessions failed; access is already denied by the guard; retry revocation");
  }
  out.log("all Auth sessions for this account were revoked");
  return result;
}

/** Real Supabase Admin seam. Sessions are revoked by deleting auth.sessions rows (refresh tokens cascade). */
export function supabaseAdminSeam(db, url, serviceKey) {
  const client = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  return {
    async findUserByEmail(email) {
      for (let page = 1; page < 1000; page++) {
        const { data, error } = await client.auth.admin.listUsers({ page, perPage: 1000 });
        if (error) throw new CliError("Supabase Admin lookup failed");
        const hit = data.users.find((u) => (u.email ?? "").toLowerCase() === email);
        if (hit) return { id: hit.id, confirmed: Boolean(hit.email_confirmed_at), invited: Boolean(hit.invited_at) };
        if (data.users.length < 1000) return null;
      }
      throw new CliError("Supabase Admin lookup did not terminate");
    },
    async inviteUserByEmail(email) {
      const { data, error } = await client.auth.admin.inviteUserByEmail(email);
      if (error || !data?.user?.id) throw new CliError("Supabase invitation failed");
      return { id: data.user.id };
    },
    async revokeSessions(authUserId) {
      await db.query("DELETE FROM auth.sessions WHERE user_id = $1::uuid", [authUserId]);
    },
  };
}

function parseArgs(argv) {
  const [cmd, ...rest] = argv;
  const flags = {};
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === "--force-last-super-admin") flags.forceLastSuperAdmin = true;
    else if (a.startsWith("--") && i + 1 < rest.length) flags[a.slice(2)] = rest[++i];
    else throw new CliError(`unexpected argument: ${a.slice(0, 40)}`);
  }
  return { cmd, flags };
}

const USAGE =
  "usage: admin-provision.mjs provision --email <email> --role <SUPER_ADMIN|REVIEWER|SUPPORT|AUDITOR> --name <name>\n" +
  "       admin-provision.mjs disable --email <email> --reason <reason> [--force-last-super-admin]";

async function main() {
  const secrets = [process.env.DATABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, process.env.SUPABASE_SECRET_KEY].filter(Boolean);
  const redact = (msg) => secrets.reduce((m, s) => m.split(s).join("[redacted]"), String(msg));
  let db;
  try {
    const { cmd, flags } = parseArgs(process.argv.slice(2));
    const ok =
      (cmd === "provision" && flags.email && flags.role && flags.name) ||
      (cmd === "disable" && flags.email && flags.reason);
    if (!ok) {
      console.error(USAGE);
      process.exitCode = 2;
      return;
    }
    const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "";
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || "";
    const dbUrl = process.env.DATABASE_URL ?? "";
    if (!url || !key || url.includes("placeholder") || !dbUrl) {
      throw new CliError("DATABASE_URL, SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set (see .env.example)");
    }
    const local = /localhost|127\.0\.0\.1|sslmode=disable/.test(dbUrl);
    db = new pg.Client({ connectionString: dbUrl, ...(local ? {} : { ssl: { rejectUnauthorized: false } }) });
    await db.connect();
    const auth = supabaseAdminSeam(db, url, key);
    if (cmd === "provision") await provision(db, auth, flags);
    else await disable(db, auth, flags);
  } catch (e) {
    console.error(`error: ${e instanceof CliError ? e.message : redact(e?.message ?? "failed")}`);
    process.exitCode = 1;
  } finally {
    await db?.end().catch(() => undefined);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
