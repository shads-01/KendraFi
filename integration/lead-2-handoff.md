# Lead 2 Handoff — Agents, Negotiation, API Lifecycle, Persistence

Branch: `feat/agents-backend`, branched from `origin/main` at `0a1a716` (includes the D1 Phase-0 gate).
This file follows the master roadmap's Lead Handoff Contract and is updated as each task (B1–B5) lands.

## B1 — Independent agent policy evaluation

- `api/agents/policy.py`: `AgentPolicy` (frozen dataclass, interface-v1 `AgentPolicy` + `observed_cv`),
  `AgentPolicy.evaluate(terms, risk, candidate_alpha, offered_yield_bps, utility_fn, *, round_num=1, now=None) -> AgentBid`,
  `AgentPolicy.respond_to_cfp(...)`, `load_agent_policies(path=None, sandbox_path=None)`, `UtilityFn`.
- `api/data/agent_policies.json`: five owner mandates (100 bps, 400.00 subsidy, pd 0.015, recovery 0, vol 5.00).
- `api/core/schemas.py`: `FacilityTerms`, `RiskReport`, `AgentBid` (pydantic dataclasses), `bdt_to_minor`, `minor_to_bdt`.
