# 05 · Admin panel architecture

The admin panel is **part of the existing Next.js app** (modular monolith, ADR-0002), not a separate app or a
separate deployment. It reuses the Prisma client, the Supabase session, the shop-side libraries and the HMAC bridge
to the FastAPI risk engine.

## 1. Where it sits

```mermaid
flowchart LR
    subgraph Browser["Browser"]
        SA["Shop app pages /, /profile …"]
        AD["Admin pages /admin/*"]
    end
    subgraph Nextjs15BFF["Next.js 15 BFF"]
        MW["middleware.ts<br/>signed-in check only"]
        SAPI["/api/* shop routes<br/>requirePermission(action)"]
        AAPI["/api/admin/* routes<br/>requireAdmin(action)"]
        LIB["src/lib/* domain libs<br/>loan-requests · loan-settlement · kendra-groups · wallet …"]
        ALIB["src/lib/admin/*<br/>guard · audit · queries · notices"]
    end
    subgraph Data["Data"]
        PG[("Supabase Postgres<br/>RLS deny-all + service_role")]
    end
    PY["FastAPI risk engine<br/>api/core/risk_engine.py"]

    SA --> MW --> SAPI --> LIB
    AD --> MW --> AAPI --> ALIB --> LIB
    ALIB --> PG
    LIB --> PG
    LIB -- HMAC-signed --> PY
    AAPI -. health ping .-> PY
```

Key points:
- Admin pages are **server components** that call `requireAdmin` before rendering anything. Interactive bits (filters,
  dialogs, document viewer) are small client components that call `/api/admin/*`.
- All database access is server-side through Prisma with the service role (same as today). The browser never talks to
  Supabase tables directly. RLS stays deny-all.
- Money maths still happens only in the engine. Admin code reads stored results or calls existing lib functions that
  already ask the engine.

## 2. Folder layout (all new unless marked existing)

```text
src/
  app/
    admin/
      layout.tsx                 ← server: requireAdmin("dashboard:read") → notFound() on failure; renders AdminShell
      page.tsx                   ← Overview (F-03)
      kyb/page.tsx               ← queue
      kyb/[shopId]/page.tsx      ← review workspace
      shops/page.tsx
      shops/[id]/page.tsx
      loans/page.tsx
      loans/[id]/page.tsx
      defaults/page.tsx
      reschedules/page.tsx
      kendra/page.tsx
      kendra/groups/[id]/page.tsx
      savings/page.tsx
      ledger/page.tsx
      suppliers/page.tsx
      notices/page.tsx
      reports/page.tsx
      system/page.tsx
      security/page.tsx
      rules/page.tsx
      audit/page.tsx
      admins/page.tsx
      not-found.tsx              ← optional; must look identical to the app's 404
    api/
      admin/
        dashboard/route.ts                       GET
        search/route.ts                          GET
        shops/route.ts                           GET (directory)
        shops/[id]/route.ts                      GET (detail, ?tab=)
        shops/[id]/reveal/route.ts               POST
        shops/[id]/claim/route.ts                POST, DELETE
        shops/[id]/approve/route.ts              POST
        shops/[id]/reject/route.ts               POST
        shops/[id]/request-changes/route.ts      POST
        shops/[id]/suspend/route.ts              POST
        shops/[id]/reinstate/route.ts            POST
        shops/[id]/documents/[kind]/route.ts     GET (stream bytes)
        shops/[id]/documents/[kind]/review/route.ts  POST
        loans/route.ts                           GET
        loans/[id]/route.ts                      GET, POST {action: settle|cancel}
        defaults/route.ts                        GET
        reschedules/route.ts                     GET, POST {action: remind}
        kendra/route.ts                          GET
        kendra/centres/[id]/route.ts             POST {action: change_chief}
        kendra/groups/[id]/route.ts              GET, POST {action: change_chair|remove_member}
        savings/route.ts                         GET
        ledger/route.ts                          GET
        ledger/reconcile/route.ts                POST
        suppliers/route.ts                       GET
        notices/route.ts                         POST (preview | send)
        exports/[kind]/route.ts                  GET (CSV stream)
        system/health/route.ts                   GET
        system/cron/route.ts                     POST
        security/route.ts                        GET
        rules/route.ts                           GET
        audit/route.ts                           GET
        admins/route.ts                          GET, POST
        admins/[id]/route.ts                     PATCH
  components/
    admin/                       ← AdminShell, AdminTable, ConfirmActionDialog … (see 04 §6)
  lib/
    admin/
      rbac.ts                    ← ADMIN_ROLES, ADMIN_ACTIONS, ADMIN_MATRIX, canAdmin()
      guard.ts                   ← getAdminContext(), requireAdmin(action), AdminError, adminErrorResponse()
      audit.ts                   ← writeAudit(tx, entry)
      validate.ts                ← parseReason, parseUuid, parseCursor, parseDateRange, parseBilingual
      notices.ts                 ← bilingual templates (W-02 table) + notifyShop(tx, …)
      queries/                   ← read models: dashboard.ts, shops.ts, loans.ts, ledger.ts, kendra.ts …
      actions/                   ← kyb.ts, shops.ts, loans.ts, kendra.ts, notices.ts, admins.ts
      mask.ts                    ← maskNid, maskMfs, maskDob, maskCard
scripts/
  admin-seed.ts                  ← creates the first SUPER_ADMIN (W-11)
prisma/migrations/<ts>_admin_panel/migration.sql      ← new tables (see 06)
supabase/migrations/<ts>_admin_panel.sql              ← same SQL
tests/part4/admin/*.test.ts                           ← vitest unit tests (mocked prisma, like the existing ones)
tests/e2e/admin.spec.ts                               ← Playwright happy path
```

Route handlers stay thin: validate → `requireAdmin` → call one function in `src/lib/admin/actions/*` or
`queries/*` → return JSON. Same style as the existing shop routes.

## 3. Platform admin vs shop-team roles (important)

There are already four roles in `src/lib/rbac.ts`: `OWNER`, `ADMIN`, `MEMBER`, `VIEWER`. They live on
`users.role` and mean **"what this person may do inside their own shop's organization"**. Every shop owner is an
`OWNER`. A shop's `ADMIN` is a trusted employee of that shop.

The admin panel needs **platform** roles that apply across all shops. They must be kept separate:

| | Shop-team role | Platform admin role |
| --- | --- | --- |
| Stored in | `users.role` (existing) | `platform_admins.role` (new table) |
| Values | OWNER, ADMIN, MEMBER, VIEWER | SUPER_ADMIN, REVIEWER, SUPPORT, AUDITOR |
| Checked by | `requirePermission(action)` → `can()` | `requireAdmin(action)` → `canAdmin()` |
| Scope | the caller's own organization | the whole platform |
| Matrix file | `src/lib/rbac.ts` + `docs/permissions.md` | `src/lib/admin/rbac.ts` + a new section in `docs/permissions.md` |

Why a separate table and not a fifth value in `users.role`:
- `users.role` is changed by shop owners through the team pages (`member:role`). A platform role there could be
  granted by a shop owner. A separate table can only be written by admin routes and the seed script.
- A platform admin may or may not belong to an organization; keeping it separate avoids special cases in every
  org-scoped check.
- Disabling an admin (`disabled_at`) must not touch their shop account, if they have one.

## 4. Auth flow in code

```ts
// src/lib/admin/guard.ts  (sketch, not final code)
export type AdminContext = { userId: string; email: string; name: string | null; role: AdminRole; adminId: string };

export async function getAdminContext(): Promise<AdminContext | null> {
  const ctx = await getAuthContext();              // existing: Supabase session → users row
  if (!ctx) return null;
  const admin = await prisma.platformAdmin.findFirst({ where: { userId: ctx.user.id, disabledAt: null } });
  if (!admin) return null;
  return { userId: ctx.user.id, email: ctx.user.email, name: ctx.user.name, role: admin.role as AdminRole, adminId: admin.id };
}

export async function requireAdmin(action: AdminAction): Promise<AdminContext> {
  const signedIn = await getAuthContext();
  if (!signedIn) throw new AdminError(401, "unauthenticated");
  const admin = await getAdminContext();
  if (!admin) throw new AdminError(404, "not_found");          // hide the panel from non-admins
  if (!canAdmin(admin.role, action)) throw new AdminError(403, "forbidden");
  await touchLastSeen(admin);                                  // idle timeout support (07 §4)
  return admin;
}
```

- Pages: `src/app/admin/layout.tsx` calls `requireAdmin("dashboard:read")` and maps 401 → `redirect("/login?next=…")`,
  404 → `notFound()`. Each page calls `requireAdmin` again with its own read action (layouts don't re-run on every
  client navigation, and a role may read some pages but not others).
- API routes: every handler starts with `requireAdmin(<action>)` inside `try`, and `catch` → `adminErrorResponse(e)`,
  mirroring `authzErrorResponse` in `src/lib/auth-context.ts`.
- `middleware.ts` needs **no change**: `/admin` and `/api/admin` are not in `PUBLIC_PAGES` / `PUBLIC_PREFIXES`, so
  signed-out users are already redirected / 401'd.

## 5. Calling shop-scoped libraries from admin code

Many existing lib functions take the **caller's** shop id and check it (e.g. `repay(id, shopId, …)` returns
`borrower_only` for anyone else; `settlementView(row, viewer)` shapes data for a viewer). Rules:

1. **Reads:** prefer writing admin read models in `src/lib/admin/queries/*` that query Prisma directly with explicit
   `select`s. Where a view function already does the shaping you need (e.g. the default settlement breakdown,
   reschedule vote list), call it with the **target** shop as viewer (e.g. the borrower) and label the screen
   "as seen by <shop>". Never pass the admin's own user id as a shop id.
2. **Writes:** only call lib functions that are meant to be system actions and are idempotent/status-guarded:
   `settleIfDue(id)`, the new shared `cancelRequest(id, actor)`. **Never** call `repay`, `deposit`, `withdraw`,
   `placeBid`, `consent`, `disburse` or wallet `post` on behalf of a shop.
3. **Refactors you will need** (small, keep behaviour identical, add tests):
   - Move borrower cancel from `src/app/api/loan-requests/[id]/route.ts` into `cancelRequest(id, actor)` in
     `src/lib/loan-requests.ts`.
   - Widen `event()`'s `actorKind` type in `src/lib/loan-requests.ts` to include `"ADMIN"` (+ DB CHECK, see 06).
   - Move the body of `src/app/api/cron/close-rounds/route.ts` into `runCloseRounds(trigger)` (e.g. in
     `src/lib/loan-requests.ts`), have the route call it, and have it write a `job_runs` row.
   - Optional: a `SHOP_SUSPENDED` error code in the existing status guards (`loan-requests.ts:285`,
     `kendra-groups.ts:71`) so suspended shops see a clearer message than `SHOP_VERIFICATION_PENDING`.

## 6. Data access patterns

- **Pagination:** cursor-based on `(created_at desc, id desc)`; page size 50 (max 200). Never `OFFSET` on large tables.
- **Counts for the dashboard:** `groupBy` / `count` queries; run them in parallel with `Promise.all`. No caching in
  P0 (the data set is small); if needed later, cache for 30 s in memory per server instance.
- **Money sums:** Prisma `_sum` returns `Decimal`; keep it as `Decimal` until display. Never convert to JS float to
  add things up.
- **Selecting columns:** always use explicit `select`. Never return `kyb_documents.data` (bytes),
  `shop_sales_histories.transfers`, `invoice_documents.data` or `request_documents.data` from list endpoints; only the
  dedicated, audited stream/reveal endpoints return them.
- **Transactions:** every write = one `prisma.$transaction` including the audit row. Use `SELECT … FOR UPDATE`
  (`tx.$queryRaw`) where two admins could race on the same row (claims, chair swaps), like the existing
  `kendra-groups.ts` does for groups.
- **Time:** store UTC (existing convention); display in Asia/Dhaka.

## 7. Calling the risk engine

- Use the existing `callPythonBackend` from `src/lib/zerotrust.ts` (HMAC-signed, 30 s anti-replay). Don't add a new
  client.
- Health ping: call an existing cheap engine endpoint (e.g. `/api/kendra/suppliers` GET, or add a signed
  `/api/kendra/ping` in `api/index.py` if the team prefers — that is a FastAPI change and needs its own test).
- Map errors: `PythonBackendError` with status 401 → `hmac_mismatch`; network error/timeout → `unreachable`.

## 8. Rendering strategy

| Page type | Approach |
| --- | --- |
| Lists and detail pages | Server component fetches the first page directly via `src/lib/admin/queries/*` (no extra HTTP hop); client component handles filters/paging via `/api/admin/*` |
| Actions | Client component → `fetch('/api/admin/…', {method:'POST'})` → on success `router.refresh()` |
| Document viewer | `<img src="/api/admin/shops/{id}/documents/{kind}">` or `<iframe>` for PDF; same-origin, cookie-authenticated |
| Exports | Plain link to `/api/admin/exports/{kind}?…` which streams CSV |

All admin pages: `export const dynamic = "force-dynamic"` (never statically cached), and responses send
`Cache-Control: no-store`.

## 9. Configuration

New env vars (document in `.env.example`, no secrets in git):

| Var | Default | Purpose |
| --- | --- | --- |
| `ADMIN_IDLE_TIMEOUT_MINUTES` | `30` | Idle sign-out window |
| `ADMIN_REQUIRE_MFA` | `false` in dev, `true` in production | Require Supabase `aal2` for admins (if adopted, 08 §6) |
| `ADMIN_EXPORT_MAX_ROWS` | `50000` | Export cap |

No new secret is needed: admin routes use the existing Supabase session and service-role Prisma connection.

## 10. Deployment

Ships with the main Next.js app on Vercel; no new service. The migration is applied the same way as the others
(`prisma migrate deploy` with `DIRECT_URL`). The first super admin is created once per environment with
`npm run admin:seed -- --email <email>` (script refuses to run if an active SUPER_ADMIN already exists).

Launch order for P0 (see 08 §2): migration → seed admin → deploy panel → reviewers clear the existing shops
(existing APPROVED shops stay APPROVED; optionally mark their documents for review) → flip `NEW_SHOP_STATUS` to
`"PENDING_REVIEW"` → turn Supabase "Confirm email" on.
