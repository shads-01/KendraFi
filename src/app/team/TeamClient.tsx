"use client";

import { useCallback, useEffect, useState } from "react";

type Member = {
  id: string;
  email: string;
  name: string | null;
  role: string;
  createdAt: string;
};

type CommunityShop = {
  id: string;
  shopName: string;
  ownerName: string;
  shopAddress: string;
  role: string;
  isYou: boolean;
};

const COMMUNITY_NAMES: Record<string, string> = { KARWAN_BAZAR: "Karwan Bazar · কারওয়ান বাজার" };

const ROLE_OPTIONS = ["ADMIN", "MEMBER", "VIEWER"] as const;
const ROLE_BADGE: Record<string, string> = {
  OWNER: "bg-[var(--kf-act)] text-[var(--kf-on-accent)]",
  ADMIN: "bg-[var(--kf-ink)] text-[var(--kf-bg)]",
  MEMBER: "bg-[var(--kf-peer)] text-[#0B2A22]",
  VIEWER: "bg-[var(--kf-surface-2)] text-[var(--kf-mute)] border border-[var(--kf-line)]",
};

/**
 * Team UI. The server (endpoints) is the source of truth for every decision;
 * OWNER/ADMIN-only controls are hidden cosmetically only.
 */
export default function TeamClient({
  myRole,
  myUserId,
  inviteToken,
}: {
  myRole: string;
  myUserId: string;
  inviteToken: string | null;
}) {
  const [members, setMembers] = useState<Member[]>([]);
  const [community, setCommunity] = useState<{ id: string; shops: CommunityShop[] } | null>(null);
  const [email, setEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<(typeof ROLE_OPTIONS)[number]>("MEMBER");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(inviteToken);

  const canManage = myRole === "OWNER" || myRole === "ADMIN";

  const loadMembers = useCallback(async () => {
    const res = await fetch("/api/team/members");
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(String((body as { error?: unknown }).error ?? "failed_to_load"));
      return;
    }
    setMembers(((body as { members?: Member[] }).members ?? []) as Member[]);
  }, []);

  useEffect(() => {
    loadMembers();
    fetch("/api/team/community")
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => b && setCommunity({ id: b.community, shops: b.shops }))
      .catch(() => undefined);
  }, [loadMembers]);

  async function send(
    url: string,
    init: RequestInit,
    onOk: (body: Record<string, unknown>) => void | Promise<void>
  ) {
    setError(null);
    setNotice(null);
    const res = await fetch(url, {
      headers: { "content-type": "application/json" },
      ...init,
    });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      setError(String(body.error ?? `error_${res.status}`));
      return;
    }
    await onOk(body);
  }

  async function acceptInvite() {
    if (!token) return;
    await send("/api/team/invites/accept", { method: "POST", body: JSON.stringify({ token }) }, async (b) => {
      setToken(null);
      setNotice(`Invite accepted — you are now ${String(b.role)}.`);
      await loadMembers();
    });
  }

  async function createInvite(e: React.FormEvent) {
    e.preventDefault();
    await send("/api/team/invites", { method: "POST", body: JSON.stringify({ email, role: inviteRole }) }, (b) => {
      setEmail("");
      setNotice(`Invite created: ${String(b.inviteUrl)}`);
      return Promise.resolve();
    });
  }

  async function changeRole(userId: string, role: string) {
    await send(`/api/team/members/${userId}`, { method: "PATCH", body: JSON.stringify({ role }) }, loadMembers);
  }

  async function removeMember(userId: string) {
    await send(`/api/team/members/${userId}`, { method: "DELETE", body: "{}" }, loadMembers);
  }

  async function transfer(userId: string) {
    await send("/api/team/transfer-ownership", { method: "POST", body: JSON.stringify({ userId }) }, async () => {
      setNotice("Ownership transferred — you are now ADMIN.");
      await loadMembers();
    });
  }

  async function leave() {
    await send("/api/team/leave", { method: "POST", body: "{}" }, async () => {
      window.location.href = "/";
    });
  }

  return (
    <div className="mt-5 space-y-4">
      {token && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--kf-good)] bg-[var(--status-valid-bg)] px-4 py-3">
          <p className="text-xs font-semibold text-[var(--kf-ink)]">You have a pending team invite.</p>
          <button
            onClick={acceptInvite}
            data-variant="accent"
            className="kf-btn-paper text-xs"
          >
            Accept invite
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-xs font-bold text-[var(--kf-accent-ink)] bg-[var(--status-danger-bg)] border border-[var(--status-danger-border)] rounded-lg px-3 py-2">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="text-xs font-semibold text-[var(--kf-good)] bg-[var(--status-valid-bg)] border border-[var(--status-valid-border)] rounded-lg px-3 py-2 break-all">
          {notice}
        </p>
      )}

      {community && (
        <section aria-labelledby="kf-community" className="space-y-2">
          <h2 id="kf-community" className="text-sm font-extrabold text-[var(--kf-ink)]">
            Community · কমিউনিটি: {COMMUNITY_NAMES[community.id] ?? community.id}{" "}
            <span className="font-semibold text-[var(--kf-mute)]">· {community.shops.length} shops</span>
          </h2>
          <div className="rounded-2xl border border-[var(--kf-line)] bg-[var(--kf-surface)] shadow-sm overflow-x-auto">
            <table className="w-full text-sm" data-testid="community-roster">
              <thead>
                <tr className="text-left text-xs font-bold text-[var(--kf-mute)] uppercase tracking-wide border-b border-[var(--kf-line)]">
                  <th className="px-4 py-3">Shop · দোকান</th>
                  <th className="px-4 py-3">Owner · মালিক</th>
                  <th className="px-4 py-3">Address · ঠিকানা</th>
                  <th className="px-4 py-3">Role</th>
                </tr>
              </thead>
              <tbody>
                {community.shops.map((s) => (
                  <tr key={s.id} className="border-b border-[var(--kf-line)]/60 last:border-0">
                    <td className="px-4 py-3 font-semibold text-[var(--kf-ink)]">
                      {s.shopName}
                      {s.isYou && <span className="ml-2 text-xs font-bold text-[var(--kf-good)]">You · আপনি</span>}
                    </td>
                    <td className="px-4 py-3 text-[var(--kf-ink)]">{s.ownerName}</td>
                    <td className="px-4 py-3 text-[var(--kf-mute)]">{s.shopAddress}</td>
                    <td className="px-4 py-3">
                      <span className={`inline-block text-xs font-bold rounded-full px-3 py-1 ${ROLE_BADGE[s.role] ?? ROLE_BADGE.VIEWER}`}>
                        {s.role}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <h2 className="text-sm font-extrabold text-[var(--kf-ink)]">Your shop&apos;s team · আপনার দোকানের দল</h2>
      <section className="rounded-2xl border border-[var(--kf-line)] bg-[var(--kf-surface)] shadow-sm overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs font-bold text-[var(--kf-mute)] uppercase tracking-wide border-b border-[var(--kf-line)]">
              <th className="px-4 py-3">Email</th>
              <th className="px-4 py-3">Role</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {members.map((m) => (
              <tr key={m.id} className="border-b border-[var(--kf-line)]/60 last:border-0">
                <td className="px-4 py-3 font-semibold text-[var(--kf-ink)]">{m.email}</td>
                <td className="px-4 py-3">
                  {canManage && m.id !== myUserId ? (
                    <select
                      value={m.role}
                      onChange={(e) => changeRole(m.id, e.target.value)}
                      aria-label={`Change role for ${m.email}`}
                      className="min-h-[38px] text-xs font-bold border border-[var(--kf-line)] rounded-lg px-2.5 py-1 bg-[var(--kf-surface-2)] text-[var(--kf-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--kf-peer)]"
                    >
                      {ROLE_OPTIONS.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span
                      className={`inline-block text-xs font-bold rounded-full px-3 py-1 ${ROLE_BADGE[m.role] ?? "bg-[var(--kf-surface-2)] text-[var(--kf-mute)]"}`}
                    >
                      {m.role}
                    </span>
                  )}
                </td>
                <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                  {myRole === "OWNER" && m.id !== myUserId && (
                    <button
                      onClick={() => transfer(m.id)}
                      className="min-h-[38px] text-xs font-bold text-[var(--kf-ink)] border border-[var(--kf-line)] rounded-lg px-2.5 py-1 hover:border-[var(--kf-peer)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--kf-peer)]"
                    >
                      Transfer ownership
                    </button>
                  )}
                  {canManage && m.id !== myUserId && (
                    <button
                      onClick={() => removeMember(m.id)}
                      className="min-h-[38px] text-xs font-bold text-[var(--kf-accent-ink)] border border-[var(--status-danger-border)] rounded-lg px-2.5 py-1 hover:bg-[var(--status-danger-bg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--kf-accent)]"
                    >
                      Remove
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {members.length === 0 && (
              <tr>
                <td colSpan={3} className="px-4 py-6 text-center text-xs font-semibold text-[var(--kf-mute)]">
                  No members loaded yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>

      {canManage && (
        <form
          onSubmit={createInvite}
          className="rounded-2xl border border-[var(--kf-line)] bg-[var(--kf-surface)] shadow-sm p-4 flex flex-wrap items-center gap-2.5"
        >
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="teammate@example.com"
            aria-label="Invite email"
            className="flex-1 min-w-[200px] min-h-[44px] text-sm border border-[var(--kf-line)] bg-[var(--kf-surface-2)] text-[var(--kf-ink)] rounded-[10px] px-3 py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--kf-peer)]"
          />
          <select
            value={inviteRole}
            onChange={(e) => setInviteRole(e.target.value as (typeof ROLE_OPTIONS)[number])}
            aria-label="Invite role"
            className="min-h-[44px] text-xs font-bold border border-[var(--kf-line)] bg-[var(--kf-surface-2)] text-[var(--kf-ink)] rounded-[10px] px-2.5 py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--kf-peer)]"
          >
            {ROLE_OPTIONS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
          <button
            type="submit"
            data-variant="accent"
            className="kf-btn-paper text-xs"
          >
            Invite
          </button>
        </form>
      )}

      <button
        onClick={leave}
        data-variant="ghost"
        className="kf-btn-paper text-xs"
      >
        Leave organization
      </button>
    </div>
  );
}
