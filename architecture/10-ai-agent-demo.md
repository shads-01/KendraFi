# 10 · AI-agent demo (signed out: Overview, Workspace, Risk Study)

The guided demo for judges. Five autonomous AI merchant agents form a *Kendra*, negotiate liability in a 3-round
Contract Net Protocol, and settle on Base Sepolia. Rules: contract pack v1.1 and ADR-0006 (bounded autonomy).

## Pipeline

```mermaid
flowchart LR
    in["Borrower text / voice / invoice"] --> t0["Tier 0<br/>perception sandbox + injection firewall + KYB"]
    t0 --> t2["Tier 2 risk engine<br/>DSCR, utility breakdown (NumPy)"]
    t2 --> zk["ZK privacy<br/>Pedersen + OR-Sigma range proofs"]
    zk --> fsm["Syndicate FSM<br/>3-round CNP"]
    fsm --> sig["EIP-712 full-terms consent<br/>4-of-5 agent session keys"]
    sig --> uo["UserOperation → EntryPoint v0.7<br/>single serialized relayer"]
    uo --> esc["Escrow contract<br/>(Solidity 0.8.20, paris)"]
    esc --> rec["reconcile_chain_result → facility_ledger"]
```

## Facility states

```mermaid
stateDiagram-v2
    [*] --> DRAFT
    DRAFT --> NEGOTIATING
    NEGOTIATING --> NO_DEAL
    NEGOTIATING --> BLOCKED_ADVERSARIAL: firewall / collusion hold
    NEGOTIATING --> READY_FOR_CHAIN
    READY_FOR_CHAIN --> CHAIN_SETTLEMENT_PENDING
    CHAIN_SETTLEMENT_PENDING --> ACTIVE
    CHAIN_SETTLEMENT_PENDING --> CHAIN_SETTLEMENT_FAILED
    ACTIVE --> OFFCHAIN_PAID: MFS webhook (sandbox)
    ACTIVE --> GRACE_EXTENDED
    ACTIVE --> DEFAULTED
    GRACE_EXTENDED --> REPAID
    OFFCHAIN_PAID --> REPAID
    ACTIVE --> REPAID
    DEFAULTED --> [*]
    REPAID --> [*]
```

Other states in `facility_ledger_status_check`: `PARTIALLY_PAID`, `BAILED_OUT`, `SYBIL_WASH_COLLUSION_HOLD`,
`INSUFFICIENT_EVIDENCE`.

## Evidence honesty

Fixtures and replays are never shown as live evidence. When a step produced no receipt, the UI shows
`NOT_PRODUCED` / `INSUFFICIENT_EVIDENCE` and leaves the claim out. Retired claims (Nash equilibrium, Scenario C
bailout, empirical backtest wording, fixed utility constants) do not appear (ADR-0006).
