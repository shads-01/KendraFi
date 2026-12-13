# 04 · Admin panel UI / UX design structure

The panel uses the **same design system** as the shop app (`DESIGN.md`, `src/app/tokens.css`, `src/app/globals.css`):
same fonts, colour tokens, cards and badges. It adds a few admin-only patterns (dense tables, review layout, confirm
dialogs, "Admin mode" marker). Do not introduce a component library; build with Tailwind + the existing tokens.
Ask before adding any dependency (e.g. a table or chart library).

## 1. Design principles

1. **Work queue first.** Admins come to clear work (shops to review, stuck loans). The first screen shows what needs
   attention, oldest first.
2. **Read is cheap, write is deliberate.** Reading needs no confirmation. Every write opens a confirm dialog that states
   the exact effect and asks for a reason.
3. **Never ambiguous about money.** Every amount is BDT with `taka()` (from `src/lib/format.ts`), tabular numerals,
   and a small **Test ledger** tag. Demo/simulated items carry a **Demo** badge.
4. **Privacy by default.** PII is masked until revealed; revealing is a visible, logged action.
5. **Same words as the shop app.** Use the shop app's own labels (Request money, Peer backing, Repayment, Kendra,
   Defaults, Guarantees) so admins and shops talk about the same things.
6. **Bilingual where the shop will read it.** Admin-only chrome can be English-first with Bangla secondary; anything
   the admin *writes to a shop* (notes, notices, rejection reasons) is entered in both languages or is shown to the
   shop as the admin typed it (see §9).

## 2. Visual identity in admin mode

| Element | Rule |
| --- | --- |
| Canvas | `--bg-canvas` (`#F4EEE6`), same as the app |
| Cards / tables | `--surface-card` (`#FCF9F4`), 1 px `--border-subtle`, `rounded-2xl` cards, `rounded-xl` tables |
| Admin marker | Top bar has a 4 px top border in `--complement-primary` (ultramarine `#3653A5`) and an "Admin mode · প্রশাসন" pill in `--complement-soft`. Makes admin screenshots impossible to confuse with the shop app. |
| Primary action | `--accent-primary` terracotta (`#C0502B`), hover `--accent-hover` |
| Destructive action | `--status-danger` text on `--status-danger-bg`, outlined; solid red only inside the confirm dialog |
| Status colours | valid green `--status-valid` / warn amber `--status-warn` / danger red `--status-danger` / info ultramarine `--complement-primary`, each with its tint background |
| Fonts | Plus Jakarta Sans (titles, KPI), Inter (UI, tables, tabular numbers), Hind Siliguri (Bangla), IBM Plex Mono (ids, hashes, wallet addresses) |
| Type floor | Never below 12 px. Table body 13–14 px. KPI 24–28 px. |
| Animations | Keep to hover lift on cards and the skeleton shimmer. No shimmering buttons or flowing SVGs in the admin panel: it is a work tool. Respect `prefers-reduced-motion`. |

Status chip colour map (one component, `AdminStatusChip`):

| Value | Colour |
| --- | --- |
| APPROVED, VERIFIED, REPAID, ACTIVE, ON_TIME | valid green |
| PENDING_REVIEW, INVITING, BIDDING, LOCKED, AGREED, FORMING, PENDING (vote) | warn amber |
| DISBURSED | info ultramarine |
| REJECTED, SUSPENDED, DEFAULTED, NO_DEAL, EXPIRED, CANCELLED | danger red (CANCELLED/EXPIRED in muted grey-brown `--ink-muted` instead, they are not alarming) |

## 3. Layout and navigation

```text
┌────────────────────────────────────────────────────────────────────────────────────┐
│▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔ ultramarine 4px ▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔│
│ KendraFi  [Admin mode · প্রশাসন]   [🔍 Search shop, MFS, loan id…  ]   🔔  R. Ahmed ▾ │
├──────────────┬─────────────────────────────────────────────────────────────────────┤
│ Overview     │  Page title                                    [primary action]     │
│ KYB queue (7)│  breadcrumb · last refreshed 10:42 · ⟳                               │
│ Shops        │ ┌─────────────────────────────────────────────────────────────────┐ │
│ Loans        │ │                                                                 │ │
│ Defaults     │ │                    page content                                 │ │
│ Reschedules  │ │                                                                 │ │
│ Kendra       │ └─────────────────────────────────────────────────────────────────┘ │
│ Savings&fund │                                                                     │
│ Ledger       │                                                                     │
│ Suppliers    │                                                                     │
│ Notices      │                                                                     │
│ Reports      │                                                                     │
│ ──────────── │                                                                     │
│ System       │                                                                     │
│ Security     │                                                                     │
│ Rule tables  │                                                                     │
│ Audit log    │                                                                     │
│ Admins       │                                                                     │
└──────────────┴─────────────────────────────────────────────────────────────────────┘
```

- **Sidebar** (240 px, collapsible to 72 px icons): items are hidden — not just disabled — when the role can't read
  them (still enforced on the server). Counts in brackets for queues (KYB, stuck loans).
- Reuse the icon set in `src/components/Icons.tsx` (`grid`, `users`, `shield`, `calendar`, `hub`, `alert`, `ledger`,
  `receipt`, `taka`…). Add new icons there if needed, same stroke style.
- **Top bar:** logo, Admin-mode pill, global search (F-23, `/` keyboard shortcut focuses it), admin's own
  notifications (claims expiring, approval requests in P3), account menu (role, sign out).
- Routes use real URLs (`/admin/shops/[id]?tab=wallet`) so pages can be bookmarked and shared between admins —
  unlike the shop app's single-page `VIEW_INDEX` switching.
- Breakpoints: designed for desktop ≥ 1280 px. Usable down to 1024 px (sidebar collapses). Below 768 px show the
  read-only pages in one column and a note "Reviews and actions need a larger screen" — field officers may glance on
  phones, but approving on a phone is out of scope for P0.

## 4. Sitemap

| Route | Page | Feature |
| --- | --- | --- |
| `/admin` | Overview dashboard | F-03 |
| `/admin/kyb` | KYB queue | F-04 |
| `/admin/kyb/[shopId]` | Review workspace | F-04, F-05 |
| `/admin/shops` | Shop directory | F-06 |
| `/admin/shops/[id]` | Shop detail (tabs via `?tab=`) | F-06, F-07 |
| `/admin/loans` | Loans monitor | F-08 |
| `/admin/loans/[id]` | Loan detail + timeline | F-09, F-10 |
| `/admin/defaults` | Defaults & recovery | F-11 |
| `/admin/reschedules` | Reschedule oversight | F-12 |
| `/admin/kendra` | Centres & groups | F-13 |
| `/admin/kendra/groups/[id]` | Group detail | F-13, F-14 |
| `/admin/savings` | Savings & fund | F-14 |
| `/admin/ledger` | Wallet ledger + reconciliation | F-15 |
| `/admin/suppliers` | Supplier registry | F-17 |
| `/admin/notices` | Notices & broadcast | F-18 |
| `/admin/reports` | Reports + exports | F-19 |
| `/admin/system` | Health & jobs | F-16 |
| `/admin/security` | Intercepts, rate limits, appeals | F-20 |
| `/admin/rules` | Rule tables viewer | F-21 |
| `/admin/audit` | Audit log | F-02 |
| `/admin/admins` | Admin users | F-22 |

## 5. Screen specifications

### 5.1 Overview (`/admin`)

```text
┌ Needs attention ─────────────────────────────┐ ┌ System ─────────────────┐
│ ● 7 shops waiting · oldest 2 d 4 h   Review →│ │ Risk engine  ● 42 ms    │
│ ● 2 stuck requests                    Open → │ │ Database     ● 8 ms     │
│ ● 3 reschedule votes end in < 12 h    Open → │ │ Cron         ● 3 min ago│
│ ● 4 loans in grace                    Open → │ └─────────────────────────┘
└──────────────────────────────────────────────┘
┌ KPI tiles (4 per row) ──────────────────────────────────────────────────────┐
│ Shops: 128 approved · 7 waiting · 3 rejected · 1 suspended                  │
│ Loans: 12 bidding · 4 agreed · 31 repaying · 88 repaid · 5 defaulted        │
│ Out on loan ৳ 1,240,000  [Test ledger]   ·  Defaults this month ৳ 45,000    │
│ Group funds ৳ 86,500 · Advances outstanding ৳ 6,200                          │
└─────────────────────────────────────────────────────────────────────────────┘
┌ Recent admin actions (last 10, link to audit log) ──────────────────────────┐
```
- Every tile is a link to its filtered list. KPI numbers use `--text-kpi` + `.kf-tabular`.
- Health dots: green ok, amber slow (> 1 s), red down; the red engine dot says "Signing secret mismatch" when the
  error is `hmac_mismatch`.

### 5.2 KYB queue (`/admin/kyb`)

Table, oldest first. Columns: Shop · Owner · Community · Waiting (relative, red after 48 h) · Documents (three small
chips TL / NID-F / NID-B coloured by status) · Re-upload flag · Claimed by. Row click → review workspace.
Empty state: "No shops waiting. Nice work." with a link to recently approved.

### 5.3 Review workspace (`/admin/kyb/[shopId]`)

Two-pane layout, built for one shop at a time:

```text
┌ Shop facts (left, 380 px, sticky) ──┐ ┌ Document viewer (right) ─────────────────────────────┐
│ Rahim Store · রহিম স্টোর              │ │ [Trade licence] [NID front] [NID back] ← tabs, status dot │
│ Owner: Abdur Rahim                   │ │ ┌──────────────────────────────────────────────────┐ │
│ DOB: ••/••/1985 (age 40) [Reveal]    │ │ │                image / PDF                        │ │
│ NID: •••••••4321  [Reveal]           │ │ │                                                  │ │
│ MFS: 01•••••789   [Reveal]           │ │ └──────────────────────────────────────────────────┘ │
│ Trade licence no: TL-2024-…          │ │ zoom − + · rotate ⟳ · side-by-side NID · file 1.2 MB  │
│ Address · Community                  │ │ sha256 9f2c…  uploaded 12 Dec 10:14                   │
│ Signed up 12 Dec · waiting 2 d       │ │ Note ____________________________________________   │
│ Helper checks:                       │ │ [Reject document]              [Verify document ✓]   │
│ ✓ Age 18+  ✓ MFS format              │ └──────────────────────────────────────────────────────┘
│ ⚠ Same MFS as "Karim Traders"        │
│ Previous decisions (audit)           │
└──────────────────────────────────────┘
Sticky footer: [Reject shop]   [Request changes (1 doc rejected)]   [Approve shop] (disabled until 3 ✓)
```
- Keyboard: `1/2/3` switch documents, `V` verify, `R` reject (opens note), `A` approve (opens confirm). Show a
  shortcut legend with `?`.
- The Approve button explains why it is disabled ("2 of 3 documents verified").
- Claim banner: "You are reviewing this shop until 11:12" / "Being reviewed by S. Akter — view only".

### 5.4 Shop directory and detail

Directory: filter bar (status, community, group, has active loan, has default) + table + cursor pagination
("Load more", 50 per page). Detail: header card (name EN/BN, status chip, community, joined, actions on the right:
Suspend / Reinstate / Send notice), then tabs (Profile, Documents, Team, Wallet, Loans, Group & savings, Evidence,
Notifications, Activity). Tabs are URL-driven (`?tab=`), each loads its own data (no giant single query).

Suspended shops show an amber banner across the detail page with the reason, who suspended and when.

### 5.5 Loans monitor and loan detail

Monitor: filter chips row (Live bidding · Agreed · Repaying · Overdue · In grace · Defaulted · Stuck) + table. Amount
right-aligned, tabular. Overdue days in red.

Detail: header (borrower → supplier, amount, status, test-ledger tag, terms hash in mono with copy button), then:
1. **Timeline** — vertical list, newest at the bottom, each event: icon, actor (shop name / Rate engine / Clearing /
   System / Admin), human sentence ("Round 2 closed: 3 guarantors cover 100 %"), time, expandable raw payload.
2. Side panel: guarantors table (share, rate, consent ✓), disbursement gates (10 rows ✓/✗), repayment progress bar
   (paid / owed, values from the stored plan), reschedule card, default settlement card.
3. Stuck banner + "Settle now" / "Cancel request" buttons only when F-10 conditions hold.

### 5.6 Kendra

Centre card (chief, meeting weekday, groups count, attendance % last 4 meetings) → groups table (name, chair, active
members x/5, status, fund ৳, advances outstanding). Group detail: members list with role and status, fund entries,
advances, meetings attendance grid (members × last 8 meetings, ✓ / ✗). Action buttons as in W-07.

### 5.7 Ledger

Search form (shop, kind multi-select, direction, amount range, dates, reference) + results table (time, shop, kind,
direction arrow ↑ IN green / ↓ OUT red, amount, balance after, reference in mono). Reconciliation panel at the top:
"Last check 10:20 by R. Ahmed · 0 mismatches" + "Run check".

### 5.8 System

Three health cards, a cron card (last 10 runs table: time, trigger CRON/MANUAL, checked, failed), feature-flags card
(name + on/off only).

### 5.9 Audit log

Table: time, admin, role, action, target (link), reason (truncated). Row expands to a before/after diff (two columns,
changed keys highlighted). Filters: admin, action, target type, target id, date range. Read-only, no delete.

### 5.10 Notices

Form: audience selector (one shop / group / community), title EN, title BN, body EN, body BN, live preview of how
the bell item looks in the shop app (reuse the notification item markup from `src/app/page.tsx`'s bell), recipient
count, "Send" → confirm dialog.

## 6. Shared components to build (`src/components/admin/`)

| Component | Purpose |
| --- | --- |
| `AdminShell` | Sidebar + top bar + Admin-mode marker; receives the admin's role to hide nav items |
| `AdminTable` | Sortable header, sticky header, row hover, empty state, loading skeleton, cursor "Load more" |
| `FilterBar` / `FilterChip` | URL-synced filters (`useSearchParams`) |
| `AdminStatusChip` | One map from status → colour (§2) |
| `MoneyCell` | `taka()` + tabular + optional Test-ledger tag |
| `MaskedField` | Shows masked value + Reveal (calls reveal API, shows the value for 60 s, then re-masks) |
| `ConfirmActionDialog` | Title, plain-language effect ("This will stop Rahim Store from requesting money"), reason textarea (5–500 chars, counter), optional bilingual fields, confirm button text that repeats the action ("Suspend shop"), disabled until valid; focus-trapped |
| `DocumentViewer` | Image/PDF viewer with zoom/rotate; PDF via `<iframe>`/`<object>` to the admin stream URL (no new dependency) |
| `Timeline` | Event list for loans and audit history |
| `KpiTile`, `HealthCard` | Dashboard tiles |
| `JsonView` | Collapsible pretty JSON for raw payloads (plain `<pre>`; no dependency) |

Reuse from the shop app where possible: `Icons.tsx`, `format.ts` helpers, notification item markup, card classes.

## 7. States every screen must handle

| State | Pattern |
| --- | --- |
| Loading | Skeleton rows/tiles (no spinners over whole page) |
| Empty | One sentence + the next useful link |
| Error (fetch failed) | Inline card: what failed, "Try again", request id for support |
| Engine down | Amber banner on pages that need live engine figures; stored data still shows |
| 403 (role lacks action) | Buttons hidden; if reached by URL, a "You don't have access to this action" card |
| Conflict (409) | Toast: "Someone already changed this. Refreshed." and reload the row |
| Stale | "Last refreshed hh:mm" + refresh button on every list |
| Success | Toast bottom-right, 4 s, with "View in audit log" link |

## 8. Accessibility

- WCAG 2.1 AA contrast (the DESIGN.md tokens meet it on `--surface-card`; check any new tint pairing).
- All actions reachable by keyboard; visible focus ring (`--accent-border`); dialogs trap focus and return it.
- Tables use real `<table>`, `<th scope>`; sortable headers are buttons with `aria-sort`.
- Status is never colour-only: chips carry text; health dots carry a label.
- `lang="bn"` on Bangla text spans so screen readers switch voice; Bangla line-height ≥ 1.6.
- Toasts in an `aria-live="polite"` region.

## 9. Copy and language rules

- Admin chrome: English label with Bangla secondary where space allows (nav: "Shops · দোকান").
- Text that reaches a shop (rejection reason, request-changes note, notices) — the dialog has **EN and BN fields**;
  BN is required for notices and broadcasts; for review notes BN is optional but recommended, and the notification
  template wraps the note in bilingual framing text (W-02 table).
- Plain words, no jargon to shops ("paused" not "suspended" in Bangla/English shop copy; "suspended" is fine in
  admin chrome).
- Dates: `12 Dec 2026, 10:14` in admin tables (Asia/Dhaka time zone, shown once in the footer). Relative times
  ("2 d 4 h") for queues.
- Money: `৳ 45,462.33` style via `taka(n, "en", 2)`; never round in display unless the column says "≈".
