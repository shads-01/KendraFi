"use client";

import { useMemo, useState } from "react";
import { NOT_PRODUCED, type LiveCnpMessage, type LivePeerVote } from "../lib/execution-result";
import type { UiLang } from "../data/kendraData";

const MESSAGE_LABEL: Record<string, { en: string; bn: string; tone: string }> = {
  CFP_BROADCAST: { en: "Call for backers", bn: "জামিনের আহ্বান", tone: "neutral" },
  PROVISIONAL_BID: { en: "First bid", bn: "প্রাথমিক দর", tone: "accent" },
  DEFICIT_REALLOCATION: { en: "Gap re-shared", bn: "ঘাটতি পুনর্বণ্টন", tone: "warn" },
  REPRICE_OFFER: { en: "Fee re-offered", bn: "নতুন ফি প্রস্তাব", tone: "warn" },
  QUORUM_LOCKED: { en: "Group locked", bn: "গ্রুপ চূড়ান্ত", tone: "valid" },
  NO_DEAL: { en: "No deal", bn: "চুক্তি হয়নি", tone: "danger" },
};

const DECISION_LABEL: Record<string, { en: string; bn: string; tone: string }> = {
  SIGNED_EIP712: { en: "Signed", bn: "স্বাক্ষর করেছে", tone: "valid" },
  ABSTAINED_CV_EXCEEDED: { en: "Sat out · uneven sales", bn: "বিরত · অসম বিক্রি", tone: "danger" },
  ABSTAINED_LOW_P: { en: "Sat out · low repayment odds", bn: "বিরত · কম পরিশোধ সম্ভাবনা", tone: "danger" },
  ABSTAINED_INSUFFICIENT_EVIDENCE: { en: "Sat out · not enough evidence", bn: "বিরত · প্রমাণ কম", tone: "danger" },
  REJECTED_YIELD: { en: "Turned down the fee", bn: "ফি প্রত্যাখ্যান", tone: "warn" },
};

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
const bdt = (v: number) => `৳${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

interface BiddingLogProps {
  cnpLog: LiveCnpMessage[];
  peerVotes: LivePeerVote[];
  lang?: UiLang;
  /** Display name for a seat (the shop's own name for its seat); the id is always shown too. */
  nameFor?: (agentId: string) => string;
  /** Used for the export file names. */
  facilityId?: string;
}

/** The round-by-round bidding log of one request: filters, share by round, final votes and export. */
export function BiddingLog({ cnpLog, peerVotes, lang = "en", nameFor = (id) => id, facilityId = "run" }: BiddingLogProps) {
  const isBn = lang === "bn";
  const [agentFilter, setAgentFilter] = useState("ALL");
  const [typeFilter, setTypeFilter] = useState("ALL");

  const agents = useMemo(
    () => Array.from(new Set([...cnpLog.map((m) => m.senderAgent), ...peerVotes.map((v) => v.agentId)])).sort(),
    [cnpLog, peerVotes],
  );
  const types = useMemo(() => Array.from(new Set(cnpLog.map((m) => m.messageType))), [cnpLog]);
  const rounds = useMemo(() => Array.from(new Set(cnpLog.map((m) => m.round))).sort((a, b) => a - b), [cnpLog]);
  const shown = cnpLog.filter(
    (m) => (agentFilter === "ALL" || m.senderAgent === agentFilter) && (typeFilter === "ALL" || m.messageType === typeFilter),
  );
  // Each seat's last offered share in each round, as logged (nothing is recomputed here).
  const shareByRound = useMemo(() => {
    const grid: Record<string, Record<number, number>> = {};
    for (const m of cnpLog) {
      if (m.messageType === "CFP_BROADCAST") continue;
      (grid[m.senderAgent] ??= {})[m.round] = m.proposedAlpha;
    }
    return grid;
  }, [cnpLog]);
  const signed = peerVotes.filter((v) => v.decision === "SIGNED_EIP712").length;
  const backedShare = peerVotes.reduce((sum, v) => sum + v.alphaStar, 0);
  const label = (map: typeof MESSAGE_LABEL, key: string) => map[key] ?? { en: key, bn: key, tone: "neutral" };

  const download = (name: string, type: string, body: string) => {
    const url = URL.createObjectURL(new Blob([body], { type }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };
  const exportCsv = () => {
    const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
    const rows = [
      ["round", "agent", "message_type", "proposed_share", "proposed_yield_apr_bps", "expected_cash_utility_bdt", "detail"],
      ...cnpLog.map((m) => [m.round, m.senderAgent, m.messageType, m.proposedAlpha, m.proposedYieldAprBps, m.expectedCashUtilityBdt, m.detail]),
    ];
    download(`kendrafi-bidding-${facilityId}.csv`, "text/csv;charset=utf-8", rows.map((r) => r.map(esc).join(",")).join("\n"));
  };
  const exportJson = () =>
    download(
      `kendrafi-bidding-${facilityId}.json`,
      "application/json",
      JSON.stringify({ facility_id: facilityId, cnp_log: cnpLog, peer_votes: peerVotes }, null, 2),
    );

  return (
    <div className="kf-bidlog" data-testid="bidding-log">
      <div className="kf-bidlog-stats" role="list">
        <div role="listitem">
          <span>{isBn ? "রাউন্ড" : "Rounds"}</span>
          <strong className="kf-tabular">{rounds.length}</strong>
        </div>
        <div role="listitem">
          <span>{isBn ? "বার্তা" : "Messages"}</span>
          <strong className="kf-tabular">{cnpLog.length}</strong>
        </div>
        <div role="listitem">
          <span>{isBn ? "স্বাক্ষরকারী" : "Signed"}</span>
          <strong className="kf-tabular">
            {signed} / {peerVotes.length}
          </strong>
        </div>
        <div role="listitem">
          <span>{isBn ? "মোট জামিন" : "Backed"}</span>
          <strong className="kf-tabular">{pct(backedShare)}</strong>
        </div>
      </div>

      <div className="kf-bidlog-filters">
        <label>
          <span className="kf-meta-label">{isBn ? "দোকান" : "Shop"}</span>
          <select className="kf-custom-input" value={agentFilter} onChange={(e) => setAgentFilter(e.target.value)} aria-label={isBn ? "দোকান দিয়ে ছাঁকুন" : "Filter by shop"}>
            <option value="ALL">{isBn ? "সব দোকান" : "All shops"}</option>
            {agents.map((id) => (
              <option key={id} value={id}>
                {nameFor(id) === id ? id : `${nameFor(id)} · ${id}`}
              </option>
            ))}
          </select>
        </label>
        <div className="kf-bidlog-chips" role="group" aria-label={isBn ? "বার্তার ধরন" : "Message type"}>
          {["ALL", ...types].map((t) => (
            <button
              key={t}
              type="button"
              className={`kf-chip-btn ${typeFilter === t ? "is-active" : ""}`}
              aria-pressed={typeFilter === t}
              onClick={() => setTypeFilter(t)}
            >
              {t === "ALL" ? (isBn ? "সব" : "All") : isBn ? label(MESSAGE_LABEL, t).bn : label(MESSAGE_LABEL, t).en}
            </button>
          ))}
        </div>
        <div className="kf-bidlog-export">
          <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" onClick={exportCsv}>
            CSV
          </button>
          <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" onClick={exportJson}>
            JSON
          </button>
        </div>
      </div>

      {rounds.map((round) => {
        const inRound = shown.filter((m) => m.round === round);
        if (inRound.length === 0) return null;
        return (
          <section key={round} className="kf-bidlog-round" aria-label={`${isBn ? "রাউন্ড" : "Round"} ${round}`}>
            <header>
              <strong>
                {isBn ? "রাউন্ড" : "Round"} {round}
              </strong>
              <span className="kf-meta-label kf-tabular">
                {inRound.length} {isBn ? "বার্তা" : inRound.length === 1 ? "message" : "messages"}
              </span>
            </header>
            <ol className="kf-cnp-feed">
              {inRound.map((msg, i) => {
                const l = label(MESSAGE_LABEL, msg.messageType);
                return (
                  <li key={`${msg.senderAgent}-${msg.messageType}-${i}`} className="kf-cnp-item" data-testid="bid-message">
                    <div className="kf-cnp-item-top">
                      <span>
                        <strong>{nameFor(msg.senderAgent)}</strong>{" "}
                        <span className="kf-mono-id">{msg.senderAgent}</span>
                      </span>
                      <span className={`kf-badge kf-badge--${l.tone}`} title={msg.messageType}>
                        {isBn ? l.bn : l.en}
                      </span>
                    </div>
                    <p>{msg.detail}</p>
                    <p className="kf-cnp-meta kf-tabular">
                      {isBn ? "ভাগ" : "Share"} {pct(msg.proposedAlpha)} · {msg.proposedYieldAprBps} bps ·{" "}
                      {isBn ? "প্রত্যাশিত নিট ক্যাশ" : "expected cash utility"} {bdt(msg.expectedCashUtilityBdt)}
                    </p>
                  </li>
                );
              })}
            </ol>
          </section>
        );
      })}
      {shown.length === 0 && <p className="kf-shoploan-muted">{isBn ? "এই ছাঁকনিতে কোনো বার্তা নেই।" : "No messages match these filters."}</p>}

      {Object.keys(shareByRound).length > 0 && (
        <table className="kf-table" aria-label={isBn ? "রাউন্ড অনুযায়ী ভাগ" : "Share by round"}>
          <thead>
            <tr>
              <th scope="col">{isBn ? "দোকান" : "Shop"}</th>
              {rounds.map((r) => (
                <th key={r} scope="col" className="kf-tabular">
                  R{r}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Object.entries(shareByRound).map(([id, byRound]) => (
              <tr key={id}>
                <td>{nameFor(id)}</td>
                {rounds.map((r) => (
                  <td key={r} className="kf-tabular">
                    {byRound[r] === undefined ? "—" : (
                      <span className="kf-bidlog-bar" style={{ "--bar": `${Math.min(100, byRound[r] * 100)}%` } as React.CSSProperties}>
                        {pct(byRound[r])}
                      </span>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <table className="kf-table" aria-label={isBn ? "গ্যারান্টর ভোট" : "Guarantor votes"}>
        <thead>
          <tr>
            <th scope="col">{isBn ? "দোকান" : "Shop"}</th>
            <th scope="col">{isBn ? "ভাগ" : "Share"}</th>
            <th scope="col">{isBn ? "জামানত" : "Stake"}</th>
            <th scope="col">{isBn ? "নিট ক্যাশ" : "Cash utility"}</th>
            <th scope="col">{isBn ? "সিদ্ধান্ত" : "Decision"}</th>
          </tr>
        </thead>
        <tbody>
          {peerVotes.map((vote) => {
            const d = label(DECISION_LABEL, vote.decision);
            return (
              <tr key={vote.agentId}>
                <td>
                  {nameFor(vote.agentId)} <span className="kf-mono-id">{vote.agentId}</span>
                </td>
                <td className="kf-tabular">{pct(vote.alphaStar)}</td>
                <td className="kf-tabular">{bdt(vote.stakeBdt)}</td>
                <td className="kf-tabular">
                  {vote.expectedCashUtilityBdt === null ? NOT_PRODUCED : bdt(vote.expectedCashUtilityBdt)}
                  {vote.authorizedSubsidyBdt > 0 ? ` (+${bdt(vote.authorizedSubsidyBdt)} ${isBn ? "ওনার ভর্তুকি" : "owner subsidy"})` : ""}
                </td>
                <td>
                  <span className={`kf-badge kf-badge--${d.tone}`} title={vote.decision}>
                    {isBn ? d.bn : d.en}
                  </span>
                  {vote.abstentionReason ? <span className="kf-meta-label"> · {vote.abstentionReason}</span> : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
