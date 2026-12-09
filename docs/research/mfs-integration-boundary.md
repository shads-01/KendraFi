# MFS and settlement-provider integration boundary

Lead 5, Task D4. Researched 2026-12-09 from public developer documentation. **No bKash sandbox
credentials, merchant agreement or provider account exists for KendraFi.** Everything the app does with
MFS today is the simulated HMAC adapter, and it must stay labelled as simulated.

## Findings

| ID | Finding | Source | Source type | Design consequence |
|---|---|---|---|---|
| M1 | Tokenized checkout "with agreement": the customer links a wallet once (wallet number + OTP, then Execute Agreement). Later payments need only the wallet PIN, with no wallet number or OTP. The merchant stores the Agreement ID. | https://developer.bka.sh/docs/tokenized-with-agreement.md | Primary: bKash developer docs | Repayment pulls would use an agreement per merchant and still need the customer's PIN per payment. Agents cannot pay silently. |
| M2 | A success callback "only means it's time to call the matching Execute API". A payment is complete only after a successful Execute response or a Completed status from Query. | https://developer.bka.sh/docs/tokenized-with-agreement.md | Primary: bKash developer docs | Never mark a repayment settled from a callback. Confirm with Execute or Query. |
| M3 | The default timeout is 30 s. Do not retry blindly, since that can create duplicates. If Execute does not respond, call Query, and retry only if the status is Initiated. | https://developer.bka.sh/docs/tokenized-with-agreement.md | Primary: bKash developer docs | A real adapter needs idempotency keys and query-before-retry, which the current simulation lacks. |
| M4 | Query Payment, Query Agreement and Search Transaction return current payment/agreement status and transaction details. | https://developer.bka.sh/docs/query-search-apis.md | Primary: bKash developer docs | Reconciliation jobs use Query/Search, not webhook payloads alone. |
| M5 | IPN notifications are signed. The merchant shares a listener URL "with bKash's technical support team during on-boarding or integration", and bKash provisions it. Only successfully completed payments are notified. | https://developer.bka.sh/page/instant-payment-notification.md | Primary: bKash developer docs | Webhooks need a bKash onboarding relationship. They are not self-service. Failed payments never arrive by IPN. |
| M6 | The public docs do not explain how sandbox or production credentials are issued. The token API needs an `app_secret`, tokens last 3600 s, and Grant/Refresh may be called at most twice per hour. | https://developer.bka.sh/v2/docs/token-managment-v2 | Primary: bKash developer docs | Sandbox access must be requested from bKash. Status stays PENDING until credentials actually exist. |
| M7 | "B2B Payout" lets PGW-integrated online merchants "transfer funds directly to another bKash merchant". The receiver need not be a PGW merchant, and the sending merchant pays the fee. | https://developer.bka.sh/docs/faq.md | Primary: bKash developer FAQ | A candidate channel for paying a wholesaler that holds a bKash merchant account. It requires KendraFi (or the bank) to be a PGW merchant. |
| M8 | M2M payments are restricted: "only merchants whitelisted under specific categories" can use them, and the receiver must be specifically enabled. | https://developer.bka.sh/docs/faq.md | Primary: bKash developer FAQ | Do not assume merchant-to-merchant transfers are open to any account. |
| P1 | Pimlico lists Base Sepolia (84532) with EntryPoint v0.7 `0x0000000071727De22E5E9d8BAf0edAc6f37da032` supported for both bundler and paymaster. | https://docs.pimlico.io/guides/supported-chains | Primary: provider docs | Pimlico is a documented bundler candidate. Lead 1's spike (C0) must prove it works. |
| P2 | Pimlico's Free plan covers EVM testnets, and the verifying-paymaster surcharge on testnets is free (credit-limited, no card required). | https://docs.pimlico.io/guides/pricing | Primary: provider docs | Testnet sponsorship is plausible at zero cost. Otherwise prefund EntryPoint (ADR-0006). |
| P3 | Coinbase CDP Paymaster supports Base Mainnet and Base Sepolia, with paymaster and bundler in one endpoint. EntryPoint version and testnet pricing are not stated. | https://docs.cdp.coinbase.com/paymaster/docs/welcome | Primary: provider docs | Fallback provider, after EntryPoint v0.7 support is confirmed. |
| P4 | Alchemy's bundler quickstart needs an API key (plus a gas policy for sponsorship). Base Sepolia and EntryPoint v0.7 support were not confirmed in the pages read. | https://www.alchemy.com/docs/reference/bundler-api-quickstart | Primary: provider docs | Not a candidate until its chain support is confirmed. |
| P5 | EIP-4337 roles: EntryPoint is "a singleton contract to execute bundles of UserOperations"; a bundler builds `entryPoint.handleOps()` transactions; a paymaster "agrees to pay for the transaction, instead of the sender". | https://eips.ethereum.org/EIPS/eip-4337 | Primary: EIP | Use an existing bundler. Never write one (spec §7.5). |

## Boundary

- **Today (contest):** MFS is simulated (HMAC-signed test webhooks). Chain settlement uses valueless
  test BDTc on Base Sepolia. Neither may be described as a live bKash or production integration.
- **Needed for a real bKash adapter:** a merchant/PGW agreement and sandbox credentials from bKash (M6);
  agreement-based repayment (M1); Execute/Query confirmation (M2, M4); idempotent timeout handling (M3);
  IPN provisioning through bKash support (M5); B2B Payout for supplier settlement (M7).
- **Owner:** requesting bKash sandbox access is a human outreach task. See `docs/outreach-log.md`.
