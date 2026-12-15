// Single source of truth for platform-admin authorization (admin-panel P0, ADR-0010).
// Deliberately separate from the shop-team RBAC (src/lib/rbac.ts): shop-team roles
// never grant platform authority and platform roles never grant shop-team actions.
// docs/permissions.md mirrors this matrix — a drift test keeps the two in sync.
// Every admin page/route asks canAdmin(); unknown roles and unknown actions fail
// closed. No resource-aware special cases in P0.

export const ADMIN_ROLES = ["SUPER_ADMIN", "REVIEWER", "SUPPORT", "AUDITOR"] as const;
export type AdminRole = (typeof ADMIN_ROLES)[number];

export const ADMIN_ACTIONS = [
  "dashboard:read",
  "shop:read",
  "pii:reveal",
  "kyb:read",
  "kyb:read_document",
  "kyb:review",
  "kyb:decide",
  "shop:suspend",
  "shop:reinstate",
  "loan:read",
  "kendra:read",
  "ledger:read",
  "notice:read",
  "audit:read",
  "audit:read_own",
  "system:read",
  "mfa:manage",
] as const;
export type AdminAction = (typeof ADMIN_ACTIONS)[number];

/**
 * The platform-admin matrix, rows exactly as design §8. Roles without
 * `audit:read` still see their own audit rows via `audit:read_own`; the
 * activity endpoint resolves that scope from this matrix, not from
 * scattered role comparisons.
 */
export const ADMIN_PERMISSIONS_MATRIX: Record<AdminAction, readonly AdminRole[]> = {
  "dashboard:read": ADMIN_ROLES,
  "shop:read": ADMIN_ROLES,
  "pii:reveal": ["SUPER_ADMIN", "REVIEWER", "SUPPORT"],
  "kyb:read": ["SUPER_ADMIN", "REVIEWER", "AUDITOR"],
  "kyb:read_document": ["SUPER_ADMIN", "REVIEWER"],
  "kyb:review": ["SUPER_ADMIN", "REVIEWER"],
  "kyb:decide": ["SUPER_ADMIN", "REVIEWER"],
  "shop:suspend": ["SUPER_ADMIN", "SUPPORT"],
  "shop:reinstate": ["SUPER_ADMIN"],
  "loan:read": ADMIN_ROLES,
  "kendra:read": ADMIN_ROLES,
  "ledger:read": ["SUPER_ADMIN", "SUPPORT", "AUDITOR"],
  "notice:read": ["SUPER_ADMIN", "SUPPORT"],
  "audit:read": ["SUPER_ADMIN", "AUDITOR"],
  "audit:read_own": ADMIN_ROLES,
  "system:read": ADMIN_ROLES,
  "mfa:manage": ADMIN_ROLES,
};

/**
 * Shop detail tabs → the action that gates them. The documents tab is metadata
 * under `shop:read`; byte streaming additionally requires `kyb:read_document`.
 * Evidence is metadata-only in P0. Page navigation hides inaccessible tabs, but
 * the server independently enforces the same rule.
 */
export const ADMIN_TAB_PERMISSIONS: Record<
  "profile" | "documents" | "team" | "wallet" | "loans" | "group" | "evidence" | "notifications" | "activity",
  AdminAction
> = {
  profile: "shop:read",
  documents: "shop:read",
  team: "shop:read",
  wallet: "ledger:read",
  loans: "loan:read",
  group: "kendra:read",
  evidence: "shop:read",
  notifications: "notice:read",
  activity: "audit:read_own",
};

/**
 * `canAdmin(role, action)` — the single platform-admin authorization decision.
 * Unknown roles, shop-team roles, and unknown actions all fail closed.
 */
export function canAdmin(role: string, action: AdminAction): boolean {
  if (!(ADMIN_ROLES as readonly string[]).includes(role)) return false;
  if (!(ADMIN_ACTIONS as readonly string[]).includes(action)) return false;
  return ADMIN_PERMISSIONS_MATRIX[action].includes(role as AdminRole);
}
