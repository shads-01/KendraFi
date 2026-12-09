"use client";

import {
  NOT_PRODUCED,
  hasNegotiationEvidence,
  hasVerifiedProof,
  type LiveChainReceipt,
} from "../lib/execution-result";
import type { UiLang } from "../data/kendraData";

interface ExecutionEvidencePanelProps {
  receipt?: LiveChainReceipt;
  lang?: UiLang;
  variant: "cnp" | "zk" | "signatures" | "all";
}

const NOT_PRODUCED_EN = "NOT PRODUCED for this execution";
const NOT_PRODUCED_BN = "এই অনুরোধে তৈরি হয়নি";

const pct = (value: number) => `${(value * 100).toFixed(1)}%`;
const bdt = (value: number) => `৳${value.toLocaleString("en-US", { minimumFractionDigits: 2 })}`;

export function EmptyEvidence({ lang, detail }: { lang: UiLang; detail?: string }) {
  return (
    <div className="kf-empty-callout" role="note" data-testid="evidence-not-produced">
      <span className="kf-meta-label">
        {lang === "bn" ? NOT_PRODUCED_BN : NOT_PRODUCED_EN}
      </span>
      {detail ? <p>{detail}</p> : null}
    </div>
  );
}

/**
 * Renders only evidence that the active execution actually produced.
 * An empty field is shown as NOT_PRODUCED — never as sample data.
 */
export function ExecutionEvidencePanel({ receipt, lang = "en", variant }: ExecutionEvidencePanelProps) {
  const isBn = lang === "bn";
  const negotiationProduced = hasNegotiationEvidence(receipt);
  const proofProduced = hasVerifiedProof(receipt);
  const signers = receipt?.signers ?? [];

  const showCnp = variant === "cnp" || variant === "all";
  const showZk = variant === "zk" || variant === "all";
  const showSignatures = variant === "signatures" || variant === "all";

  return (
    <div data-testid="execution-evidence-panel" data-variant={variant}>
      {showCnp && (
        <section className="kf-tab-panel" aria-label={isBn ? "সিবিএনপি নেগোশিয়েশন" : "CNP negotiation"}>
          <div className="kf-cnp-toolbar">
            <span className="kf-meta-label">
              {isBn ? "৩-রাউন্ড গ্রুপ বিডিং লগ" : "3-round group bidding log"}
            </span>
            <span className="kf-badge kf-badge--neutral">
              {receipt ? receipt.status : isBn ? "চালু হয়নি" : "Not run"}
            </span>
          </div>

          {negotiationProduced && receipt ? (
            <>
              <div className="kf-cnp-feed">
                {receipt.cnpLog.map((msg, index) => (
                  <div key={`${msg.round}-${msg.senderAgent}-${index}`} className="kf-cnp-item">
                    <div className="kf-cnp-item-top">
                      <span className="kf-mono-id">
                        R{msg.round} · {msg.senderAgent} · {msg.messageType}
                      </span>
                      <span className="kf-tabular kf-cnp-share">{pct(msg.proposedAlpha)}</span>
                    </div>
                    <p>{msg.detail}</p>
                    <p className="kf-cnp-meta kf-tabular">
                      {msg.proposedYieldAprBps} bps ·{" "}
                      {isBn ? "প্রত্যাশিত ক্যাশ ইউটিলিটি" : "expected cash utility"} {bdt(msg.expectedCashUtilityBdt)}
                    </p>
                  </div>
                ))}
              </div>

              <table className="kf-table" aria-label={isBn ? "গ্যারান্টর ভোট" : "Guarantor votes"}>
                <thead>
                  <tr>
                    <th scope="col">{isBn ? "এজেন্ট" : "Agent"}</th>
                    <th scope="col">{isBn ? "ভাগ" : "Share"}</th>
                    <th scope="col">{isBn ? "জামানত" : "Stake"}</th>
                    <th scope="col">{isBn ? "নিট ক্যাশ" : "Cash utility"}</th>
                    <th scope="col">{isBn ? "সিদ্ধান্ত" : "Decision"}</th>
                  </tr>
                </thead>
                <tbody>
                  {receipt.peerVotes.map((vote) => (
                    <tr key={vote.agentId}>
                      <td>{vote.agentId}</td>
                      <td className="kf-tabular">{pct(vote.alphaStar)}</td>
                      <td className="kf-tabular">{bdt(vote.stakeBdt)}</td>
                      <td className="kf-tabular">
                        {vote.expectedCashUtilityBdt === null ? (
                          NOT_PRODUCED
                        ) : (
                          <>
                            {bdt(vote.expectedCashUtilityBdt)}
                            {vote.authorizedSubsidyBdt > 0
                              ? ` (+${bdt(vote.authorizedSubsidyBdt)} ${isBn ? "ওনার ভর্তুকি" : "owner subsidy"})`
                              : ""}
                          </>
                        )}
                      </td>
                      <td>
                        {vote.decision}
                        {vote.abstentionReason ? <span className="kf-meta-label"> · {vote.abstentionReason}</span> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          ) : (
            <EmptyEvidence
              lang={lang}
              detail={
                isBn
                  ? "এই সংশ্লিষ্টতা বা ভোট কোনো নেগোশিয়েশন চালায়নি।"
                  : "This request never reached peer negotiation, so no bids or votes exist."
              }
            />
          )}
        </section>
      )}

      {showZk && (
        <section className="kf-tab-panel" aria-label={isBn ? "জেডকে সলভেন্সি" : "ZK solvency"}>
          <div className="kf-zk-summary">
            <div className="kf-zk-head">
              <span className="kf-meta-label">{isBn ? "ব্যক্তিগত ব্যালান্স যাচাই" : "Private balance verification"}</span>
              <span className={`kf-badge kf-badge--${proofProduced ? "valid" : "neutral"}`}>
                {proofProduced ? (isBn ? "প্রমাণ যাচাইকৃত" : "Proof verified") : NOT_PRODUCED}
              </span>
            </div>

            {proofProduced && receipt?.zkProof ? (
              <>
                <p className="kf-zk-copy">
                  {isBn
                    ? "প্রমাণটি অফ-চেইনে যাচাই হয়েছে; চেইন শুধু zkProofHash বাঁধে।"
                    : "Verified off-chain; the chain binds zkProofHash and does not recompute cash flows."}
                </p>
                <dl className="kf-kv-list">
                  <div>
                    <dt>{isBn ? "কমিটমেন্ট" : "Commitment"}</dt>
                    <dd className="kf-tabular" title={receipt.zkProof.commitment_hex}>
                      {receipt.zkProof.display_short_hex}
                    </dd>
                  </div>
                  <div>
                    <dt>{isBn ? "বিট প্রমাণ" : "Bit proofs"}</dt>
                    <dd className="kf-tabular">{receipt.zkProof.bit_range_proofs.length} × 16-bit</dd>
                  </div>
                  <div>
                    <dt>{isBn ? "সারভাইভাল সম্ভাবনা" : "Survival probability"}</dt>
                    <dd className="kf-tabular">{pct(receipt.zkProof.fate_survival_prob_p)}</dd>
                  </div>
                  <div>
                    <dt>{isBn ? "ডিএসসিআর ≥ ১.২৫" : "DSCR ≥ 1.25"}</dt>
                    <dd className="kf-tabular">
                      {receipt.zkProof.dscr_verified_ge_125 ? (isBn ? "যাচাইকৃত" : "Verified") : isBn ? "ব্যর্থ" : "Failed"}
                    </dd>
                  </div>
                </dl>
              </>
            ) : (
              <EmptyEvidence
                lang={lang}
                detail={
                  isBn
                    ? "এই রানে কোনো রেঞ্জ প্রুফ তৈরি বা যাচাই হয়নি, তাই কোনো প্রমাণ দেখানো হচ্ছে না।"
                    : "No range proof was produced and verified for this run, so none is shown."
                }
              />
            )}
          </div>
        </section>
      )}

      {showSignatures && (
        <section aria-label={isBn ? "ইআইপি-৭১২ স্বাক্ষর" : "EIP-712 signatures"}>
          <div className="kf-cnp-toolbar">
            <span className="kf-meta-label">{isBn ? "কো-সাইনার অনুমোদন" : "Co-signer approvals"}</span>
            <span className="kf-badge kf-badge--neutral">{signers.length} / 4</span>
          </div>
          {signers.length > 0 ? (
            <div className="kf-signer-list">
              {signers.map((signer) => (
                <div key={`${signer.agentId}-${signer.role}`} className="kf-signer-item">
                  <div className="kf-signer-top">
                    <strong>
                      {signer.agentId} · {signer.name}
                    </strong>
                    <span className="kf-tabular">{signer.stake ?? signer.role}</span>
                  </div>
                  <code className="kf-signer-hex">
                    {signer.signature.slice(0, 26)}…{signer.signature.slice(-12)}
                  </code>
                </div>
              ))}
            </div>
          ) : (
            <EmptyEvidence
              lang={lang}
              detail={
                isBn
                  ? "এই অনুরোধে কোনো সেশন-কি স্বাক্ষর তৈরি হয়নি।"
                  : "No session-key signature was produced for this request."
              }
            />
          )}
        </section>
      )}
    </div>
  );
}
