-- Serverless durable facility ledger, MFS webhook idempotency, appeals & rate limiting.
-- Additive migration matching supabase/migrations/20261128000000_kendra_serverless_ledger.sql.

CREATE TABLE "facility_ledger" (
    "facility_id" TEXT NOT NULL,
    "borrower_agent_id" TEXT NOT NULL,
    "supplier_wallet" TEXT NOT NULL DEFAULT '',
    "principal_bdt" DOUBLE PRECISION NOT NULL,
    "gross_repayment_bdt" DOUBLE PRECISION NOT NULL,
    "paid_bdt" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "tenor_days" INTEGER NOT NULL DEFAULT 30,
    "installments_count" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL,
    "block_reason" TEXT NOT NULL DEFAULT '',
    "yield_distributed_bdt" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "created_at" DOUBLE PRECISION NOT NULL,
    "updated_at" DOUBLE PRECISION NOT NULL,

    CONSTRAINT "facility_ledger_pkey" PRIMARY KEY ("facility_id")
);

CREATE TABLE "mfs_webhooks" (
    "dedupe_key" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "provider_tx_id" TEXT NOT NULL,
    "facility_id" TEXT NOT NULL,
    "borrower_agent_id" TEXT NOT NULL,
    "amount_bdt" DOUBLE PRECISION NOT NULL,
    "signature_digest" TEXT NOT NULL,
    "received_at" DOUBLE PRECISION NOT NULL,

    CONSTRAINT "mfs_webhooks_pkey" PRIMARY KEY ("dedupe_key")
);

CREATE TABLE "merchant_appeals" (
    "appeal_id" TEXT NOT NULL,
    "facility_id" TEXT NOT NULL,
    "borrower_agent_id" TEXT NOT NULL,
    "block_reason" TEXT NOT NULL,
    "appeal_reason" TEXT NOT NULL,
    "evidence_note" TEXT NOT NULL,
    "overridable" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "endorsements" INTEGER NOT NULL DEFAULT 0,
    "reviewer_notes" TEXT NOT NULL,
    "created_at" DOUBLE PRECISION NOT NULL,
    "updated_at" DOUBLE PRECISION NOT NULL,

    CONSTRAINT "merchant_appeals_pkey" PRIMARY KEY ("appeal_id")
);

CREATE TABLE "merchant_appeal_endorsements" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "appeal_id" TEXT NOT NULL,
    "guarantor_agent_id" TEXT NOT NULL,
    "decision" TEXT NOT NULL,
    "created_at" DOUBLE PRECISION NOT NULL,

    CONSTRAINT "merchant_appeal_endorsements_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "api_rate_limits" (
    "scope_key" TEXT NOT NULL,
    "window_start" DOUBLE PRECISION NOT NULL,
    "request_count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "api_rate_limits_pkey" PRIMARY KEY ("scope_key")
);

CREATE INDEX "facility_ledger_status_updated_at_idx" ON "facility_ledger"("status", "updated_at");
CREATE INDEX "mfs_webhooks_facility_id_idx" ON "mfs_webhooks"("facility_id");
CREATE INDEX "merchant_appeals_facility_id_created_at_idx" ON "merchant_appeals"("facility_id", "created_at");
CREATE UNIQUE INDEX "uq_appeal_guarantor" ON "merchant_appeal_endorsements"("appeal_id", "guarantor_agent_id");

ALTER TABLE "mfs_webhooks" ADD CONSTRAINT "mfs_webhooks_facility_id_fkey"
    FOREIGN KEY ("facility_id") REFERENCES "facility_ledger"("facility_id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "merchant_appeal_endorsements" ADD CONSTRAINT "merchant_appeal_endorsements_appeal_id_fkey"
    FOREIGN KEY ("appeal_id") REFERENCES "merchant_appeals"("appeal_id") ON DELETE CASCADE ON UPDATE CASCADE;
