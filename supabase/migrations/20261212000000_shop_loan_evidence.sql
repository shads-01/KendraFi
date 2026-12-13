-- CreateTable
CREATE TABLE "shop_sales_histories" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "profile_id" UUID NOT NULL,
    "file_name" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "c_sub_bdt" DECIMAL(12,2) NOT NULL,
    "transfers" JSONB NOT NULL,
    "row_count" INTEGER NOT NULL,
    "first_date" DATE NOT NULL,
    "last_date" DATE NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shop_sales_histories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_documents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "profile_id" UUID NOT NULL,
    "file_name" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "reader" TEXT NOT NULL,
    "extraction" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoice_documents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "shop_sales_histories_profile_id_created_at_idx" ON "shop_sales_histories"("profile_id", "created_at");
CREATE INDEX "invoice_documents_profile_id_created_at_idx" ON "invoice_documents"("profile_id", "created_at");

-- AddForeignKey
ALTER TABLE "shop_sales_histories" ADD CONSTRAINT "shop_sales_histories_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "shop_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "invoice_documents" ADD CONSTRAINT "invoice_documents_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "shop_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- HAND-WRITTEN SECTION — value checks.
ALTER TABLE "shop_sales_histories" ADD CONSTRAINT "shop_sales_histories_c_sub_check" CHECK ("c_sub_bdt" >= 0);
ALTER TABLE "shop_sales_histories" ADD CONSTRAINT "shop_sales_histories_rows_check" CHECK ("row_count" > 0 AND "row_count" <= 20000);
ALTER TABLE "invoice_documents" ADD CONSTRAINT "invoice_documents_size_check" CHECK ("size_bytes" > 0 AND "size_bytes" <= 4194304);
ALTER TABLE "invoice_documents" ADD CONSTRAINT "invoice_documents_reader_check" CHECK ("reader" IN ('GEMINI_2_5_FLASH', 'MANUAL'));

-- Cash flows and invoices are private: deny-all for anon/authenticated (zero policies).
ALTER TABLE "shop_sales_histories" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "invoice_documents" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Allow service_role full access to shop sales histories" ON "shop_sales_histories" FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "Allow service_role full access to invoice documents" ON "invoice_documents" FOR ALL TO service_role USING (true) WITH CHECK (true);
