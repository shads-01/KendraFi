-- Contract pack v1.1 durable facility state (interface-v1.json#DurableState) for the Supabase backend.
-- Mirrors api/core/persistence.py (SQLite): chain evidence columns, v1.1 statuses, off-chain MFS credit
-- that never marks REPAID or distributes yield, and the v1.1 appeal guard.
-- BAILED_OUT and PARTIALLY_PAID stay readable for legacy rows only; no v1.1 path writes them.

ALTER TABLE public.facility_ledger ADD COLUMN IF NOT EXISTS chain_operation TEXT NOT NULL DEFAULT '';
ALTER TABLE public.facility_ledger ADD COLUMN IF NOT EXISTS chain_tx_json TEXT NOT NULL DEFAULT '';
ALTER TABLE public.facility_ledger ADD COLUMN IF NOT EXISTS terms_json TEXT NOT NULL DEFAULT '';

ALTER TABLE public.facility_ledger DROP CONSTRAINT IF EXISTS facility_ledger_status_check;
ALTER TABLE public.facility_ledger ADD CONSTRAINT facility_ledger_status_check
    CHECK (status IN ('DRAFT', 'NEGOTIATING', 'READY_FOR_CHAIN', 'CHAIN_SETTLEMENT_PENDING', 'CHAIN_SETTLEMENT_FAILED', 'ACTIVE', 'OFFCHAIN_PAID', 'REPAID', 'DEFAULTED', 'GRACE_EXTENDED', 'BAILED_OUT', 'BLOCKED_ADVERSARIAL', 'SYBIL_WASH_COLLUSION_HOLD', 'INSUFFICIENT_EVIDENCE', 'NO_DEAL', 'PARTIALLY_PAID'));

CREATE OR REPLACE FUNCTION public.process_mfs_payment_atomic(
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

    -- v1.1: only a live facility accepts off-chain MFS receipts (persistence.MFS_PAYABLE_STATUSES).
    IF v_fac.status NOT IN ('ACTIVE', 'GRACE_EXTENDED') THEN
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
        -- Off-chain credit only: REPAID needs confirmed chain evidence (chain_gateway).
        v_new_status := 'OFFCHAIN_PAID';
    ELSE
        v_new_status := v_fac.status;
    END IF;

    UPDATE facility_ledger
    SET paid_bdt = v_new_paid,
        installments_count = installments_count + 1,
        status = v_new_status,
        updated_at = v_now
    WHERE facility_id = p_facility_id
    RETURNING * INTO v_fac;

    RETURN jsonb_build_object('inserted', true, 'ledger', to_jsonb(v_fac));
END;
$$;

CREATE OR REPLACE FUNCTION public.create_or_update_appeal_atomic(
    p_facility_id TEXT,
    p_borrower_agent_id TEXT,
    p_block_reason TEXT,
    p_appeal_reason TEXT,
    p_evidence_note TEXT,
    p_simulate_peer_vote BOOLEAN DEFAULT FALSE,
    p_is_production BOOLEAN DEFAULT TRUE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_now DOUBLE PRECISION := EXTRACT(EPOCH FROM NOW());
    v_fac public.facility_ledger%ROWTYPE;
    v_fac_found BOOLEAN := FALSE;
    v_auth_reason TEXT;
    v_reason_upper TEXT;
    v_is_sec BOOLEAN := FALSE;
    v_overridable INTEGER := 1;
    v_status TEXT := 'PENDING_PEER_REVIEW';
    v_endorsements INTEGER := 1;
    v_notes TEXT;
    v_appeal_id TEXT := 'APL-' || UPPER(SUBSTR(REPLACE(gen_random_uuid()::TEXT, '-', ''), 1, 8));
BEGIN
    IF p_simulate_peer_vote AND p_is_production THEN
        RETURN jsonb_build_object(
            'error', 'SIMULATION_NOT_ALLOWED_IN_PRODUCTION',
            'code', 403
        );
    END IF;

    SELECT * INTO v_fac
    FROM public.facility_ledger
    WHERE facility_id = p_facility_id
    FOR UPDATE;
    v_fac_found := FOUND;

    IF v_fac_found THEN
        IF v_fac.status IN ('ACTIVE', 'GRACE_EXTENDED', 'OFFCHAIN_PAID', 'REPAID', 'CHAIN_SETTLEMENT_PENDING') THEN
            RETURN jsonb_build_object(
                'error', 'FACILITY_NOT_HELD_OR_BLOCKED',
                'code', 409
            );
        END IF;
        v_auth_reason := COALESCE(NULLIF(BTRIM(v_fac.block_reason), ''), BTRIM(p_block_reason));
    ELSE
        IF p_is_production THEN
            RETURN jsonb_build_object(
                'error', 'FACILITY_NOT_FOUND',
                'code', 404
            );
        END IF;
        v_auth_reason := BTRIM(p_block_reason);
    END IF;

    v_reason_upper := UPPER(COALESCE(v_auth_reason, ''));
    v_is_sec := (
        v_reason_upper LIKE '%PROMPT_INJECTION%'
        OR v_reason_upper LIKE '%INJECTION%'
        OR v_reason_upper LIKE '%X402%'
        OR v_reason_upper LIKE '%UNVERIFIED_SUPPLIER%'
        OR v_reason_upper LIKE '%0XDEAD%'
        OR v_reason_upper LIKE '%CRYPTO_RANGE_PROOF_INVALID%'
        OR v_reason_upper LIKE '%SYBIL%'
        OR v_reason_upper LIKE '%CIRCULAR_WASH%'
    );

    IF v_is_sec THEN
        v_overridable := 0;
        v_status := 'NON_OVERRIDABLE_SECURITY_LOCK';
        v_endorsements := 0;
        v_notes := 'Blocked by immutable Zero-Trust security policy (prompt injection, circular wash, invalid ZK proof, or unverified counterparty wallet). Peer agents cannot override security quarantines.';
    ELSIF p_simulate_peer_vote THEN
        v_overridable := 1;
        v_status := 'PEER_SECOND_LOOK_APPROVED';
        v_endorsements := 2;
        v_notes := '2 of 3 backing shops (AGT-04 Nasrin Pharmacy, AGT-02 Fatema Textiles) reviewed supplementary khata records and endorsed a conditional seasonal restock exception (<= 25,000 BDT).';
    ELSE
        v_overridable := 1;
        v_status := 'PENDING_PEER_REVIEW';
        v_endorsements := 1;
        v_notes := 'Routed to backing Kendra syndicate members for manual 2-of-3 peer second-look verification.';
    END IF;

    INSERT INTO public.merchant_appeals (
        appeal_id, facility_id, borrower_agent_id, block_reason,
        appeal_reason, evidence_note, overridable, status,
        endorsements, reviewer_notes, created_at, updated_at
    ) VALUES (
        v_appeal_id, p_facility_id, p_borrower_agent_id, v_auth_reason,
        p_appeal_reason, p_evidence_note, v_overridable, v_status,
        v_endorsements, v_notes, v_now, v_now
    );

    RETURN jsonb_build_object(
        'ok', true,
        'appeal', jsonb_build_object(
            'appeal_id', v_appeal_id,
            'facility_id', p_facility_id,
            'borrower_agent_id', p_borrower_agent_id,
            'block_reason', v_auth_reason,
            'appeal_reason', p_appeal_reason,
            'evidence_note', p_evidence_note,
            'overridable', (v_overridable = 1),
            'status', v_status,
            'endorsements', v_endorsements,
            'required_endorsements', 2,
            'reviewer_notes', v_notes,
            'created_at', v_now
        )
    );
END;
$$;

REVOKE ALL ON FUNCTION public.process_mfs_payment_atomic(TEXT, TEXT, TEXT, TEXT, DOUBLE PRECISION, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_mfs_payment_atomic(TEXT, TEXT, TEXT, TEXT, DOUBLE PRECISION, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.create_or_update_appeal_atomic(TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_or_update_appeal_atomic(TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, BOOLEAN) TO service_role;
