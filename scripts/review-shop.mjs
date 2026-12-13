#!/usr/bin/env node
// Operator review of shop-owner onboarding (KYB) documents until an operator console exists.
//
//   node --env-file=.env.local scripts/review-shop.mjs list
//   node --env-file=.env.local scripts/review-shop.mjs docs <email> <out-dir>   # writes the 3 files for review
//   node --env-file=.env.local scripts/review-shop.mjs approve <email> [note]
//   node --env-file=.env.local scripts/review-shop.mjs reject <email> <note>
import fs from "node:fs";
import path from "node:path";
import pg from "pg";

const [cmd, email, arg] = process.argv.slice(2);
const usage = () => {
  console.error("usage: review-shop.mjs list | docs <email> <out-dir> | approve <email> [note] | reject <email> <note>");
  process.exit(2);
};
if (!cmd || (cmd !== "list" && !email) || (cmd === "reject" && !arg) || (cmd === "docs" && !arg)) usage();

const url = process.env.DATABASE_URL ?? "";
const local = /localhost|127\.0\.0\.1|sslmode=disable/.test(url);
const db = new pg.Client({ connectionString: url, ...(local ? {} : { ssl: { rejectUnauthorized: false } }) });
await db.connect();

const PROFILE_BY_EMAIL = `SELECT p.id, p.shop_name, p.status FROM shop_profiles p JOIN users u ON u.id = p.user_id WHERE lower(u.email) = lower($1)`;

try {
  if (cmd === "list") {
    const { rows } = await db.query(
      `SELECT u.email, p.full_name, p.shop_name, p.community, p.status, p.created_at,
              (SELECT count(*) FROM kyb_documents d WHERE d.profile_id = p.id)::int AS documents
         FROM shop_profiles p JOIN users u ON u.id = p.user_id ORDER BY p.created_at DESC`,
    );
    console.table(rows);
  } else {
    const { rows } = await db.query(PROFILE_BY_EMAIL, [email]);
    if (rows.length === 0) throw new Error(`no shop profile for ${email}`);
    const profile = rows[0];
    if (cmd === "docs") {
      fs.mkdirSync(arg, { recursive: true });
      const docs = await db.query(`SELECT kind, mime_type, data FROM kyb_documents WHERE profile_id = $1`, [profile.id]);
      const ext = { "image/jpeg": "jpg", "image/png": "png", "application/pdf": "pdf" };
      for (const d of docs.rows) {
        const file = path.join(arg, `${d.kind}.${ext[d.mime_type] ?? "bin"}`);
        fs.writeFileSync(file, d.data);
        console.log(`wrote ${file}`);
      }
    } else if (cmd === "approve" || cmd === "reject") {
      const status = cmd === "approve" ? "APPROVED" : "REJECTED";
      await db.query(
        `UPDATE shop_profiles SET status = $2, review_note = $3, reviewed_at = now(), updated_at = now() WHERE id = $1`,
        [profile.id, status, arg ?? null],
      );
      console.log(`${profile.shop_name}: ${profile.status} -> ${status}`);
    } else {
      usage();
    }
  }
} finally {
  await db.end();
}
