-- ==============================================================================
-- Migration: 20261128000000_kendra_serverless_ledger.sql
-- Project: KendraFi — Serverless Durable Ledger, MFS Replay Protection,
--          Appeal Governance & Distributed Rate Limiting
-- ==============================================================================
-- Additive migration (never alters LOCKED 20261015000000_kendra_zerotrust_schema.sql).
-- Eliminates volatile local-disk SQLite dependency in serverless deployments.
-- ==============================================================================

-- 1. Durable Facility Ledger Table (Single Source of Truth for Loan State)
CREATE TABLE IF NOT EXISTS facility_ledger (
    facility_id TEXT PRIMARY KEY,
    borrower_agent_id TEXT NOT NULL,
    supplier_wallet TEXT NOT NULL DEFAULT '',
    principal_bdt DOUBLE PRECISION NOT NULL CHECK (principal_bdt >= 0),
    gross_repayment_bdt DOUBLE PRECISION NOT NULL CHECK (gross_repayment_bdt >= 0),
    paid_bdt DOUBLE PRECISION NOT NULL DEFAULT 0.0 CHECK (paid_bdt >= 0),
    tenor_days INTEGER NOT NULL DEFAULT 30 CHECK (tenor_days > 0 AND tenor_days <= 180),
    installments_count INTEGER NOT NULL DEFAULT 0 CHECK (installments_count >= 0),
    status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'PARTIALLY_PAID', 'REPAID', 'BAILED_OUT', 'BLOCKED_ADVERSARIAL')),
    block_reason TEXT NOT NULL DEFAULT '',
    yield_distributed_bdt DOUBLE PRECISION NOT NULL DEFAULT 0.0 CHECK (yield_distributed_bdt >= 0),
    created_at DOUBLE PRECISION NOT NULL,
    updated_at DOUBLE PRECISION NOT NULL
);

CREATE INDEX IF NOT EXISTS facility_ledger_status_updated_idx
    ON facility_ledger (status, updated_at DESC);

-- 2. Cryptographic MFS Webhook Deduplication Ledger (Append-Only per provider:tx_id)
CREATE TABLE IF NOT EXISTS mfs_webhooks (
    dedupe_key TEXT PRIMARY KEY,
    provider TEXT NOT NULL CHECK (provider IN ('BKASH', 'NAGAD', 'ROCKET')),
    provider_tx_id TEXT NOT NULL,
    facility_id TEXT NOT NULL REFERENCES facility_ledger(facility_id) ON DELETE RESTRICT,
    borrower_agent_id TEXT NOT NULL,
    amount_bdt DOUBLE PRECISION NOT NULL CHECK (amount_bdt > 0),
    signature_digest TEXT NOT NULL,
    received_at DOUBLE PRECISION NOT NULL
);

CREATE INDEX IF NOT EXISTS mfs_webhooks_facility_idx
    ON mfs_webhooks (facility_id, received_at DESC);

-- 3. Shopkeeper Appeals & Non-Overridable Security Lock Records
CREATE TABLE IF NOT EXISTS merchant_appeals (
    appeal_id TEXT PRIMARY KEY,
    facility_id TEXT NOT NULL,
    borrower_agent_id TEXT NOT NULL,
    block_reason TEXT NOT NULL,
    appeal_reason TEXT NOT NULL,
    evidence_note TEXT NOT NULL,
    overridable INTEGER NOT NULL CHECK (overridable IN (0, 1)),
    status TEXT NOT NULL,
    endorsements INTEGER NOT NULL DEFAULT 0 CHECK (endorsements >= 0),
    reviewer_notes TEXT NOT NULL,
    created_at DOUBLE PRECISION NOT NULL,
    updated_at DOUBLE PRECISION NOT NULL
);

CREATE INDEX IF NOT EXISTS merchant_appeals_facility_idx
    ON merchant_appeals (facility_id, created_at DESC);

-- 4. Distinct Peer Guarantor Endorsements for 2-of-3 Second-Look Governance
CREATE TABLE IF NOT EXISTS merchant_appeal_endorsements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    appeal_id TEXT NOT NULL REFERENCES merchant_appeals(appeal_id) ON DELETE CASCADE,
    guarantor_agent_id TEXT NOT NULL,
    decision TEXT NOT NULL CHECK (decision IN ('ENDORSE', 'REJECT')),
    created_at DOUBLE PRECISION NOT NULL,
    CONSTRAINT uq_appeal_guarantor UNIQUE (appeal_id, guarantor_agent_id)
);

-- 5. Distributed Fixed-Window Rate Limit Store (Serverless-Safe)
CREATE TABLE IF NOT EXISTS api_rate_limits (
    scope_key TEXT PRIMARY KEY,
    window_start DOUBLE PRECISION NOT NULL,
    request_count INTEGER NOT NULL DEFAULT 0 CHECK (request_count >= 0)
);

-- ==============================================================================
-- ROW LEVEL SECURITY (ZERO-TRUST: service_role ONLY FOR MUTATIONS & PRIVATE TABLES)
-- ==============================================================================

ALTER TABLE facility_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE facility_ledger FORCE ROW LEVEL SECURITY;
ALTER TABLE mfs_webhooks ENABLE ROW LEVEL SECURITY;
ALTER TABLE mfs_webhooks FORCE ROW LEVEL SECURITY;
ALTER TABLE merchant_appeals ENABLE ROW LEVEL SECURITY;
ALTER TABLE merchant_appeals FORCE ROW LEVEL SECURITY;
ALTER TABLE merchant_appeal_endorsements ENABLE ROW LEVEL SECURITY;
ALTER TABLE merchant_appeal_endorsements FORCE ROW LEVEL SECURITY;
ALTER TABLE api_rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE api_rate_limits FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE facility_ledger FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE facility_ledger TO service_role;
REVOKE ALL ON TABLE mfs_webhooks FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE mfs_webhooks TO service_role;
REVOKE ALL ON TABLE merchant_appeals FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE merchant_appeals TO service_role;
REVOKE ALL ON TABLE merchant_appeal_endorsements FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE merchant_appeal_endorsements TO service_role;
REVOKE ALL ON TABLE api_rate_limits FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE api_rate_limits TO service_role;

DROP POLICY IF EXISTS "Allow service_role full access to facility_ledger" ON facility_ledger;
CREATE POLICY "Allow service_role full access to facility_ledger"
    ON facility_ledger FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow service_role full access to mfs_webhooks" ON mfs_webhooks;
CREATE POLICY "Allow service_role full access to mfs_webhooks"
    ON mfs_webhooks FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow service_role full access to merchant_appeals" ON merchant_appeals;
CREATE POLICY "Allow service_role full access to merchant_appeals"
    ON merchant_appeals FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow service_role full access to merchant_appeal_endorsements" ON merchant_appeal_endorsements;
CREATE POLICY "Allow service_role full access to merchant_appeal_endorsements"
    ON merchant_appeal_endorsements FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow service_role full access to api_rate_limits" ON api_rate_limits;
CREATE POLICY "Allow service_role full access to api_rate_limits"
    ON api_rate_limits FOR ALL TO service_role USING (true) WITH CHECK (true);

-- ==============================================================================
-- ATOMIC POSTGRESQL RPC FUNCTIONS FOR SERVERLESS EDGE/LAMBDA WORKERS
-- ==============================================================================

CREATE OR REPLACE FUNCTION register_facility_atomic(
    p_facility_id TEXT,
    p_borrower_agent_id TEXT,
    p_supplier_wallet TEXT,
    p_principal_bdt DOUBLE PRECISION,
    p_gross_repayment_bdt DOUBLE PRECISION,
    p_tenor_days INTEGER,
    p_status TEXT,
    p_block_reason TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_now DOUBLE PRECISION := EXTRACT(EPOCH FROM NOW());
    v_existing facility_ledger%ROWTYPE;
BEGIN
    SELECT * INTO v_existing
    FROM facility_ledger
    WHERE facility_id = p_facility_id
    FOR UPDATE;

    IF NOT FOUND THEN
        INSERT INTO facility_ledger (
            facility_id, borrower_agent_id, supplier_wallet, principal_bdt,
            gross_repayment_bdt, paid_bdt, tenor_days, installments_count,
            status, block_reason, yield_distributed_bdt, created_at, updated_at
        ) VALUES (
            p_facility_id, p_borrower_agent_id, COALESCE(p_supplier_wallet, ''),
            p_principal_bdt, p_gross_repayment_bdt, 0.0, p_tenor_days, 0,
            p_status, COALESCE(p_block_reason, ''), 0.0, v_now, v_now
        )
        RETURNING * INTO v_existing;

        RETURN jsonb_build_object('ok', true, 'ledger', to_jsonb(v_existing));
    END IF;

    -- Prevent mutation of closed, blocked, or partially-paid facilities
    IF v_existing.paid_bdt > 0 OR v_existing.status IN ('REPAID', 'BAILED_OUT') THEN
        RETURN jsonb_build_object('ok', false, 'error', 'FACILITY_ALREADY_SETTLED_OR_ACTIVE');
    END IF;

    IF v_existing.status = 'BLOCKED_ADVERSARIAL' AND p_status <> 'BLOCKED_ADVERSARIAL' THEN
        RETURN jsonb_build_object('ok', false, 'error', 'BLOCKED_FACILITY_CANNOT_REACTIVATE');
    END IF;

    IF p_status = 'BAILED_OUT' THEN
        UPDATE facility_ledger
        SET status = 'BAILED_OUT', block_reason = COALESCE(p_block_reason, block_reason), updated_at = v_now
        WHERE facility_id = p_facility_id
        RETURNING * INTO v_existing;
        RETURN jsonb_build_object('ok', true, 'ledger', to_jsonb(v_existing));
    END IF;

    IF v_existing.borrower_agent_id <> p_borrower_agent_id
       OR ABS(v_existing.principal_bdt - p_principal_bdt) > 0.01 THEN
        RETURN jsonb_build_object('ok', false, 'error', 'FACILITY_ID_COLLISION');
    END IF;

    RETURN jsonb_build_object('ok', true, 'ledger', to_jsonb(v_existing));
END;
$$;

CREATE OR REPLACE FUNCTION process_mfs_payment_atomic(
    p_provider TEXT,
    p_provider_tx_id TEXT,
    p_facility_id TEXT,
    p_borrower_agent_id TEXT,
    p_amount_bdt DOUBLE PRECISION,
    p_signature_digest TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_now DOUBLE PRECISION := EXTRACT(EPOCH FROM NOW());
    v_clean_provider TEXT := UPPER(BTRIM(p_provider));
    v_clean_tx TEXT := UPPER(BTRIM(p_provider_tx_id));
    v_dedupe_key TEXT := UPPER(BTRIM(p_provider)) || ':' || UPPER(BTRIM(p_provider_tx_id));
    v_fac facility_ledger%ROWTYPE;
    v_inserted_key TEXT;
    v_remaining DOUBLE PRECISION;
    v_new_paid DOUBLE PRECISION;
    v_new_status TEXT;
    v_total_yield DOUBLE PRECISION;
BEGIN
    -- 1. Lock authoritative facility row FIRST
    SELECT * INTO v_fac
    FROM facility_ledger
    WHERE facility_id = p_facility_id
    FOR UPDATE;

    -- 2. Check idempotent replay first if tx already recorded
    IF EXISTS (SELECT 1 FROM mfs_webhooks WHERE dedupe_key = v_dedupe_key) THEN
        IF FOUND THEN
            RETURN jsonb_build_object('inserted', false, 'ledger', to_jsonb(v_fac));
        END IF;
        RETURN jsonb_build_object('inserted', false, 'ledger', jsonb_build_object('facility_id', p_facility_id));
    END IF;

    IF v_fac.facility_id IS NULL THEN
        RETURN jsonb_build_object('error', 'FACILITY_NOT_FOUND', 'code', 404);
    END IF;

    IF v_fac.status IN ('BLOCKED_ADVERSARIAL', 'BAILED_OUT', 'REPAID') THEN
        RETURN jsonb_build_object('error', 'FACILITY_NOT_PAYABLE:' || v_fac.status, 'code', 409);
    END IF;

    IF UPPER(BTRIM(v_fac.borrower_agent_id)) <> UPPER(BTRIM(p_borrower_agent_id)) THEN
        RETURN jsonb_build_object('error', 'BORROWER_MISMATCH', 'code', 409);
    END IF;

    v_remaining := ROUND((v_fac.gross_repayment_bdt - v_fac.paid_bdt)::numeric, 2)::double precision;
    IF p_amount_bdt > v_remaining + 1.00 THEN
        RETURN jsonb_build_object('error', 'PAYMENT_EXCEEDS_REMAINING_BALANCE', 'code', 400);
    END IF;

    INSERT INTO mfs_webhooks (
        dedupe_key, provider, provider_tx_id, facility_id,
        borrower_agent_id, amount_bdt, signature_digest, received_at
    ) VALUES (
        v_dedupe_key, v_clean_provider, v_clean_tx, p_facility_id,
        p_borrower_agent_id, p_amount_bdt, p_signature_digest, v_now
    )
    ON CONFLICT (dedupe_key) DO NOTHING
    RETURNING dedupe_key INTO v_inserted_key;

    IF v_inserted_key IS NULL THEN
        RETURN jsonb_build_object('inserted', false, 'ledger', to_jsonb(v_fac));
    END IF;

    v_new_paid := ROUND((v_fac.paid_bdt + p_amount_bdt)::numeric, 2)::double precision;
    IF v_new_paid + 0.01 >= v_fac.gross_repayment_bdt THEN
        v_new_status := 'REPAID';
    ELSE
        v_new_status := 'PARTIALLY_PAID';
    END IF;
    v_total_yield := ROUND(((LEAST(v_new_paid, v_fac.gross_repayment_bdt) * 0.01 * v_fac.tenor_days) / 365.0)::numeric, 2)::double precision;

    UPDATE facility_ledger
    SET paid_bdt = v_new_paid,
        installments_count = installments_count + 1,
        status = v_new_status,
        yield_distributed_bdt = v_total_yield,
        updated_at = v_now
    WHERE facility_id = p_facility_id
    RETURNING * INTO v_fac;

    RETURN jsonb_build_object('inserted', true, 'ledger', to_jsonb(v_fac));
END;
$$;

CREATE OR REPLACE FUNCTION check_rate_limit_atomic(
    p_scope_key TEXT,
    p_limit INTEGER,
    p_window_seconds INTEGER
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_now DOUBLE PRECISION := EXTRACT(EPOCH FROM NOW());
    v_row api_rate_limits%ROWTYPE;
    v_retry_after INTEGER;
BEGIN
    SELECT * INTO v_row
    FROM api_rate_limits
    WHERE scope_key = p_scope_key
    FOR UPDATE;

    IF NOT FOUND OR (v_now - v_row.window_start) >= p_window_seconds THEN
        INSERT INTO api_rate_limits (scope_key, window_start, request_count)
        VALUES (p_scope_key, v_now, 1)
        ON CONFLICT (scope_key) DO UPDATE SET window_start = v_now, request_count = 1;
        RETURN jsonb_build_object('allowed', true, 'count', 1, 'retry_after', 0);
    END IF;

    IF v_row.request_count >= p_limit THEN
        v_retry_after := GREATEST(1, FLOOR(p_window_seconds - (v_now - v_row.window_start))::INTEGER);
        RETURN jsonb_build_object('allowed', false, 'count', v_row.request_count, 'retry_after', v_retry_after);
    END IF;

    UPDATE api_rate_limits
    SET request_count = request_count + 1
    WHERE scope_key = p_scope_key
    RETURNING request_count INTO v_row.request_count;

    RETURN jsonb_build_object('allowed', true, 'count', v_row.request_count, 'retry_after', 0);
END;
$$;

REVOKE ALL ON FUNCTION register_facility_atomic(TEXT, TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, INTEGER, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION register_facility_atomic(TEXT, TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, INTEGER, TEXT, TEXT) TO service_role;

REVOKE ALL ON FUNCTION process_mfs_payment_atomic(TEXT, TEXT, TEXT, TEXT, DOUBLE PRECISION, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION process_mfs_payment_atomic(TEXT, TEXT, TEXT, TEXT, DOUBLE PRECISION, TEXT) TO service_role;

REVOKE ALL ON FUNCTION check_rate_limit_atomic(TEXT, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION check_rate_limit_atomic(TEXT, INTEGER, INTEGER) TO service_role;
