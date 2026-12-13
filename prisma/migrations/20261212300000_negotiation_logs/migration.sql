-- The agents' round-by-round bidding log behind each of a shop's loan requests, as the risk engine returned it.

-- CreateTable
CREATE TABLE "negotiation_logs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "profile_id" UUID NOT NULL,
    "facility_id" TEXT NOT NULL,
    "borrower_agent_id" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "principal_bdt" DECIMAL(12,2) NOT NULL,
    "tenor_days" INTEGER,
    "supplier_name" TEXT,
    "cnp_log" JSONB NOT NULL,
    "peer_votes" JSONB NOT NULL,
    "signer_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "negotiation_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "negotiation_logs_facility_id_key" ON "negotiation_logs"("facility_id");
CREATE INDEX "negotiation_logs_profile_id_created_at_idx" ON "negotiation_logs"("profile_id", "created_at");

-- AddForeignKey
ALTER TABLE "negotiation_logs" ADD CONSTRAINT "negotiation_logs_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "shop_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- HAND-WRITTEN SECTION — value checks.
ALTER TABLE "negotiation_logs" ADD CONSTRAINT "negotiation_logs_log_is_array_check" CHECK (jsonb_typeof("cnp_log") = 'array' AND jsonb_typeof("peer_votes") = 'array');
ALTER TABLE "negotiation_logs" ADD CONSTRAINT "negotiation_logs_signer_count_check" CHECK ("signer_count" >= 0);

-- Private to the shop, served only through the BFF: deny-all for anon/authenticated (zero policies).
ALTER TABLE "negotiation_logs" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Allow service_role full access to negotiation logs" ON "negotiation_logs" FOR ALL TO service_role USING (true) WITH CHECK (true);
