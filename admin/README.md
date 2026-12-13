# Admin panel — handoff pack

This folder is the brief for whoever builds the KendraFi **admin panel**. It describes what the panel is for,
what it must do, how it fits into the code that already exists, and how to build it safely.

Nothing in this folder is built yet. Every table, route and file named as **new** must still be written.
Everything named as **existing** is already in the repo and is linked so you can open it.

## Read in this order

| # | File | What it answers |
| --- | --- | --- |
| 1 | [01-overview.md](01-overview.md) | Why the panel exists, who uses it, what it must never do, scope by phase |
| 2 | [02-features.md](02-features.md) | Every feature the panel needs, with priority, the data it reads and the actions it takes |
| 3 | [03-workflows.md](03-workflows.md) | Step-by-step flow of each feature, with Mermaid diagrams and the state changes |
| 4 | [04-ui-ux-design.md](04-ui-ux-design.md) | Layout, navigation, every screen, components, states, copy rules, accessibility |
| 5 | [05-architecture.md](05-architecture.md) | Where the code goes, how admin auth works, how it calls the existing libs |
| 6 | [06-api-and-data.md](06-api-and-data.md) | New tables, migrations, every admin API route with input, output and errors |
| 7 | [07-security-and-audit.md](07-security-and-audit.md) | Threat model, permissions matrix, audit log, privacy rules |
| 8 | [08-build-plan.md](08-build-plan.md) | Phases, setup, tests, done-check, open questions for the team |

## Rules you must follow (from the root `CLAUDE.md`)

- Stack is fixed: Next.js 15 App Router + TypeScript + Tailwind 3, Prisma 7 on Supabase Postgres. Ask before adding a dependency.
- Every database change is a migration file in **both** `prisma/migrations/<ts>_name/migration.sql` and
  `supabase/migrations/<ts>_name.sql`. Never edit the database by hand.
- Every new API endpoint needs input validation, an auth check, an authorization check and tests.
- Financial maths lives only in `api/core/risk_engine.py`. The admin panel shows numbers; it never computes money.
- Numbers in `docs/superpowers/contracts/` (the contract pack and rate tables) are frozen. The panel reads them and never edits them.
- UI strings on judge-facing screens are bilingual: English + Bangla.
- Never present fixtures, replays or simulations as live evidence. All money here is the **test ledger** (`SANDBOX_LEDGER`).
- Run lint, typecheck and tests before saying a task is done (see [08-build-plan.md](08-build-plan.md)).

## Related docs already in the repo

- `architecture/` — one file per user-facing feature (request money, peer backing, repayment, Kendra groups…). Read
  `architecture/11-data-model.md` and `architecture/12-grameen.md` first.
- `DESIGN.md` — the design system the panel must use.
- `src/lib/rbac.ts` and `docs/permissions.md` — the existing **shop-team** roles (not platform admin; see 05).
- `docs/decisions/` — ADR-0008 (peer bidding, test ledger) and ADR-0009 (Grameen features).
