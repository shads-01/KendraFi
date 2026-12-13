# 01 · Platform: runtime, security, jobs

## Layers

```mermaid
flowchart TB
    subgraph browser["Browser"]
      page["src/app/page.tsx<br/>one page, view switcher (PAGES / GUEST_PAGES)"]
    end
    subgraph bff["Next.js BFF — src/app/api"]
      mw["middleware.ts<br/>session cookie refresh"]
      authz["getAuthContext + rbac.can()<br/>auth check → authorization check"]
      val["Input validation<br/>parse* helpers in src/lib"]
      prisma["Prisma client"]
      zt["callPythonBackend<br/>src/lib/zerotrust.ts"]
    end
    subgraph fast["FastAPI — api/"]
      guard["zerotrust_guard<br/>verify HMAC + timestamp ±30 s"]
      rl["rate_limit dependency"]
      routes["/api/kendra/*"]
      engine["core/risk_engine.py"]
    end
    db[("Postgres")]

    page --> mw --> authz --> val
    val --> prisma --> db
    val --> zt -- "X-ZeroTrust-Signature<br/>X-ZeroTrust-Timestamp" --> guard --> rl --> routes --> engine
```

Every endpoint follows the same order: **validate input → authenticate → authorize (RBAC) → act**. Money values
are computed only in `risk_engine.py`; the BFF stores and displays them.

## FastAPI endpoints used by the BFF

| Endpoint | Engine function | Used by |
| --- | --- | --- |
| `POST /api/kendra/rate-quote` | `compute_request_rate` | Request money |
| `POST /api/kendra/clear-bids` | `clear_bids` | Peer backing, Safety gate replay |
| `POST /api/kendra/peer-repayment-plan` | `peer_repayment_plan` | Repayment, default checks |
| `POST /api/kendra/peer-exposure` | `peer_exposure` | Guarantees (exposure card) |
| `POST /api/kendra/invoice/read` | Gemini reader + firewall | Request money (invoice upload) |
| `GET /api/kendra/suppliers` | KYB supplier list | Request money |
| `POST /api/kendra/quote`, `/execute`, `/repay`, `/default`, `/bailout`, `/appeal*`, `/reconcile` | CNP FSM + chain executor | AI-agent demo |
| `GET /api/health`, `/api/health/live` | — | Health checks |

## Request signing (BFF ↔ FastAPI)

```mermaid
sequenceDiagram
    participant B as BFF (zerotrust.ts)
    participant F as FastAPI guard
    B->>B: body = JSON, ts = now (seconds)
    B->>B: sig = HMAC-SHA256(secret, "ts.body")
    B->>F: POST + X-ZeroTrust-Signature, X-ZeroTrust-Timestamp
    F->>F: |now − ts| ≤ 30 s ? else 401 (replay)
    F->>F: constant-time compare(sig) ? else 401
    F-->>B: 200 JSON (engine result)
```

## Background jobs (ADR-0004)

```mermaid
flowchart LR
    cron["Vercel Cron"] --> close["GET /api/cron/close-rounds<br/>(CRON_SECRET)"]
    close --> due["dueWhere(now)<br/>BIDDING past deadline · INVITING/LOCKED past expiry · DISBURSED past grace"]
    due --> settle["settleIfDue(id) per row"]
    read["Any read of a request"] --> settle
    settle --> db[("loan_requests + bid_events")]
```

`settleIfDue` is idempotent: every transition is a conditional `updateMany … where status = <old>`, so the cron
and a page read can race without double-applying.

## Local run

| Process | Command | Port |
| --- | --- | --- |
| FastAPI | `.venv/bin/python -m uvicorn api.index:app --port 8000 --reload` | 8000 |
| Next.js | `npm run dev` | 3000 |

`PYTHON_RISK_ENGINE_URL=http://127.0.0.1:8000` in `.env.local` links them.
