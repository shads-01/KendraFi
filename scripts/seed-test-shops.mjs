#!/usr/bin/env node
// Seeds 10 approved Karwan Bazar test shop owners (shop01..shop10@kendrafi.test), each with its own
// organization, OWNER user row and shop profile. Auth identities are created already confirmed, so
// they sign in whether or not Supabase email confirmation is on. Idempotent: existing emails are skipped.
// No KYB documents are stored; the review note says so.
//
//   KF_SEED_PASSWORD='...' node --env-file=.env.local scripts/seed-test-shops.mjs
import pg from "pg";

const password = process.env.KF_SEED_PASSWORD ?? "";
if (password.length < 8) {
  console.error("set KF_SEED_PASSWORD (8+ characters)");
  process.exit(2);
}

const SHOPS = [
  ["Rahim Uddin", "Rahim Store", "D-14"],
  ["Fatema Begum", "Fatema Grocery", "D-21"],
  ["Kamal Hossain", "Kamal Rice Agency", "C-07"],
  ["Nasrin Akter", "Nasrin Spice House", "B-11"],
  ["Sohel Rana", "Sohel Traders", "A-03"],
  ["Jamil Iqbal", "Jamil Vegetable Depot", "E-18"],
  ["Ayesha Siddiqua", "Ayesha Dry Fish", "F-02"],
  ["Mizanur Rahman", "Mizan Oil Store", "C-15"],
  ["Shirin Sultana", "Shirin Fruit Corner", "B-26"],
  ["Habibur Rahman", "Habib General Store", "A-19"],
];

const url = process.env.DATABASE_URL ?? "";
const local = /localhost|127\.0\.0\.1|sslmode=disable/.test(url);
const db = new pg.Client({ connectionString: url, ...(local ? {} : { ssl: { rejectUnauthorized: false } }) });
await db.connect();

try {
  for (const [i, [fullName, shopName, stall]] of SHOPS.entries()) {
    const n = String(i + 1).padStart(2, "0");
    const email = `shop${n}@kendrafi.test`;
    const exists = await db.query("SELECT 1 FROM auth.users WHERE lower(email) = $1", [email]);
    if (exists.rowCount) {
      console.log(`skip ${email} (exists)`);
      continue;
    }
    await db.query("BEGIN");
    try {
      // Empty-string token columns, not NULL: GoTrue fails sign-in on NULL tokens.
      const { rows } = await db.query(
        `INSERT INTO auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
           raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
           confirmation_token, recovery_token, email_change_token_new, email_change)
         VALUES ('00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated',
           $1, crypt($2, gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}', $3, now(), now(),
           '', '', '', '')
         RETURNING id`,
        [email, password, JSON.stringify({ full_name: fullName })],
      );
      const uid = rows[0].id;
      await db.query(
        `INSERT INTO auth.identities (id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
         VALUES (gen_random_uuid(), $1::text, $1::uuid, $2, 'email', now(), now(), now())`,
        [uid, JSON.stringify({ sub: uid, email, email_verified: true })],
      );
      const org = await db.query("INSERT INTO organizations (name) VALUES ($1) RETURNING id", [shopName]);
      const user = await db.query(
        `INSERT INTO users (organization_id, email, auth_user_id, role, name) VALUES ($1, $2, $3, 'OWNER', $4) RETURNING id`,
        [org.rows[0].id, email, uid, fullName],
      );
      await db.query(
        `INSERT INTO shop_profiles (organization_id, user_id, full_name, date_of_birth, shop_name, community, shop_address,
           mfs_number, nid_number, trade_licence_number, status, review_note, reviewed_at)
         VALUES ($1, $2, $3, $4, $5, 'KARWAN_BAZAR', $6, $7, $8, $9, 'APPROVED',
           'Seeded test shop: approved without uploaded documents', now())`,
        [
          org.rows[0].id,
          user.rows[0].id,
          fullName,
          `${1975 + i}-0${(i % 9) + 1}-15`,
          shopName,
          `Karwan Bazar ${stall}`,
          `017000000${n}`,
          `90000000${n}`,
          `DNCC-TEST-00${n}`,
        ],
      );
      await db.query("COMMIT");
      console.log(`created ${email} · ${shopName}`);
    } catch (err) {
      await db.query("ROLLBACK");
      throw err;
    }
  }
} finally {
  await db.end();
}
