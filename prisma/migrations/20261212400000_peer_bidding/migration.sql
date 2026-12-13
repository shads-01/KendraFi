-- ADR-0008: neighbour shops bid (share % + rate %) on a shop's loan request. Off-chain only.

-- AlterTable
ALTER TABLE "guarantee_requests" ADD COLUMN     "loan_request_id" UUID;

-- CreateTable
CREATE TABLE "loan_requests" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "borrower_profile_id" UUID NOT NULL,
    "amount_bdt" DECIMAL(12,2) NOT NULL,
    "tenor_days" INTEGER NOT NULL,
    "purpose" TEXT NOT NULL,
    "invoice_id" UUID NOT NULL,
    "supplier_id" TEXT NOT NULL,
    "document_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "status" TEXT NOT NULL DEFAULT 'INVITING',
    "total_rate_bps" INTEGER NOT NULL,
    "rate_band" TEXT NOT NULL,
    "rate_reasons" JSONB NOT NULL,
    "rate_dscr" DECIMAL(10,4),
    "rate_engine_version" TEXT NOT NULL,
    "rate_inputs_hash" TEXT NOT NULL,
    "round" INTEGER NOT NULL DEFAULT 0,
    "round_deadline" TIMESTAMP(3),
    "cleared_rate_bps" INTEGER,
    "clearing" JSONB,
    "terms_hash" TEXT,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "loan_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "guarantee_bids" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "loan_request_id" UUID NOT NULL,
    "guarantor_profile_id" UUID NOT NULL,
    "round" INTEGER NOT NULL,
    "share_bps" INTEGER NOT NULL,
    "rate_bps" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "guarantee_bids_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bid_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "loan_request_id" UUID NOT NULL,
    "round" INTEGER NOT NULL,
    "actor_profile_id" UUID,
    "actor_kind" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bid_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loan_consents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "loan_request_id" UUID NOT NULL,
    "profile_id" UUID NOT NULL,
    "role" TEXT NOT NULL,
    "terms_hash" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "loan_consents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loan_request_views" (
    "loan_request_id" UUID NOT NULL,
    "profile_id" UUID NOT NULL,
    "view_count" INTEGER NOT NULL DEFAULT 1,
    "first_viewed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_viewed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "loan_request_views_pkey" PRIMARY KEY ("loan_request_id","profile_id")
);

-- CreateIndex
CREATE INDEX "loan_requests_borrower_profile_id_created_at_idx" ON "loan_requests"("borrower_profile_id", "created_at");

-- CreateIndex
CREATE INDEX "loan_requests_status_round_deadline_idx" ON "loan_requests"("status", "round_deadline");

-- CreateIndex
CREATE INDEX "guarantee_bids_loan_request_id_round_idx" ON "guarantee_bids"("loan_request_id", "round");

-- CreateIndex
CREATE INDEX "bid_events_loan_request_id_created_at_idx" ON "bid_events"("loan_request_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "loan_consents_loan_request_id_profile_id_key" ON "loan_consents"("loan_request_id", "profile_id");

-- CreateIndex
CREATE INDEX "guarantee_requests_loan_request_id_idx" ON "guarantee_requests"("loan_request_id");

-- AddForeignKey
ALTER TABLE "guarantee_requests" ADD CONSTRAINT "guarantee_requests_loan_request_id_fkey" FOREIGN KEY ("loan_request_id") REFERENCES "loan_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_requests" ADD CONSTRAINT "loan_requests_borrower_profile_id_fkey" FOREIGN KEY ("borrower_profile_id") REFERENCES "shop_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "guarantee_bids" ADD CONSTRAINT "guarantee_bids_loan_request_id_fkey" FOREIGN KEY ("loan_request_id") REFERENCES "loan_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "guarantee_bids" ADD CONSTRAINT "guarantee_bids_guarantor_profile_id_fkey" FOREIGN KEY ("guarantor_profile_id") REFERENCES "shop_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bid_events" ADD CONSTRAINT "bid_events_loan_request_id_fkey" FOREIGN KEY ("loan_request_id") REFERENCES "loan_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_consents" ADD CONSTRAINT "loan_consents_loan_request_id_fkey" FOREIGN KEY ("loan_request_id") REFERENCES "loan_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_consents" ADD CONSTRAINT "loan_consents_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "shop_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_request_views" ADD CONSTRAINT "loan_request_views_loan_request_id_fkey" FOREIGN KEY ("loan_request_id") REFERENCES "loan_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_request_views" ADD CONSTRAINT "loan_request_views_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "shop_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- HAND-WRITTEN SECTION — value checks (rate-table-v1.2 bounds are re-checked by the engine and the BFF).
ALTER TABLE "loan_requests" ADD CONSTRAINT "loan_requests_status_check" CHECK ("status" IN ('INVITING', 'BIDDING', 'LOCKED', 'AGREED', 'NO_DEAL', 'CANCELLED', 'EXPIRED'));
ALTER TABLE "loan_requests" ADD CONSTRAINT "loan_requests_amount_check" CHECK ("amount_bdt" >= 1000 AND "amount_bdt" <= 500000);
ALTER TABLE "loan_requests" ADD CONSTRAINT "loan_requests_tenor_check" CHECK ("tenor_days" BETWEEN 7 AND 90);
ALTER TABLE "loan_requests" ADD CONSTRAINT "loan_requests_purpose_check" CHECK (char_length("purpose") BETWEEN 5 AND 300);
ALTER TABLE "loan_requests" ADD CONSTRAINT "loan_requests_rate_check" CHECK ("total_rate_bps" BETWEEN 0 AND 10000 AND ("cleared_rate_bps" IS NULL OR "cleared_rate_bps" BETWEEN 0 AND 10000));
ALTER TABLE "loan_requests" ADD CONSTRAINT "loan_requests_round_check" CHECK ("round" BETWEEN 0 AND 3);
ALTER TABLE "loan_requests" ADD CONSTRAINT "loan_requests_documents_check" CHECK (cardinality("document_ids") <= 5);
ALTER TABLE "guarantee_bids" ADD CONSTRAINT "guarantee_bids_status_check" CHECK ("status" IN ('ACTIVE', 'SUPERSEDED', 'WITHDRAWN', 'ACCEPTED', 'REJECTED'));
ALTER TABLE "guarantee_bids" ADD CONSTRAINT "guarantee_bids_share_check" CHECK ("share_bps" BETWEEN 1 AND 10000);
ALTER TABLE "guarantee_bids" ADD CONSTRAINT "guarantee_bids_rate_check" CHECK ("rate_bps" BETWEEN 0 AND 10000);
ALTER TABLE "guarantee_bids" ADD CONSTRAINT "guarantee_bids_round_check" CHECK ("round" BETWEEN 1 AND 3);
ALTER TABLE "bid_events" ADD CONSTRAINT "bid_events_actor_kind_check" CHECK ("actor_kind" IN ('SHOP', 'RATE_ENGINE', 'CLEARING', 'SYSTEM'));
ALTER TABLE "loan_consents" ADD CONSTRAINT "loan_consents_role_check" CHECK ("role" IN ('BORROWER', 'GUARANTOR'));
-- One live bid per guarantor per round: an edit supersedes the old row in the same transaction.
CREATE UNIQUE INDEX "guarantee_bids_one_active_per_round" ON "guarantee_bids"("loan_request_id", "guarantor_profile_id", "round") WHERE "status" = 'ACTIVE';
-- The bidding log is append-only.
CREATE OR REPLACE FUNCTION "bid_events_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'bid_events is append-only';
END;
$$;
CREATE TRIGGER "bid_events_no_update" BEFORE UPDATE OR DELETE ON "bid_events" FOR EACH ROW EXECUTE FUNCTION "bid_events_append_only"();

-- Private to the borrower and its group, served only through the BFF: deny-all for anon/authenticated.
ALTER TABLE "loan_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "guarantee_bids" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "bid_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "loan_consents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "loan_request_views" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Allow service_role full access to loan requests" ON "loan_requests" FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "Allow service_role full access to guarantee bids" ON "guarantee_bids" FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "Allow service_role full access to bid events" ON "bid_events" FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "Allow service_role full access to loan consents" ON "loan_consents" FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "Allow service_role full access to loan request views" ON "loan_request_views" FOR ALL TO service_role USING (true) WITH CHECK (true);
