# KendraFi — Live PostgreSQL RLS & SECURITY DEFINER Verification Proof

**Overall Result:** `PENDING` — not yet executed. Nothing in this file is evidence until the table below is
replaced by a real run.

**Why pending (2026-12-09):** the run needs a disposable Postgres. Docker was not running on the Lead 5
machine, and the verifier deliberately refuses to fall back to the live Supabase project.

## How to produce the proof (disposable database only)

```bash
docker run -d --rm --name kendrafi-pgproof -e POSTGRES_PASSWORD=pgproof -p 127.0.0.1:5545:5432 postgres:17
until docker exec kendrafi-pgproof pg_isready -U postgres; do sleep 1; done
python scripts/verify_postgres_security_live.py --dsn postgresql://postgres:pgproof@127.0.0.1:5545/postgres
docker rm -f kendrafi-pgproof
```

The script applies the three migrations in `supabase/migrations/` and overwrites this file with a
timestamped PASS/FAIL table. Commit that output (it contains no secrets or DSNs).

## Checks the run performs

- Each migration applies cleanly.
- As `anon` and as `authenticated` (each probe in its own rolled-back transaction): SELECT on
  `facility_ledger`, `merchant_private_cashflows` (after seeding one synthetic row) and `mfs_webhooks`
  is denied or returns zero rows; EXECUTE on `get_and_increment_nonce`, `endorse_appeal_atomic` and
  `process_mfs_payment_atomic` is denied.
- Immutability: UPDATE and DELETE on `zerotrust_security_intercepts` raise the audit trigger.
- Connecting role: `register_facility_atomic` succeeds; first MFS payment is recorded; the same MFS
  transaction replayed is rejected (`inserted=false`); an overpayment is rejected with
  `PAYMENT_EXCEEDS_REMAINING_BALANCE`.

Known limit: the atomic-RPC checks run as the connecting owner (`postgres`), not under
`SET ROLE service_role`, so they prove the functions' logic, not `service_role`'s EXECUTE grant.
