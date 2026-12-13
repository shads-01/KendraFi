"use client";

import { useCallback, useEffect, useState } from "react";
import { Icon } from "@/components/Icons";
import { loadErrorText } from "@/components/PeerBiddingRoom";
import { taka } from "@/components/PeerSettlement";
import type { UiLang } from "@/data/kendraData";

// ---------------------------------------------------------------- GET /api/groups (src/lib/kendra-groups.ts groupOverview)

type Member = { id: string; shopName: string; ownerName: string; role: "CHAIR" | "MEMBER"; status: "ACTIVE" | "INVITED"; isYou: boolean };
type Entry = { id: string; kind: string; direction: "IN" | "OUT"; amountBdt: number; balanceAfterBdt: number; reference: string; note: string | null; at: string };
type Overview = {
  hasShop: boolean;
  rules: {
    groups: { min_members_to_activate: number; max_members: number; invite_hours: number };
    savings: { weekly_min_bdt: number; max_deposit_bdt: number; group_fund_share_bps: number };
    status: string;
  };
  group: {
    id: string; name: string; status: "FORMING" | "ACTIVE"; isChair: boolean; fundBdt: number; members: Member[];
    memberLoans: { loanRequestId: string; borrowerName: string; arrearsBdt: number | null; outstandingBdt: number | null; standing: string | null }[];
  } | null;
  invites: { groupId: string; name: string; chair: string; status: string; expiresAt: string }[];
  centre: {
    id: string; name: string; isChief: boolean; canRecord: boolean;
    groups: { id: string; name: string; status: string; chairId: string; members: { id: string; shopName: string; role: string }[] }[];
    meetings: { id: string; heldOn: string; note: string | null; present: number; total: number; youWere: boolean | null }[];
  } | null;
  attendance: { present: number; absent: number };
  savings: { balanceBdt: number; locked: boolean; entries: Entry[]; fundEntries: Entry[] };
  advances: { id: string; loanRequestId: string; amountBdt: number; repaidBdt: number; at: string }[];
  ceiling: { cycle: number; ceiling_bdt: number; next_if_on_time_bdt: number; max_ceiling_bdt: number; blocked: boolean; steps: { outcome: string; ceiling_bdt: number }[] } | null;
};
type CommunityShop = { id: string; shopName: string; ownerName: string; isYou: boolean };

const ERRORS: Record<string, [string, string]> = {
  already_in_group: ["You are already in a group.", "আপনি আগেই একটি দলে আছেন।"],
  member_not_available: ["One of the shops is not approved or is already in a group.", "একটি দোকান অনুমোদিত নয় বা আগেই অন্য দলে আছে।"],
  invalid_members: ["Pick between 1 and 4 neighbour shops.", "১ থেকে ৪টি প্রতিবেশী দোকান বেছে নিন।"],
  invalid_name: ["Give the group a name (3–40 characters).", "দলের একটি নাম দিন (৩–৪০ অক্ষর)।"],
  centre_full: ["Your centre already has the most groups allowed.", "আপনার কেন্দ্রে সর্বোচ্চ সংখ্যক দল আছে।"],
  group_full: ["The group is full.", "দল পূর্ণ।"],
  invite_expired: ["This invitation has expired.", "এই আমন্ত্রণের মেয়াদ শেষ।"],
  no_active_group: ["Savings start once your group is active.", "দল সক্রিয় হলে সঞ্চয় শুরু হবে।"],
  insufficient_balance: ["Your wallet balance is too low. Add money from your profile first.", "ওয়ালেটে যথেষ্ট টাকা নেই। আগে প্রোফাইল থেকে টাকা যোগ করুন।"],
  insufficient_savings: ["You do not have that much in savings.", "আপনার সঞ্চয়ে এত টাকা নেই।"],
  savings_locked: ["Savings are locked while you are repaying a loan.", "ঋণ শোধ চলাকালীন সঞ্চয় তোলা যাবে না।"],
  invalid_amount: ["Enter an amount within the limits.", "সীমার মধ্যে পরিমাণ লিখুন।"],
  no_arrears: ["This member is not behind.", "এই সদস্যের কোনো বকেয়া নেই।"],
  fund_insufficient: ["The group fund is empty.", "দলের তহবিল খালি।"],
  over_advance: ["That is more than you owe the fund.", "এটা তহবিলের পাওনার চেয়ে বেশি।"],
  meeting_exists: ["A meeting is already recorded for that day.", "সেই দিনের সভা আগেই লেখা হয়েছে।"],
  invalid_date: ["Pick a day in the last two weeks.", "গত দুই সপ্তাহের একটি দিন বেছে নিন।"],
  chief_or_chair_only: ["Only the centre chief or a group chair records meetings.", "শুধু কেন্দ্রপ্রধান বা দলপ্রধান সভা লিখতে পারেন।"],
  no_active_groups: ["No active group in the centre yet.", "কেন্দ্রে এখনো কোনো সক্রিয় দল নেই।"],
  rate_engine_unavailable: ["The rate engine is not reachable. Try again.", "রেট ইঞ্জিনে পৌঁছানো যায়নি। আবার চেষ্টা করুন।"],
};

const KIND: Record<string, [string, string]> = {
  DEPOSIT: ["Weekly savings", "সাপ্তাহিক সঞ্চয়"],
  WITHDRAW: ["Withdrawn to wallet", "ওয়ালেটে তোলা"],
  FUND_IN: ["Share of a member's savings", "সদস্যের সঞ্চয়ের অংশ"],
  FUND_COVER: ["Paid a member's arrears", "সদস্যের বকেয়া পরিশোধ"],
  ADVANCE_REPAID: ["Advance paid back", "অগ্রিম ফেরত"],
};

async function send(url: string, body: unknown) {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { ok: res.ok, json: await res.json().catch(() => null) };
}

/** ADR-0009: the shop's Grameen life: its group, the Kendra centre and its weekly meetings, savings and the group fund. */
export function KendraScreen({ lang }: { lang: UiLang }) {
  const bn = lang === "bn";
  const t = (en: string, bnText: string) => (bn ? bnText : en);
  const say = (code: string) => (ERRORS[code] ? ERRORS[code][bn ? 1 : 0] : code);
  const [data, setData] = useState<Overview | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [tab, setTab] = useState<"group" | "centre" | "savings">("group");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/groups", { cache: "no-store" });
      const json = await res.json().catch(() => null);
      if (!res.ok) return setLoadErr(String(json?.error ?? res.status));
      setLoadErr(null);
      setData(json);
    } catch {
      setLoadErr("network");
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const act = async (url: string, body: unknown, okText: string) => {
    setBusy(true);
    setErr(null);
    setDone(null);
    const { ok, json } = await send(url, body);
    if (ok) {
      setDone(okText);
      await load();
    } else setErr(String(json?.error ?? "error"));
    setBusy(false);
    return ok;
  };

  return (
    <main className="kf-page" aria-label="Kendra">
      <section className="kf-command-grid kf-command-grid--single">
        <article className="kf-stage-card" data-testid="kendra-page">
          <header className="kf-stage-head">
            <div className="kf-stage-title-wrap">
              <span className="kf-stage-num kf-tabular">{t("Kendra · Group, centre and savings", "কেন্দ্র · দল, সভা ও সঞ্চয়")}</span>
              <h2 className="kf-stage-title">{t("Borrow, save and meet together", "একসাথে ঋণ, সঞ্চয় ও সভা")}</h2>
            </div>
            <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" onClick={() => void load()} aria-label={t("Refresh", "রিফ্রেশ")}>
              <Icon name="refresh" size={15} />
            </button>
          </header>

          <div className="kf-alert-banner is-info kf-ledger-banner" role="note">
            <Icon name="lock" size={16} />
            <div>
              <strong>{t("Grameen-style group lending · test ledger", "গ্রামীণ ধাঁচের দলীয় ঋণ · টেস্ট লেজার")}</strong>
              <p>{t(
                "Neighbour shops form a group with a chair; the groups of a market form its Kendra, which meets every week. Members save weekly, guarantee each other's loans, and the ceiling grows with every loan repaid on time. Savings are KendraFi ledger rows, not real money. The limits are proposed (ADR-0009).",
                "প্রতিবেশী দোকানগুলো একজন প্রধানসহ দল গড়ে; বাজারের দলগুলো মিলে কেন্দ্র, যা প্রতি সপ্তাহে সভা করে। সদস্যরা সাপ্তাহিক সঞ্চয় করেন, একে অপরের ঋণের জামিন দেন, আর সময়মতো শোধ করলে ঋণসীমা বাড়ে। সঞ্চয় KendraFi লেজারের রেকর্ড, আসল টাকা নয়। সীমাগুলো প্রস্তাবিত (ADR-0009)।",
              )}</p>
            </div>
          </div>

          {!data && !loadErr && <p className="kf-custom-note" aria-live="polite">{t("Loading…", "লোড হচ্ছে…")}</p>}
          {loadErr && <p className="kf-shoploan-error" role="alert">{loadErrorText(loadErr, bn, { en: "your group", bn: "আপনার দল" })}</p>}
          {data && !data.hasShop && <p className="kf-custom-note">{t("Register your shop first.", "আগে আপনার দোকান নিবন্ধন করুন।")}</p>}

          {data?.hasShop && (
            <>
              <div className="kf-bidlog-chips" role="tablist" aria-label={t("Kendra sections", "কেন্দ্রের অংশ")}>
                {([["group", "My group", "আমার দল"], ["centre", "Centre & meetings", "কেন্দ্র ও সভা"], ["savings", "Savings & fund", "সঞ্চয় ও তহবিল"]] as const).map(([id, en, bnText]) => (
                  <button key={id} type="button" role="tab" aria-selected={tab === id} className={`kf-chip-btn ${tab === id ? "is-active" : ""}`}
                    onClick={() => { setTab(id); setErr(null); setDone(null); }} data-testid={`kendra-tab-${id}`}>
                    {t(en, bnText)}
                  </button>
                ))}
              </div>
              {done && <p className="kf-text-valid" role="status">{done}</p>}
              {err && <p className="kf-shoploan-error" role="alert">{say(err)}</p>}
              {tab === "group" && <GroupTab d={data} bn={bn} busy={busy} act={act} />}
              {tab === "centre" && <CentreTab d={data} bn={bn} busy={busy} act={act} />}
              {tab === "savings" && <SavingsTab d={data} bn={bn} busy={busy} act={act} />}
            </>
          )}
        </article>
      </section>
    </main>
  );
}

type Act = (url: string, body: unknown, okText: string) => Promise<boolean>;

function GroupTab({ d, bn, busy, act }: { d: Overview; bn: boolean; busy: boolean; act: Act }) {
  const t = (en: string, bnText: string) => (bn ? bnText : en);
  const [shops, setShops] = useState<CommunityShop[] | null>(null);
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const g = d.group;
  const rules = d.rules.groups;
  useEffect(() => {
    fetch("/api/team/community", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null))
      .then((b) => setShops(Array.isArray(b?.shops) ? (b.shops as CommunityShop[]).filter((s) => !s.isYou) : []))
      .catch(() => setShops([]));
  }, []);
  const inGroups = new Set(d.centre?.groups.flatMap((x) => x.members.map((m) => m.id)) ?? []);
  const taken = new Set(g?.members.map((m) => m.id) ?? []);
  const free = (shops ?? []).filter((s) => !inGroups.has(s.id) && !taken.has(s.id));
  const seats = g ? rules.max_members - g.members.length : rules.max_members - 1;
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length < seats ? [...p, id] : p));
  const c = d.ceiling;

  const picker = free.length === 0 ? (
    <p className="kf-shoploan-muted">{t("No free shops in your community right now.", "এখন আপনার কমিউনিটিতে কোনো দলহীন দোকান নেই।")}</p>
  ) : (
    <ul className="kf-guarantor-picker" data-testid="group-picker">
      {free.map((s) => (
        <li key={s.id} className={picked.includes(s.id) ? "is-picked" : ""}>
          <label>
            <input type="checkbox" checked={picked.includes(s.id)} disabled={busy || (!picked.includes(s.id) && picked.length >= seats)} onChange={() => toggle(s.id)} aria-label={`Invite ${s.shopName}`} />
            <span className="kf-guarantor-who"><strong>{s.shopName}</strong><small>{s.ownerName}</small></span>
          </label>
        </li>
      ))}
    </ul>
  );

  return (
    <>
      {c && (
        <dl className="kf-bidlog-stats" role="list" data-testid="ceiling">
          <div role="listitem"><span>{t("Loan cycle", "ঋণ চক্র")}</span><strong className="kf-tabular">{c.cycle}</strong></div>
          <div role="listitem"><span>{t("Your loan ceiling now", "এখন আপনার ঋণসীমা")}</span><strong className={`kf-tabular ${c.blocked ? "kf-text-danger" : "kf-text-valid"}`}>{c.blocked ? t("Blocked after a default", "খেলাপির পর বন্ধ") : taka(c.ceiling_bdt)}</strong></div>
          <div role="listitem"><span>{t("After an on-time loan", "সময়মতো শোধের পর")}</span><strong className="kf-tabular">{taka(c.next_if_on_time_bdt)}</strong></div>
          <div role="listitem"><span>{t("Highest possible", "সর্বোচ্চ")}</span><strong className="kf-tabular">{taka(c.max_ceiling_bdt)}</strong></div>
        </dl>
      )}

      {d.invites.length > 0 && (
        <section className="kf-room-consent" data-testid="group-invites">
          <strong>{t("Invitations", "আমন্ত্রণ")}</strong>
          {d.invites.map((i) => (
            <div key={i.groupId} className="kf-cnp-toolbar">
              <span>{t(`${i.chair} invites you to "${i.name}"`, `${i.chair} আপনাকে "${i.name}" দলে ডেকেছেন`)}</span>
              <div className="kf-shoploan-actions">
                <button type="button" className="kf-btn kf-btn--primary kf-btn--sm" disabled={busy || !!g} onClick={() => void act(`/api/groups/${i.groupId}`, { action: "accept" }, t("You joined the group.", "আপনি দলে যোগ দিয়েছেন।"))} data-testid="invite-accept">
                  <Icon name="check" size={15} /><span>{t("Join", "যোগ দিন")}</span>
                </button>
                <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" disabled={busy} onClick={() => void act(`/api/groups/${i.groupId}`, { action: "decline" }, t("Invitation declined.", "আমন্ত্রণ প্রত্যাখ্যাত।"))}>
                  {t("Decline", "না")}
                </button>
              </div>
            </div>
          ))}
        </section>
      )}

      {g ? (
        <section data-testid="my-group">
          <div className="kf-cnp-toolbar">
            <span className="kf-meta-label">{g.name}</span>
            <span className={`kf-badge kf-badge--${g.status === "ACTIVE" ? "valid" : "warn"}`}>
              {g.status === "ACTIVE" ? t("Active", "সক্রিয়") : t(`Forming: needs ${rules.min_members_to_activate} members`, `গঠন চলছে: ${rules.min_members_to_activate} জন সদস্য লাগবে`)}
            </span>
          </div>
          <table className="kf-table">
            <thead><tr><th scope="col">{t("Shop", "দোকান")}</th><th scope="col">{t("Owner", "মালিক")}</th><th scope="col">{t("Role", "ভূমিকা")}</th><th scope="col">{t("Status", "অবস্থা")}</th></tr></thead>
            <tbody>
              {g.members.map((m) => (
                <tr key={m.id} className={m.isYou ? "is-you" : undefined}>
                  <td className="kf-ellipsis">{m.isYou ? t("You", "আপনি") : m.shopName}</td>
                  <td className="kf-ellipsis">{m.ownerName}</td>
                  <td>{m.role === "CHAIR" ? t("Chair", "প্রধান") : t("Member", "সদস্য")}</td>
                  <td>{m.status === "ACTIVE" ? t("Joined", "যোগ দিয়েছেন") : t("Invited", "আমন্ত্রিত")}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="kf-shoploan-muted">{t(`Group fund: ${taka(g.fundBdt)}. When you borrow, your guarantors come from this group.`, `দলের তহবিল: ${taka(g.fundBdt)}। ঋণ নিলে জামিনদার হবেন এই দলের সদস্যরা।`)}</p>

          {g.isChair && g.memberLoans.length > 0 && (
            <section className="kf-room-split" data-testid="member-loans">
              <span className="kf-meta-label">{t("Members repaying a loan", "ঋণ শোধ করছেন এমন সদস্য")}</span>
              <ul className="kf-split-list">
                {g.memberLoans.map((l) => (
                  <li key={l.loanRequestId}>
                    <span>{l.borrowerName} · {t("behind", "বকেয়া")} {l.arrearsBdt === null ? "—" : taka(l.arrearsBdt)}</span>
                    <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" disabled={busy || !l.arrearsBdt || g.fundBdt <= 0}
                      onClick={() => void act(`/api/groups/${g.id}`, { action: "cover", loan_request_id: l.loanRequestId }, t("Arrears paid from the group fund.", "দলের তহবিল থেকে বকেয়া দেওয়া হয়েছে।"))} data-testid="fund-cover">
                      {t("Pay arrears from fund", "তহবিল থেকে বকেয়া দিন")}
                    </button>
                  </li>
                ))}
              </ul>
              <p className="kf-shoploan-muted">{t("The member owes what the fund pays back to the fund.", "তহবিল যা দেয়, সদস্যকে তা তহবিলে ফেরত দিতে হয়।")}</p>
            </section>
          )}

          {g.isChair && seats > 0 && (
            <section className="kf-room-split">
              <span className="kf-meta-label">{t(`Invite more (${seats} seats free)`, `আরও আমন্ত্রণ (${seats}টি আসন খালি)`)}</span>
              {picker}
              <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" disabled={busy || picked.length === 0}
                onClick={async () => { if (await act(`/api/groups/${g.id}`, { action: "invite", member_ids: picked }, t("Invitations sent.", "আমন্ত্রণ পাঠানো হয়েছে।"))) setPicked([]); }}>
                {t("Send invitations", "আমন্ত্রণ পাঠান")}
              </button>
            </section>
          )}
        </section>
      ) : (
        <section className="kf-room-consent" data-testid="create-group">
          <strong>{t("Start a group", "দল গঠন করুন")}</strong>
          <p className="kf-shoploan-muted">{t(
            `You become its chair. Invite up to ${rules.max_members - 1} neighbours; the group is active once ${rules.min_members_to_activate} members have joined. Invitations last ${rules.invite_hours} hours.`,
            `আপনি দলপ্রধান হবেন। সর্বোচ্চ ${rules.max_members - 1}জন প্রতিবেশীকে ডাকুন; ${rules.min_members_to_activate}জন যোগ দিলে দল সক্রিয় হবে। আমন্ত্রণ ${rules.invite_hours} ঘণ্টা থাকে।`)}</p>
          <input className="kf-custom-input" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} placeholder={t("Group name, e.g. Rice Lane Traders", "দলের নাম, যেমন: চাল গলির ব্যবসায়ী")} aria-label="Group name" />
          {shops === null ? <p className="kf-shoploan-muted">{t("Loading shops…", "দোকান লোড হচ্ছে…")}</p> : picker}
          <button type="button" className="kf-btn kf-btn--primary kf-btn--sm" disabled={busy || name.trim().length < 3 || picked.length === 0}
            onClick={async () => { if (await act("/api/groups", { name, member_ids: picked }, t("Group created. Invitations sent.", "দল তৈরি হয়েছে। আমন্ত্রণ পাঠানো হয়েছে।"))) setPicked([]); }} data-testid="create-group-submit">
            <Icon name="users" size={15} /><span>{t("Create group and invite", "দল তৈরি করে আমন্ত্রণ পাঠান")}</span>
          </button>
        </section>
      )}
    </>
  );
}

function CentreTab({ d, bn, busy, act }: { d: Overview; bn: boolean; busy: boolean; act: Act }) {
  const t = (en: string, bnText: string) => (bn ? bnText : en);
  const c = d.centre;
  const [day, setDay] = useState(() => new Date().toISOString().slice(0, 10));
  const [present, setPresent] = useState<string[]>([]);
  const [note, setNote] = useState("");
  if (!c) return <p className="kf-custom-note">{t("Your market has no Kendra yet. It starts when the first group is created.", "আপনার বাজারে এখনো কেন্দ্র নেই। প্রথম দল তৈরি হলে শুরু হবে।")}</p>;
  const activeMembers = c.groups.filter((g) => g.status === "ACTIVE").flatMap((g) => g.members);
  const total = d.attendance.present + d.attendance.absent;
  return (
    <>
      <dl className="kf-bidlog-stats" role="list" data-testid="centre-stats">
        <div role="listitem"><span>{t("Centre", "কেন্দ্র")}</span><strong>{c.name}</strong></div>
        <div role="listitem"><span>{t("Groups", "দল")}</span><strong className="kf-tabular">{c.groups.length}</strong></div>
        <div role="listitem"><span>{t("Your attendance", "আপনার উপস্থিতি")}</span><strong className="kf-tabular">{total ? `${d.attendance.present} / ${total}` : "—"}</strong></div>
      </dl>
      <ul className="kf-history-loans">
        {c.groups.map((g) => (
          <li key={g.id} className="kf-history-loan">
            <div className="kf-history-loan-head">
              <div><strong>{g.name}</strong><small>{g.members.map((m) => m.shopName).join(" · ")}</small></div>
              <span className={`kf-badge kf-badge--${g.status === "ACTIVE" ? "valid" : "warn"}`}>{g.status === "ACTIVE" ? t("Active", "সক্রিয়") : t("Forming", "গঠন চলছে")}</span>
            </div>
          </li>
        ))}
      </ul>

      {c.canRecord && activeMembers.length > 0 && (
        <section className="kf-room-consent" data-testid="record-meeting">
          <strong>{t("Record this week's meeting", "এই সপ্তাহের সভা লিখুন")}</strong>
          <input type="date" className="kf-custom-input" value={day} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setDay(e.target.value)} aria-label="Meeting day" />
          <ul className="kf-guarantor-picker">
            {activeMembers.map((m) => (
              <li key={m.id} className={present.includes(m.id) ? "is-picked" : ""}>
                <label>
                  <input type="checkbox" checked={present.includes(m.id)} onChange={() => setPresent((p) => (p.includes(m.id) ? p.filter((x) => x !== m.id) : [...p, m.id]))} aria-label={`${m.shopName} present`} />
                  <span className="kf-guarantor-who"><strong>{m.shopName}</strong><small>{t("present", "উপস্থিত")}</small></span>
                </label>
              </li>
            ))}
          </ul>
          <input className="kf-custom-input" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t("Note (optional)", "মন্তব্য (ঐচ্ছিক)")} aria-label="Meeting note" />
          <button type="button" className="kf-btn kf-btn--primary kf-btn--sm" disabled={busy}
            onClick={async () => { if (await act("/api/centre/meetings", { held_on: day, present_ids: present, note }, t("Meeting recorded.", "সভা লেখা হয়েছে।"))) { setPresent([]); setNote(""); } }} data-testid="record-meeting-submit">
            <Icon name="calendar" size={15} /><span>{t(`Save: ${present.length} of ${activeMembers.length} present`, `সংরক্ষণ: ${activeMembers.length}জনের মধ্যে ${present.length}জন উপস্থিত`)}</span>
          </button>
        </section>
      )}

      <section aria-label={t("Meetings", "সভা")}>
        <span className="kf-meta-label">{t("Recent meetings", "সাম্প্রতিক সভা")}</span>
        {c.meetings.length === 0 ? <p className="kf-shoploan-muted">{t("No meetings recorded yet.", "এখনো কোনো সভা লেখা হয়নি।")}</p> : (
          <ul className="kf-split-list" data-testid="meetings">
            {c.meetings.map((m) => (
              <li key={m.id}>
                <span>{new Date(`${m.heldOn}T00:00:00Z`).toLocaleDateString(bn ? "bn-BD" : "en-GB")}{m.note ? ` · ${m.note}` : ""}
                  {m.youWere !== null && <> · {m.youWere ? t("you came", "আপনি ছিলেন") : t("you were absent", "আপনি ছিলেন না")}</>}</span>
                <strong className="kf-tabular">{m.present} / {m.total}</strong>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

function SavingsTab({ d, bn, busy, act }: { d: Overview; bn: boolean; busy: boolean; act: Act }) {
  const t = (en: string, bnText: string) => (bn ? bnText : en);
  const rules = d.rules.savings;
  const [dep, setDep] = useState(String(rules.weekly_min_bdt));
  const [wd, setWd] = useState("");
  const [adv, setAdv] = useState("");
  // Display only: what is still owed per advance, from the stored amount and repaid columns.
  const owed = d.advances.reduce((n, a) => n + (a.amountBdt - a.repaidBdt), 0);
  const list = (entries: Entry[]) => entries.length === 0 ? <p className="kf-shoploan-muted">{t("Nothing yet.", "এখনো কিছু নেই।")}</p> : (
    <ol className="kf-split-list">
      {entries.map((e) => (
        <li key={e.id}>
          <span>{new Date(e.at).toLocaleDateString(bn ? "bn-BD" : "en-GB")} · {KIND[e.kind] ? KIND[e.kind][bn ? 1 : 0] : e.kind} · {e.reference}</span>
          <strong className={`kf-tabular ${e.direction === "IN" ? "kf-text-valid" : "kf-text-danger"}`}>{e.direction === "IN" ? "+" : "−"}{taka(e.amountBdt)}</strong>
        </li>
      ))}
    </ol>
  );
  return (
    <>
      <dl className="kf-bidlog-stats" role="list" data-testid="savings-stats">
        <div role="listitem"><span>{t("Your savings", "আপনার সঞ্চয়")}</span><strong className="kf-tabular kf-text-valid">{taka(d.savings.balanceBdt)}</strong></div>
        <div role="listitem"><span>{t("Group fund", "দলের তহবিল")}</span><strong className="kf-tabular">{d.group ? taka(d.group.fundBdt) : "—"}</strong></div>
        <div role="listitem"><span>{t("You owe the fund", "তহবিলে আপনার দেনা")}</span><strong className="kf-tabular">{taka(owed)}</strong></div>
      </dl>

      <section className="kf-room-consent" data-testid="savings-deposit">
        <strong>{t("Weekly savings", "সাপ্তাহিক সঞ্চয়")}</strong>
        <p className="kf-shoploan-muted">{t(
          `At least ${taka(rules.weekly_min_bdt)} a week from your wallet. ${rules.group_fund_share_bps / 100}% goes to the group fund, the rest to your own savings.`,
          `প্রতি সপ্তাহে ওয়ালেট থেকে কমপক্ষে ${taka(rules.weekly_min_bdt)}। ${rules.group_fund_share_bps / 100}% যায় দলের তহবিলে, বাকিটা আপনার নিজের সঞ্চয়ে।`)}</p>
        <div className="kf-shoploan-actions">
          <input type="number" className="kf-custom-input kf-repay-input" min={rules.weekly_min_bdt} max={rules.max_deposit_bdt} step={0.01} value={dep} onChange={(e) => setDep(e.target.value)} aria-label="Deposit amount" />
          <button type="button" className="kf-btn kf-btn--primary kf-btn--sm" disabled={busy || !d.group || d.group.status !== "ACTIVE"}
            onClick={() => void act("/api/savings", { action: "deposit", amount_bdt: Number(dep) }, t("Saved.", "সঞ্চয় হয়েছে।"))} data-testid="savings-deposit-submit">
            {t("Save now", "এখন সঞ্চয় করুন")}
          </button>
        </div>
        <div className="kf-shoploan-actions">
          <input type="number" className="kf-custom-input kf-repay-input" min={0.01} step={0.01} value={wd} onChange={(e) => setWd(e.target.value)} aria-label="Withdraw amount" placeholder={t("Amount", "পরিমাণ")} />
          <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" disabled={busy || !wd || d.savings.locked}
            onClick={async () => { if (await act("/api/savings", { action: "withdraw", amount_bdt: Number(wd) }, t("Moved to your wallet.", "ওয়ালেটে নেওয়া হয়েছে।"))) setWd(""); }}>
            {t("Withdraw to wallet", "ওয়ালেটে তুলুন")}
          </button>
        </div>
        {d.savings.locked && <small className="kf-shoploan-muted">{t("Savings are locked while you repay a loan.", "ঋণ শোধ চলাকালীন সঞ্চয় তোলা বন্ধ।")}</small>}
      </section>

      {owed > 0 && (
        <section className="kf-room-consent" data-testid="advance-repay">
          <strong>{t("Pay back the group fund", "দলের তহবিলে ফেরত দিন")}</strong>
          <div className="kf-shoploan-actions">
            <input type="number" className="kf-custom-input kf-repay-input" min={0.01} step={0.01} value={adv} onChange={(e) => setAdv(e.target.value)} aria-label="Advance repayment" placeholder={taka(owed)} />
            <button type="button" className="kf-btn kf-btn--primary kf-btn--sm" disabled={busy || !adv}
              onClick={async () => { if (await act("/api/savings", { action: "repay_advance", amount_bdt: Number(adv) }, t("Paid back to the fund.", "তহবিলে ফেরত দেওয়া হয়েছে।"))) setAdv(""); }}>
              {t("Pay back", "ফেরত দিন")}
            </button>
          </div>
        </section>
      )}

      <section aria-label={t("Your savings history", "আপনার সঞ্চয়ের ইতিহাস")}>
        <span className="kf-meta-label">{t("Your savings", "আপনার সঞ্চয়")}</span>
        {list(d.savings.entries)}
      </section>
      {d.group && (
        <section aria-label={t("Group fund history", "দলের তহবিলের ইতিহাস")}>
          <span className="kf-meta-label">{t("Group fund", "দলের তহবিল")}</span>
          {list(d.savings.fundEntries)}
        </section>
      )}
    </>
  );
}
