-- Supporting documents a shop attaches to a loan request (trade licence, past receipts, …).

-- CreateTable
CREATE TABLE "request_documents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "profile_id" UUID NOT NULL,
    "file_name" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "request_documents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "request_documents_profile_id_created_at_idx" ON "request_documents"("profile_id", "created_at");

-- AddForeignKey
ALTER TABLE "request_documents" ADD CONSTRAINT "request_documents_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "shop_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- HAND-WRITTEN SECTION — value checks.
ALTER TABLE "request_documents" ADD CONSTRAINT "request_documents_size_check" CHECK ("size_bytes" > 0 AND "size_bytes" <= 4194304);
ALTER TABLE "request_documents" ADD CONSTRAINT "request_documents_mime_check" CHECK ("mime_type" IN ('image/jpeg', 'image/png', 'application/pdf'));

-- Private like invoices: deny-all for anon/authenticated (zero policies).
ALTER TABLE "request_documents" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Allow service_role full access to request documents" ON "request_documents" FOR ALL TO service_role USING (true) WITH CHECK (true);
