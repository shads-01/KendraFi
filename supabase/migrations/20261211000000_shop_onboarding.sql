-- Shop-owner onboarding (KYB) at sign-up: profile + identity/registration documents.
-- Additive only. Hand-written to match `prisma migrate diff` output for the two new models,
-- plus CHECK constraints and deny-all RLS (Prisma cannot model either).

-- CreateTable
CREATE TABLE "shop_profiles" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "full_name" TEXT NOT NULL,
    "date_of_birth" DATE NOT NULL,
    "shop_name" TEXT NOT NULL,
    "community" TEXT NOT NULL,
    "shop_address" TEXT NOT NULL,
    "mfs_number" TEXT NOT NULL,
    "nid_number" TEXT NOT NULL,
    "trade_licence_number" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING_REVIEW',
    "review_note" TEXT,
    "reviewed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shop_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kyb_documents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "profile_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "kyb_documents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "shop_profiles_organization_id_key" ON "shop_profiles"("organization_id");
CREATE UNIQUE INDEX "shop_profiles_user_id_key" ON "shop_profiles"("user_id");
CREATE UNIQUE INDEX "shop_profiles_nid_number_key" ON "shop_profiles"("nid_number");
CREATE UNIQUE INDEX "kyb_documents_profile_id_kind_key" ON "kyb_documents"("profile_id", "kind");

-- AddForeignKey
ALTER TABLE "shop_profiles" ADD CONSTRAINT "shop_profiles_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "shop_profiles" ADD CONSTRAINT "shop_profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "kyb_documents" ADD CONSTRAINT "kyb_documents_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "shop_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- HAND-WRITTEN SECTION — value checks.
ALTER TABLE "shop_profiles" ADD CONSTRAINT "shop_profiles_status_check" CHECK ("status" IN ('PENDING_REVIEW', 'APPROVED', 'REJECTED'));
ALTER TABLE "shop_profiles" ADD CONSTRAINT "shop_profiles_community_check" CHECK ("community" IN ('KARWAN_BAZAR'));
ALTER TABLE "kyb_documents" ADD CONSTRAINT "kyb_documents_kind_check" CHECK ("kind" IN ('TRADE_LICENCE', 'NID_FRONT', 'NID_BACK'));
ALTER TABLE "kyb_documents" ADD CONSTRAINT "kyb_documents_size_check" CHECK ("size_bytes" > 0 AND "size_bytes" <= 5242880);

-- Identity documents and NID numbers are private: deny-all for anon/authenticated
-- (zero policies); only service_role and the server's own DB role read them.
ALTER TABLE "shop_profiles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "kyb_documents" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Allow service_role full access to shop profiles" ON "shop_profiles" FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "Allow service_role full access to kyb documents" ON "kyb_documents" FOR ALL TO service_role USING (true) WITH CHECK (true);
