# 06 · Guarantees (জামিনের অনুরোধ)

The backer's inbox: invitations to guarantee a neighbour's loan, plus this shop's total exposure.

## Invitation lifecycle (`guarantee_requests`)

```mermaid
stateDiagram-v2
    [*] --> PENDING: borrower creates a loan request\n(one PENDING per borrower+guarantor pair)
    PENDING --> ACCEPTED: PATCH /api/guarantees/[id] {action: accept}
    PENDING --> DECLINED: {action: decline, note ≤ 300}
    PENDING --> CANCELLED: request expires / borrower cancels
    ACCEPTED --> [*]
    DECLINED --> [*]
    CANCELLED --> [*]
```

After every answer `afterInviteAnswered` checks the request. Once at least 2 invitations are accepted, bidding opens
(INVITING → BIDDING, round 1).

## Flow

```mermaid
flowchart LR
    inbox["GET /api/guarantees<br/>(incoming + outgoing)"] --> card["GuaranteesScreen"]
    card -- accept / decline --> patch["PATCH /api/guarantees/[id]<br/>caller must be the guarantor"]
    patch --> after["afterInviteAnswered → openBidding?"]
    after --> room["Peer backing room"]
    card --> exp["GET /api/guarantees/exposure"]
    exp --> py["/api/kendra/peer-exposure<br/>risk_engine.peer_exposure"]
    py --> ec["ExposureCard: total backed,<br/>at-risk, vs own 30-day inflow"]
```

Constraints: no self-guarantee (CHECK), amount ৳1,000–৳500,000, tenor 7–90 days, message 5–300 chars.

Exposure is set against the shop's own 30-day inflow **for display only**; it is not a limit. Reputation is shown as
counts (loans backed, repaid, defaulted), with no score.
