# 09 · Identity: sign-up, shop onboarding, profile, team

## Sign-up and shop onboarding

```mermaid
sequenceDiagram
    actor U as New shop owner
    participant S as /signup
    participant A as POST /api/auth/signup
    participant SB as Supabase Auth
    participant DB as Postgres

    U->>S: email, password, shop form, trade licence + NID front/back
    S->>A: multipart form
    A->>A: readShopForm + checkNewShop (unique NID, community, file size ≤ 5 MB)
    A->>SB: create user
    A->>DB: organization + membership(OWNER) + shop_profiles + kyb_documents
    Note over DB: shop status = APPROVED today (auto-approval,<br/>no verification until an admin panel exists)
    A-->>U: session cookie
```

Shop status: `PENDING_REVIEW → APPROVED | REJECTED`. Only APPROVED shops can borrow, back, or be paid. KYB documents
have their own status and can be re-uploaded from the profile (`/api/profile/documents/[kind]`).

## Authorization (RBAC, src/lib/rbac.ts)

```mermaid
flowchart LR
    req["request"] --> ctx["getAuthContext<br/>Supabase session → user, org, role"]
    ctx --> can{"can(role, action)"}
    can -- no --> f403[403]
    can -- yes --> own{"resource check<br/>e.g. caller is borrower / member"}
    own -- no --> f404[403 / 404]
    own -- yes --> act[handler]
```

Roles: `OWNER > ADMIN > MEMBER > VIEWER` (matrix in `PERMISSIONS_MATRIX`, documented in `docs/permissions.md`).

## Team and community

- `/api/team/invites`, `/invites/accept`, `/members`, `/members/[userId]`, `/leave`, `/transfer-ownership`: staff of one shop.
- `/api/team/community`: approved shops in the same market (e.g. Karwan Bazar), used to pick guarantors.
- `/api/profile`, `/api/profile/password`: account page (`ProfileClient.tsx`).
