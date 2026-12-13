# 06 · Data model changes and admin API

## 1. Database changes

One migration, `<timestamp>_admin_panel`, written in **both** places:
- `prisma/migrations/<ts>_admin_panel/migration.sql`
- `supabase/migrations/<ts>_admin_panel.sql`

Generate the table part with `npx prisma migrate diff --from-schema <old schema copy> --to-schema prisma/schema.prisma --script`
after editing `prisma/schema.prisma`, then hand-add the CHECKs, triggers and RLS below (Prisma can't model them).
Apply with:

```bash
set -a && . ./.env.local && set +a && DATABASE_URL="${DIRECT_URL:-$DATABASE_URL}" npx prisma migrate deploy
```

### 1.1 New tables

```prisma
// Platform (cross-shop) admins. Not the same as users.role (shop-team role). See admin/05-architecture.md §3.
model PlatformAdmin {
  id         String    @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  userId     String    @unique @map("user_id") @db.Uuid
  role       String                                   // SUPER_ADMIN | REVIEWER | SUPPORT | AUDITOR
  addedBy    String?   @map("added_by") @db.Uuid      // platform_admins.id; null for the seeded first admin
  lastSeenAt DateTime? @map("last_seen_at")
  disabledAt DateTime? @map("disabled_at")
  createdAt  DateTime  @default(now()) @map("created_at")
  updatedAt  DateTime  @default(now()) @updatedAt @map("updated_at")

  user User @relation(fields: [userId], references: [id])
  @@map("platform_admins")
}

// Append-only record of every admin action and sensitive read.
model AdminAuditLog {
  id         String   @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  adminId    String?  @map("admin_id") @db.Uuid       // null only for ADMIN_ACCESS_DENIED by a non-admin
  userId     String   @map("user_id") @db.Uuid        // users.id of the actor
  adminRole  String?  @map("admin_role")              // role at the time of the action
  action     String                                   // e.g. SHOP_APPROVE (list in 07 §5)
  targetType String?  @map("target_type")             // SHOP | KYB_DOCUMENT | LOAN | GROUP | CENTRE | ADMIN | SYSTEM | EXPORT
  targetId   String?  @map("target_id")
  before     Json?
  after      Json?
  reason     String?
  meta       Json?                                     // filters, counts, search hash …
  requestId  String?  @map("request_id")
  ip         String?
  userAgent  String?  @map("user_agent")
  createdAt  DateTime @default(now()) @map("created_at")

  @@index([createdAt])
  @@index([targetType, targetId, createdAt])
  @@index([adminId, createdAt])
  @@index([action, createdAt])
  @@map("admin_audit_log")
}

// A reviewer's short lock on a shop under KYB review (W-02).
model AdminReviewClaim {
  profileId String   @id @map("profile_id") @db.Uuid   // one claim per shop
  adminId   String   @map("admin_id") @db.Uuid
  expiresAt DateTime @map("expires_at")
  createdAt DateTime @default(now()) @map("created_at")
  @@map("admin_review_claims")
}

// Scheduled job runs (cron + manual), for the System page (F-16).
model JobRun {
  id         String    @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  job        String                                   // CLOSE_ROUNDS
  trigger    String                                   // CRON | MANUAL
  adminId    String?   @map("admin_id") @db.Uuid
  startedAt  DateTime  @default(now()) @map("started_at")
  finishedAt DateTime? @map("finished_at")
  checked    Int       @default(0)
  failed     Int       @default(0)
  error      String?
  @@index([job, startedAt])
  @@map("job_runs")
}
```

Add the back-relation `platformAdmin PlatformAdmin?` on `User`.

P3 only (don't create until an ADR approves): `admin_approvals` (two-person actions: id, kind, payload, proposed_by,
decided_by, status PROPOSED/APPROVED/REJECTED/EXPIRED/POSTED, expires_at).

### 1.2 Changes to existing constraints

```sql
-- Shop suspension (F-07)
ALTER TABLE "shop_profiles" DROP CONSTRAINT "shop_profiles_status_check";
ALTER TABLE "shop_profiles" ADD CONSTRAINT "shop_profiles_status_check"
  CHECK ("status" IN ('PENDING_REVIEW', 'APPROVED', 'REJECTED', 'SUSPENDED'));

-- Admin-authored loan events (F-10)
ALTER TABLE "bid_events" DROP CONSTRAINT "bid_events_actor_kind_check";
ALTER TABLE "bid_events" ADD CONSTRAINT "bid_events_actor_kind_check"
  CHECK ("actor_kind" IN ('SHOP', 'RATE_ENGINE', 'CLEARING', 'SYSTEM', 'ADMIN'));
```

Check first that no code path compares `status` against a fixed list that would now miss `SUSPENDED`
(`grep -rn '"APPROVED"\|PENDING_REVIEW' src/`). The existing guards are `!== "APPROVED"`, which already treat
SUSPENDED as blocked.

### 1.3 New constraints, triggers, RLS

```sql
ALTER TABLE "platform_admins" ADD CONSTRAINT "platform_admins_role_check"
  CHECK ("role" IN ('SUPER_ADMIN', 'REVIEWER', 'SUPPORT', 'AUDITOR'));
ALTER TABLE "admin_audit_log" ADD CONSTRAINT "admin_audit_log_reason_len_check"
  CHECK ("reason" IS NULL OR char_length("reason") BETWEEN 5 AND 500);
ALTER TABLE "job_runs" ADD CONSTRAINT "job_runs_trigger_check" CHECK ("trigger" IN ('CRON', 'MANUAL'));

-- Append-only audit log: refuse UPDATE and DELETE even for the service role.
CREATE OR REPLACE FUNCTION admin_audit_log_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'admin_audit_log is append-only'; END $$;
CREATE TRIGGER admin_audit_log_no_update BEFORE UPDATE OR DELETE ON "admin_audit_log"
  FOR EACH ROW EXECUTE FUNCTION admin_audit_log_immutable();

-- Same deny-all RLS + service_role policy as every other table.
ALTER TABLE "platform_admins"      ENABLE ROW LEVEL SECURITY;
ALTER TABLE "admin_audit_log"      ENABLE ROW LEVEL SECURITY;
ALTER TABLE "admin_review_claims"  ENABLE ROW LEVEL SECURITY;
ALTER TABLE "job_runs"             ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Allow service_role full access to platform admins"  ON "platform_admins"     FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "Allow service_role insert/select on admin audit"    ON "admin_audit_log"     FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "Allow service_role full access to review claims"    ON "admin_review_claims" FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "Allow service_role full access to job runs"         ON "job_runs"            FOR ALL TO service_role USING (true) WITH CHECK (true);
```

Useful indexes on existing tables if lists get slow (add only when measured):
`shop_profiles (status, created_at)`, `kyb_documents (status, updated_at)`, `loan_requests (status, created_at)`,
`wallet_entries (kind, created_at)`.

### 1.4 Existing tables the panel reads

| Table | Used by |
| --- | --- |
| `users`, `organizations` | admin identity, shop team tab |
| `shop_profiles`, `kyb_documents` | KYB queue, shops, review |
| `shop_sales_histories`, `invoice_documents`, `request_documents` | shop evidence tab (metadata; content is audited) |
| `loan_requests`, `guarantee_requests`, `guarantee_bids`, `bid_events`, `loan_consents`, `loan_auto_bids`, `loan_disbursements`, `loan_repayments` | loans, defaults |
| `loan_reschedules`, `reschedule_votes` | reschedules |
| `kendra_centres`, `kendra_groups`, `group_members`, `centre_meetings`, `meeting_attendance` | Kendra |
| `savings_accounts`, `group_funds`, `savings_entries`, `group_fund_advances` | savings & fund |
| `wallets`, `wallet_entries` | ledger, reconciliation |
| `notifications` | notices, shop tab |
| `zero_trust_security_intercepts`, `api_rate_limit_buckets`, `merchant_appeals`, `merchant_appeal_endorsements` | security |
| `kyb_supplier_registry` (via FastAPI) | suppliers |

## 2. API conventions

All admin endpoints live under `/api/admin/`. Shared rules:

| Rule | Detail |
| --- | --- |
| Auth | `requireAdmin(action)` first. 401 signed out · 404 not an admin · 403 role lacks action |
| Methods | `GET` reads, `POST` actions (with `action` field when one route has several), `PATCH` for admin users |
| Input | JSON body; validate every field (UUIDs with the existing `isUuid`, enums, lengths, reason 5–500). Unknown fields ignored. 400 `{error: "<code>", field?}` |
| CSRF | Same-origin only: reject `POST/PATCH` whose `Origin` header isn't the app origin (403 `bad_origin`). Session cookie is `SameSite=Lax` already |
| Output | JSON, camelCase, money as **strings** with 2 decimals (`"45462.33"`) to avoid float drift; ids as UUID strings; times ISO-8601 UTC |
| Errors | `{error: "snake_code", message?: "human text"}` with status 400/401/403/404/409/422/502 |
| Paging | `?cursor=<opaque>&limit=50` → `{items, nextCursor}` |
| Caching | `Cache-Control: no-store` on everything |
| Rate limit | Reuse `api_rate_limit_buckets` pattern: 120 req/min per admin for reads, 30/min for actions, 5/min for exports and reveals |
| Request id | Generate `x-request-id` if absent; store it in the audit row; return it in error bodies |

## 3. Endpoint reference

Permission names are defined in [07-security-and-audit.md](07-security-and-audit.md) §2.

### Dashboard and search
| Method + path | Permission | Input | Output | Errors |
| --- | --- | --- | --- | --- |
| `GET /api/admin/dashboard` | `dashboard:read` | — | `{shops:{pending, oldestPendingAt, byStatus}, docsPending, loans:{byStatus, outstandingBdt, overdue, inGrace}, defaults:{monthCount, monthShortfallBdt}, reschedulesPending, funds:{totalBdt, advancesOutstandingBdt}, attention:[…], recentActions:[…]}` | — |
| `GET /api/admin/search?q=` | `search:read` | `q` 2–64 chars | `{shops:[…5], loans:[…5], suppliers:[…5]}` | 400 `query_too_short` |

### Shops and KYB
| Method + path | Permission | Input | Output | Errors |
| --- | --- | --- | --- | --- |
| `GET /api/admin/shops` | `shop:read` | `status?, community?, inGroup?, hasActiveLoan?, hasDefault?, q?, cursor?, limit?` | `{items:[{id, shopName, ownerName, community, status, createdAt, walletBdt, activeLoans, groupName}], nextCursor}` | — |
| `GET /api/admin/shops/:id?tab=` | `shop:read` | `tab` ∈ profile, documents, team, wallet, loans, group, evidence, notifications, activity | tab-specific JSON; PII masked | 404 |
| `POST /api/admin/shops/:id/reveal` | `pii:reveal` | `{field: "nid"|"mfs"|"dob", reason}` | `{value}` | 403 (AUDITOR) |
| `POST /api/admin/shops/:id/claim` | `kyb:review` | — | `{expiresAt}` | 409 `claimed_by_other` |
| `DELETE /api/admin/shops/:id/claim` | `kyb:review` | — | `{ok}` | — |
| `GET /api/admin/shops/:id/documents/:kind` | `kyb:read_document` | `kind` ∈ TRADE_LICENCE, NID_FRONT, NID_BACK | file bytes, headers per F-05 | 404 |
| `POST /api/admin/shops/:id/documents/:kind/review` | `kyb:review` | `{decision: "VERIFIED"|"REJECTED", note?}` (note required for REJECTED) | `{kind, status}` | 409 `not_pending` |
| `POST /api/admin/shops/:id/approve` | `kyb:decide` | `{reason, noteBn?}` | `{status:"APPROVED"}` | 409 `documents_not_verified`, `already_decided` |
| `POST /api/admin/shops/:id/reject` | `kyb:decide` | `{reason, reasonBn?}` | `{status:"REJECTED"}` | 409 `already_decided` |
| `POST /api/admin/shops/:id/request-changes` | `kyb:review` | `{reason, reasonBn?}` | `{rejectedKinds}` | 409 `no_rejected_documents` |
| `POST /api/admin/shops/:id/suspend` | `shop:suspend` | `{reason, reasonBn?}` | `{status:"SUSPENDED"}` | 409 `not_approved` |
| `POST /api/admin/shops/:id/reinstate` | `shop:reinstate` | `{reason}` | `{status:"APPROVED"}` | 409 `not_suspended` |

### Loans, defaults, reschedules
| Method + path | Permission | Input | Output | Errors |
| --- | --- | --- | --- | --- |
| `GET /api/admin/loans` | `loan:read` | `status[]?, community?, borrowerId?, from?, to?, overdue?, inGrace?, stuck?, minBdt?, maxBdt?, sort?, cursor?` | `{items, nextCursor}` | — |
| `GET /api/admin/loans/:id` | `loan:read` | — | `{loan, timeline, guarantors, clearing, disbursement, repayments, reschedule, defaultSettlement, stuck:{isStuck, since}}` | 404 |
| `POST /api/admin/loans/:id` | `loan:settle` / `loan:cancel` | `{action:"settle"|"cancel", reason}` | `{statusBefore, statusAfter}` | 409 `not_cancellable`, 502 `engine_unavailable` |
| `GET /api/admin/defaults` | `loan:read` | `from?, to?, demo?` | `{totals, items}` | — |
| `GET /api/admin/reschedules` | `loan:read` | `status?, expiringWithinHours?` | `{items:[{…, votes:[…]}]}` | — |
| `POST /api/admin/reschedules` | `notice:send` | `{action:"remind", rescheduleId, reason}` | `{notified}` | 409 `not_pending` |

### Kendra, savings, ledger
| Method + path | Permission | Input | Output | Errors |
| --- | --- | --- | --- | --- |
| `GET /api/admin/kendra` | `kendra:read` | `community?` | `{centres:[{…, groups:[…]}]}` | — |
| `POST /api/admin/kendra/centres/:id` | `kendra:manage` | `{action:"change_chief", profileId, reason}` | `{chiefProfileId}` | 400 `not_a_chair` |
| `GET /api/admin/kendra/groups/:id` | `kendra:read` | — | `{group, members, fund, advances, meetings}` | 404 |
| `POST /api/admin/kendra/groups/:id` | `kendra:manage` (chair), `kendra:remove_member` | `{action:"change_chair", profileId, reason}` or `{action:"remove_member", profileId, reason, newChiefProfileId?}` | updated group | 400 `not_a_member`, 409 `member_has_obligations`, `chair_must_change_first` |
| `GET /api/admin/savings` | `kendra:read` | `groupId?, flag?` | `{groups:[…], flags:[…]}` | — |
| `GET /api/admin/ledger` | `ledger:read` | `profileId?, kind[]?, direction?, minBdt?, maxBdt?, from?, to?, ref?, cursor?` | `{items, nextCursor, totals}` | — |
| `POST /api/admin/ledger/reconcile` | `ledger:reconcile` | `{reason?}` | `{checkedWallets, checkedAccounts, checkedLoans, mismatches:[…]}` | — |
| `GET /api/admin/suppliers` | `supplier:read` | — | `{items:[{supplierId, companyName, category, walletAddress, isVerified, loans, totalBdt}]}` | 502 `engine_unavailable` |

### Notices, exports, system, security, rules, audit, admins
| Method + path | Permission | Input | Output | Errors |
| --- | --- | --- | --- | --- |
| `POST /api/admin/notices` | `notice:send` (one shop) / `notice:broadcast` (group, community) | `{preview?:true, audience:{type:"shop"|"group"|"community", id}, titleEn, titleBn, bodyEn, bodyBn, reason}` | preview `{recipients}` · send `{sent}` | 400 `bilingual_required` |
| `GET /api/admin/exports/:kind` | `export:run` | `kind` ∈ shops, loans, defaults, ledger, audit, reschedules, groups; `from, to` | `text/csv` stream | 422 `too_many_rows` |
| `GET /api/admin/system/health` | `system:read` | — | `{db:{ok, ms}, engine:{ok, ms, error}, cron:{lastRun, recent:[…]}, flags:{demoAutopilot, invoiceAi, env}}` | — |
| `POST /api/admin/system/cron` | `system:run_job` | `{reason}` | `{checked, failed}` | 409 `job_running` |
| `GET /api/admin/security` | `security:read` | `section` ∈ intercepts, rate_limits, appeals, admin_access | `{items, nextCursor}` | — |
| `GET /api/admin/rules` | `rules:read` | — | `{rateTable: {...}, version, proposedSections:[…]}` (read from the JSON file at build/runtime) | — |
| `GET /api/admin/audit` | `audit:read` (all) / `audit:read_own` | `adminId?, action?, targetType?, targetId?, from?, to?, cursor?` | `{items, nextCursor}` | — |
| `GET /api/admin/admins` | `admin:manage` | — | `{items:[{id, email, name, role, lastSeenAt, disabledAt}]}` | — |
| `POST /api/admin/admins` | `admin:manage` | `{email, role, reason}` | created admin | 404 `user_not_found`, 409 `already_admin` |
| `PATCH /api/admin/admins/:id` | `admin:manage` | `{role?, disabled?, reason}` | updated admin | 409 `last_super_admin`, `cannot_change_self` |

## 4. Example: approve a shop

Request:
```http
POST /api/admin/shops/7d1c…/approve
Content-Type: application/json
Origin: https://kendrafi.example

{"reason": "All three documents match; NID name matches owner name."}
```

Server (sketch of `src/lib/admin/actions/kyb.ts`):
```ts
export async function approveShop(admin: AdminContext, profileId: string, reason: string, meta: RequestMeta) {
  return prisma.$transaction(async (tx) => {
    const docs = await tx.kybDocument.findMany({ where: { profileId }, select: { kind: true, status: true } });
    const verified = new Set(docs.filter((d) => d.status === "VERIFIED").map((d) => d.kind));
    if (!DOCUMENT_KINDS.every((k) => verified.has(k))) throw new AdminError(409, "documents_not_verified");
    const now = new Date();
    const moved = await tx.shopProfile.updateMany({
      where: { id: profileId, status: "PENDING_REVIEW" },
      data: { status: "APPROVED", reviewedAt: now, reviewNote: reason },
    });
    if (moved.count === 0) throw new AdminError(409, "already_decided");
    await notifyShop(tx, profileId, NOTICE.SHOP_APPROVED());
    await tx.adminReviewClaim.deleteMany({ where: { profileId } });
    await writeAudit(tx, admin, meta, {
      action: "SHOP_APPROVE", targetType: "SHOP", targetId: profileId,
      before: { status: "PENDING_REVIEW" }, after: { status: "APPROVED" }, reason,
    });
    return { status: "APPROVED" as const };
  });
}
```

Response: `200 {"status":"APPROVED"}` · second call: `409 {"error":"already_decided"}`.

## 5. Read models (what each screen query selects)

Keep queries in `src/lib/admin/queries/`. One function per screen, explicit `select`, no bytes:

| Function | Returns |
| --- | --- |
| `dashboardSummary()` | all tiles in one `Promise.all` |
| `kybQueue(filters, cursor)` | shops + `documents: {kind, status, updatedAt}` |
| `shopList(filters, cursor)` | directory rows (wallet balance via relation select) |
| `shopDetail(id, tab)` | one tab's data |
| `loanList(filters, cursor)` | loan rows + borrower name + paid-so-far aggregate |
| `loanDetail(id)` | loan + events + bids + consents + disbursement + repayments + reschedules |
| `stuckLoans()` | `loanRequest.findMany({ where: dueWhere() })` filtered to `> 10 min` past their deadline |
| `defaultsList(range)` | DEFAULTED loans + `payload.settlement` from their DEFAULTED event |
| `kendraOverview(community)` | centres → groups → members, fund, advances |
| `ledgerSearch(filters, cursor)` | wallet entries + shop names |
| `reconcile()` | mismatch list (SQL aggregates) |
