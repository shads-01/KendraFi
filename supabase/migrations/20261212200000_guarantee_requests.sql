-- A shop asks a neighbour shop in its community to stand guarantee for a loan it is requesting.

-- CreateTable
CREATE TABLE "guarantee_requests" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "borrower_profile_id" UUID NOT NULL,
    "guarantor_profile_id" UUID NOT NULL,
    "amount_bdt" DECIMAL(12,2) NOT NULL,
    "tenor_days" INTEGER NOT NULL,
    "message" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "response_note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "responded_at" TIMESTAMP(3),

    CONSTRAINT "guarantee_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "guarantee_requests_borrower_profile_id_created_at_idx" ON "guarantee_requests"("borrower_profile_id", "created_at");
CREATE INDEX "guarantee_requests_guarantor_profile_id_created_at_idx" ON "guarantee_requests"("guarantor_profile_id", "created_at");

-- AddForeignKey
ALTER TABLE "guarantee_requests" ADD CONSTRAINT "guarantee_requests_borrower_profile_id_fkey" FOREIGN KEY ("borrower_profile_id") REFERENCES "shop_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "guarantee_requests" ADD CONSTRAINT "guarantee_requests_guarantor_profile_id_fkey" FOREIGN KEY ("guarantor_profile_id") REFERENCES "shop_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- HAND-WRITTEN SECTION — value checks.
ALTER TABLE "guarantee_requests" ADD CONSTRAINT "guarantee_requests_not_self_check" CHECK ("borrower_profile_id" <> "guarantor_profile_id");
ALTER TABLE "guarantee_requests" ADD CONSTRAINT "guarantee_requests_status_check" CHECK ("status" IN ('PENDING', 'ACCEPTED', 'DECLINED', 'CANCELLED'));
ALTER TABLE "guarantee_requests" ADD CONSTRAINT "guarantee_requests_amount_check" CHECK ("amount_bdt" >= 1000 AND "amount_bdt" <= 500000);
ALTER TABLE "guarantee_requests" ADD CONSTRAINT "guarantee_requests_tenor_check" CHECK ("tenor_days" BETWEEN 7 AND 90);
ALTER TABLE "guarantee_requests" ADD CONSTRAINT "guarantee_requests_message_check" CHECK (char_length("message") BETWEEN 5 AND 300);
ALTER TABLE "guarantee_requests" ADD CONSTRAINT "guarantee_requests_note_check" CHECK ("response_note" IS NULL OR char_length("response_note") <= 300);
-- One open request per pair: asking again waits until the last one is answered or cancelled.
CREATE UNIQUE INDEX "guarantee_requests_one_pending_per_pair" ON "guarantee_requests"("borrower_profile_id", "guarantor_profile_id") WHERE "status" = 'PENDING';

-- Private between the two shops, served only through the BFF: deny-all for anon/authenticated (zero policies).
ALTER TABLE "guarantee_requests" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Allow service_role full access to guarantee requests" ON "guarantee_requests" FOR ALL TO service_role USING (true) WITH CHECK (true);
