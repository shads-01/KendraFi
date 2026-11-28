-- ==============================================================================
-- Migration: 20261128010000_rpc_least_privilege_hardening.sql
-- Project: KendraFi — Database SECURITY DEFINER & RLS Least-Privilege Hardening
-- ==============================================================================
-- Hardens ALL privileged SECURITY DEFINER RPCs and sensitive operational tables:
-- 1. Adds atomic appeal governance RPCs (create_or_update_appeal_atomic, endorse_appeal_atomic).
-- 2. Sets immutable `SET search_path = public, pg_temp` on every SECURITY DEFINER
--    function (including legacy get_and_increment_nonce & raise_immutability_exception).
-- 3. Explicitly executes REVOKE ALL ... FROM PUBLIC, anon, authenticated and
--    GRANT EXECUTE ... TO service_role on every SECURITY DEFINER function.
-- 4. Forces RLS (ALTER TABLE ... FORCE ROW LEVEL SECURITY) and revokes default
--    table privileges from PUBLIC/anon/authenticated on sensitive tables.
-- ==============================================================================

-- 1. Atomic Shopkeeper Appeal & Authoritative Block-Reason Governance RPC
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
        IF v_fac.status IN ('ACTIVE', 'PARTIALLY_PAID', 'REPAID', 'BAILED_OUT') THEN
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

-- 2. Atomic Peer Guarantor 2-of-3 Appeal Endorsement RPC
CREATE OR REPLACE FUNCTION public.endorse_appeal_atomic(
    p_appeal_id TEXT,
    p_guarantor_agent_id TEXT,
    p_decision TEXT DEFAULT 'ENDORSE'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_now DOUBLE PRECISION := EXTRACT(EPOCH FROM NOW());
    v_clean_g TEXT := UPPER(BTRIM(p_guarantor_agent_id));
    v_clean_d TEXT := UPPER(BTRIM(p_decision));
    v_apl public.merchant_appeals%ROWTYPE;
    v_borrower TEXT;
    v_endorse_cnt INTEGER := 0;
    v_reject_cnt INTEGER := 0;
    v_new_status TEXT;
    v_notes TEXT;
    v_total_disp INTEGER;
BEGIN
    SELECT * INTO v_apl
    FROM public.merchant_appeals
    WHERE appeal_id = p_appeal_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('error', 'APPEAL_NOT_FOUND', 'code', 404);
    END IF;

    IF v_apl.overridable = 0 OR v_apl.status = 'NON_OVERRIDABLE_SECURITY_LOCK' THEN
        RETURN jsonb_build_object('error', 'NON_OVERRIDABLE_SECURITY_LOCK', 'code', 409);
    END IF;

    v_borrower := UPPER(BTRIM(v_apl.borrower_agent_id));
    IF v_clean_g = v_borrower THEN
        RETURN jsonb_build_object('error', 'BORROWER_CANNOT_SELF_ENDORSE', 'code', 409);
    END IF;

    IF v_clean_g NOT IN ('AGT-02', 'AGT-03', 'AGT-04', 'AGT-05') THEN
        RETURN jsonb_build_object('error', 'INVALID_GUARANTOR', 'code', 400);
    END IF;

    IF v_clean_d NOT IN ('ENDORSE', 'REJECT') THEN
        RETURN jsonb_build_object('error', 'INVALID_DECISION', 'code', 400);
    END IF;

    BEGIN
        INSERT INTO public.merchant_appeal_endorsements (
            id, appeal_id, guarantor_agent_id, decision, created_at
        ) VALUES (
            gen_random_uuid(), p_appeal_id, v_clean_g, v_clean_d, v_now
        );
    EXCEPTION WHEN unique_violation THEN
        RETURN jsonb_build_object('error', 'DUPLICATE_ENDORSEMENT', 'code', 409);
    END;

    SELECT
        COUNT(*) FILTER (WHERE decision = 'ENDORSE'),
        COUNT(*) FILTER (WHERE decision = 'REJECT')
    INTO v_endorse_cnt, v_reject_cnt
    FROM public.merchant_appeal_endorsements
    WHERE appeal_id = p_appeal_id;

    IF v_reject_cnt >= 2 THEN
        v_new_status := 'PEER_SECOND_LOOK_REJECTED';
        v_notes := 'Rejected by ' || v_reject_cnt || ' peer guarantors.';
    ELSIF v_endorse_cnt >= 2 THEN
        v_new_status := 'PEER_SECOND_LOOK_APPROVED';
        v_notes := 'Approved by ' || v_endorse_cnt || ' distinct backing guarantors.';
    ELSE
        v_new_status := 'PENDING_PEER_REVIEW';
        v_notes := 'Recorded endorsement (' || v_endorse_cnt || '/2 peer guarantors completed).';
    END IF;

    v_total_disp := CASE WHEN v_endorse_cnt < 2 THEN 1 + v_endorse_cnt ELSE GREATEST(2, v_endorse_cnt) END;

    UPDATE public.merchant_appeals
    SET status = v_new_status,
        endorsements = v_total_disp,
        reviewer_notes = v_notes,
        updated_at = v_now
    WHERE appeal_id = p_appeal_id;

    RETURN jsonb_build_object(
        'ok', true,
        'appeal', jsonb_build_object(
            'appeal_id', p_appeal_id,
            'facility_id', v_apl.facility_id,
            'borrower_agent_id', v_borrower,
            'block_reason', v_apl.block_reason,
            'overridable', true,
            'status', v_new_status,
            'endorsements', v_total_disp,
            'peer_guarantor_endorsements', v_endorse_cnt,
            'required_endorsements', 2,
            'reviewer_notes', v_notes
        )
    );
END;
$$;

-- 3. Harden search_path on ALL SECURITY DEFINER functions (including legacy 20261015000000 functions)
ALTER FUNCTION public.register_facility_atomic(TEXT, TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, INTEGER, TEXT, TEXT)
    SET search_path = public, pg_temp;
ALTER FUNCTION public.process_mfs_payment_atomic(TEXT, TEXT, TEXT, TEXT, DOUBLE PRECISION, TEXT)
    SET search_path = public, pg_temp;
ALTER FUNCTION public.check_rate_limit_atomic(TEXT, INTEGER, INTEGER)
    SET search_path = public, pg_temp;
ALTER FUNCTION public.get_and_increment_nonce(TEXT)
    SET search_path = public, pg_temp;
ALTER FUNCTION public.raise_immutability_exception()
    SET search_path = public, pg_temp;

-- 4. Least-Privilege Function Execution: REVOKE from PUBLIC/anon/authenticated, GRANT ONLY to service_role
REVOKE ALL ON FUNCTION public.register_facility_atomic(TEXT, TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, INTEGER, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_facility_atomic(TEXT, TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, INTEGER, TEXT, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.process_mfs_payment_atomic(TEXT, TEXT, TEXT, TEXT, DOUBLE PRECISION, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_mfs_payment_atomic(TEXT, TEXT, TEXT, TEXT, DOUBLE PRECISION, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.check_rate_limit_atomic(TEXT, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_rate_limit_atomic(TEXT, INTEGER, INTEGER) TO service_role;

REVOKE ALL ON FUNCTION public.create_or_update_appeal_atomic(TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_or_update_appeal_atomic(TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, BOOLEAN) TO service_role;

REVOKE ALL ON FUNCTION public.endorse_appeal_atomic(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.endorse_appeal_atomic(TEXT, TEXT, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.get_and_increment_nonce(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_and_increment_nonce(TEXT) TO service_role;

-- 5. Enforce FORCE ROW LEVEL SECURITY and explicit table revocations on sensitive tables
REVOKE ALL ON TABLE public.facility_ledger FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.facility_ledger TO service_role;
ALTER TABLE public.facility_ledger FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.mfs_webhooks FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.mfs_webhooks TO service_role;
ALTER TABLE public.mfs_webhooks FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.merchant_appeals FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.merchant_appeals TO service_role;
ALTER TABLE public.merchant_appeals FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.merchant_appeal_endorsements FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.merchant_appeal_endorsements TO service_role;
ALTER TABLE public.merchant_appeal_endorsements FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.api_rate_limits FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.api_rate_limits TO service_role;
ALTER TABLE public.api_rate_limits FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.relayer_nonce_lock FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.relayer_nonce_lock TO service_role;
ALTER TABLE public.relayer_nonce_lock FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.merchant_private_cashflows FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.merchant_private_cashflows TO service_role;
ALTER TABLE public.merchant_private_cashflows FORCE ROW LEVEL SECURITY;
