-- Admin-panel P0 (design §6 "Identity-table prerequisite"): repository
-- migrations never proved RLS or grant hardening for organizations, users and
-- invites — the init migration's "per-org policies in Part 4" note was never
-- delivered by 20261025090000_part4_auth. Additive only: enable RLS (no
-- anon/authenticated policies → denied by default; the privileged Prisma
-- connection bypasses RLS as table owner, so FORCE ROW LEVEL SECURITY is not
-- needed) and mirror the service_role policy pattern of every earlier
-- migration. Never replayed over a Supabase-created baseline.

ALTER TABLE "organizations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "invites" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "organizations" FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE "users" FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE "invites" FROM PUBLIC, anon, authenticated;

GRANT ALL ON TABLE "organizations" TO service_role;
GRANT ALL ON TABLE "users" TO service_role;
GRANT ALL ON TABLE "invites" TO service_role;

CREATE POLICY "Allow service_role full access to organizations" ON "organizations" FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "Allow service_role full access to users" ON "users" FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "Allow service_role full access to invites" ON "invites" FOR ALL TO service_role USING (true) WITH CHECK (true);
