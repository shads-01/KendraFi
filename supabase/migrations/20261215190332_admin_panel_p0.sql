-- Admin-panel P0 (Task 2, ADR-0010 design §6): platform staff identity,
-- per-session idle tracking, the append-only audit trail, shop suspension and
-- the kyb re-upload flag. Prisma-canonical DDL (generated with
-- `prisma migrate diff --from-config-datasource --to-schema
-- prisma/schema.prisma --script`) plus the hand-written CHECK/trigger/RLS
-- section below (Prisma cannot model those; same pattern as the Part 4
-- migrations). No admin_review_claims or job_runs in P0.

-- AlterTable
ALTER TABLE "kyb_documents" ADD COLUMN     "reuploaded_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "platform_admins" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "role" TEXT NOT NULL,
    "added_by" UUID,
    "disabled_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_admins_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admin_session_activity" (
    "session_id" UUID NOT NULL,
    "admin_id" UUID NOT NULL,
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_session_activity_pkey" PRIMARY KEY ("session_id")
);

-- CreateTable
CREATE TABLE "admin_audit_log" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "admin_id" UUID,
    "user_id" UUID,
    "admin_role" TEXT,
    "action" TEXT NOT NULL,
    "target_type" TEXT,
    "target_id" TEXT,
    "before" JSONB,
    "after" JSONB,
    "reason" TEXT,
    "meta" JSONB,
    "request_id" TEXT,
    "ip" TEXT,
    "user_agent" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_audit_log_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "platform_admins_user_id_key" ON "platform_admins"("user_id");

-- CreateIndex
CREATE INDEX "admin_audit_log_created_at_idx" ON "admin_audit_log"("created_at");

-- CreateIndex
CREATE INDEX "admin_audit_log_admin_id_created_at_idx" ON "admin_audit_log"("admin_id", "created_at");

-- CreateIndex
CREATE INDEX "admin_audit_log_action_created_at_idx" ON "admin_audit_log"("action", "created_at");

-- CreateIndex
CREATE INDEX "admin_audit_log_target_created_at_idx" ON "admin_audit_log"("target_type", "target_id", "created_at");

-- AddForeignKey
ALTER TABLE "platform_admins" ADD CONSTRAINT "platform_admins_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_admins" ADD CONSTRAINT "platform_admins_added_by_fkey" FOREIGN KEY ("added_by") REFERENCES "platform_admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admin_session_activity" ADD CONSTRAINT "admin_session_activity_admin_id_fkey" FOREIGN KEY ("admin_id") REFERENCES "platform_admins"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admin_audit_log" ADD CONSTRAINT "admin_audit_log_admin_id_fkey" FOREIGN KEY ("admin_id") REFERENCES "platform_admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admin_audit_log" ADD CONSTRAINT "admin_audit_log_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ==============================================================================
-- HAND-WRITTEN SECTION (admin-panel P0, Task 2) — role/status CHECKs,
-- append-only audit triggers, RLS and least-privilege service policies.
-- ==============================================================================

-- 1. Role and status CHECKs. The four platform roles mirror ADMIN_ROLES in
--    src/lib/admin/rbac.ts; SUSPENDED is added without touching existing rows.
ALTER TABLE "platform_admins" ADD CONSTRAINT "platform_admins_role_check" CHECK ("role" IN ('SUPER_ADMIN', 'REVIEWER', 'SUPPORT', 'AUDITOR'));

ALTER TABLE "shop_profiles" DROP CONSTRAINT "shop_profiles_status_check";
ALTER TABLE "shop_profiles" ADD CONSTRAINT "shop_profiles_status_check" CHECK ("status" IN ('PENDING_REVIEW', 'APPROVED', 'REJECTED', 'SUSPENDED'));

-- 2. admin_audit_log is append-only: row triggers reject UPDATE/DELETE and a
--    statement trigger rejects TRUNCATE (mirrors prevent_audit_tampering).
CREATE OR REPLACE FUNCTION prevent_admin_audit_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'admin_audit_log is append-only';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER admin_audit_log_no_update_or_delete
BEFORE UPDATE OR DELETE ON "admin_audit_log"
FOR EACH ROW EXECUTE FUNCTION prevent_admin_audit_log_mutation();

CREATE TRIGGER admin_audit_log_no_truncate
BEFORE TRUNCATE ON "admin_audit_log"
FOR STATEMENT EXECUTE FUNCTION prevent_admin_audit_log_mutation();

-- 3. RLS on every admin table, no anon/authenticated policies. Defense in
--    depth: the server still authorizes every read and write in application
--    code. Audit policies are separate SELECT and INSERT — never a misleading
--    FOR ALL, and no UPDATE/DELETE grants or policies at all.
ALTER TABLE "platform_admins" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "admin_session_activity" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "admin_audit_log" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "platform_admins" FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE "admin_session_activity" FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE "admin_audit_log" FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE ON TABLE "platform_admins" TO service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE "admin_session_activity" TO service_role;
GRANT SELECT, INSERT ON TABLE "admin_audit_log" TO service_role;

CREATE POLICY "Allow service_role select platform admins" ON "platform_admins" FOR SELECT TO service_role USING (true);
CREATE POLICY "Allow service_role insert platform admins" ON "platform_admins" FOR INSERT TO service_role WITH CHECK (true);
CREATE POLICY "Allow service_role update platform admins" ON "platform_admins" FOR UPDATE TO service_role USING (true) WITH CHECK (true);

CREATE POLICY "Allow service_role select admin session activity" ON "admin_session_activity" FOR SELECT TO service_role USING (true);
CREATE POLICY "Allow service_role insert admin session activity" ON "admin_session_activity" FOR INSERT TO service_role WITH CHECK (true);
CREATE POLICY "Allow service_role update admin session activity" ON "admin_session_activity" FOR UPDATE TO service_role USING (true) WITH CHECK (true);

CREATE POLICY "Allow service_role select admin audit log" ON "admin_audit_log" FOR SELECT TO service_role USING (true);
CREATE POLICY "Allow service_role insert admin audit log" ON "admin_audit_log" FOR INSERT TO service_role WITH CHECK (true);
