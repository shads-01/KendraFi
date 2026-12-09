# Lead 2 Handoff — Agents, Negotiation, API Lifecycle, Persistence

Branch: `feat/agents-backend`, branched from `origin/main` at `0a1a716` (includes the D1 Phase-0 gate).
This file follows the master roadmap's Lead Handoff Contract and is updated as each task (B1–B5) lands.

## B1 — Independent agent policy evaluation

- `api/agents/policy.py`: `AgentPolicy` (frozen dataclass, interface-v1 `AgentPolicy` + `observed_cv`),
  `AgentPolicy.evaluate(terms, risk, candidate_alpha, offered_yield_bps, utility_fn, *, round_num=1, now=None) -> AgentBid`,
  `AgentPolicy.respond_to_cfp(...)`, `load_agent_policies(path=None, sandbox_path=None)`, `UtilityFn`.
- `api/data/agent_policies.json`: five owner mandates (100 bps, 400.00 subsidy, pd 0.015, recovery 0, vol 5.00).
- `api/core/schemas.py`: `FacilityTerms`, `RiskReport`, `AgentBid` (pydantic dataclasses), `bdt_to_minor`, `minor_to_bdt`.

## B2 — Real three-round CNP with no-deal handling

- `api/core/cnp_negotiation.py`: `GuaranteeRequest(terms, risk, borrower_agent_id, now, max_peer_yield_apr_bps=None)`,
  `run_cnp(request, agents, utility_fn) -> CNPOutcome`, `guarantor_stakes_minor(alphas, gross_minor)`,
  `keccak_canonical_json(obj)`, `keccak_text(text)`.
- `api/core/schemas.py`: `CNPWallMessage` (v1.1 message types, `expected_cash_utility_bdt`), `UtilityBreakdown`,
  `PeerAgentVote` (v1.1: `utility`, `authorized_subsidy_bdt`; legacy `expected_utility_bdt` is ignored so the
  unchanged `risk_engine` still constructs votes), `CNPOutcome` (+ `final_terms`, `bids`), `FSMState.NO_DEAL`.
- `api/core/syndicate_fsm.py`: `SyndicateFSMRunner(utility_fn=None, policies=None)`; negotiation node calls
  `run_cnp`; terminal `node_no_deal`; `resolve_production_utility_fn()` returns
  `risk_engine.compute_utility_breakdown` when Lead 3's function exists, else `None` → fail-closed
  `NO_DEAL(UTILITY_FUNCTION_UNAVAILABLE)`.
