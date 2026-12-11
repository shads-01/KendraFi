# KendraEscrow accounting and lifecycle (contract pack v1.1)

Status: implemented and tested locally (Foundry and PyEVM). **Not yet deployed or verified on any public chain.**
All amounts are valueless test BDTc with 18 decimals. Every figure below was produced by a script that applies the
contract's own integer formulas to the canonical terms; none was calculated by hand.

Canonical facility: principal 45,000.00; gross repayment 45,462.33; tenor 30 days; signed `graceDays` 3; signed
`peerYieldAprBps` 100. Guarantor stakes are 18,184.93, 15,911.82 and 11,365.58 (40/35/25%), fully collateralized.

## 1. Origination: `executeSyndicateEscrow(terms, sigs)`

The borrower and the three guarantors each sign `hashFacilityTerms(terms)`. The caller must be `terms.borrower` or
the relayer. `terms.funder` must be the relayer capital pool.

| Flow | Amount |
|---|---|
| Capital pool (`terms.funder`) → escrow | 45,000.00 (pulled from the funder, never from `msg.sender`) |
| Escrow → KYB supplier | 44,325.00 (`principal * 985 / 1000`) |
| Retained in escrow as 1.5% MDR (`bailoutReserveBalance` counter) | 675.00 |
| Guarantor collateral locked (from the vault or `transferFrom`) | 45,462.33 in total |

`dueAt = startTime + tenorDays * 1 day`. Signed yield is capped: `gross * yieldBps * tenor / (10000 * 365)` may not
exceed `gross - principal`.

## 2. Full repayment: `repayFacility`

The payer is whoever calls. In the AA flow that is the borrower account, which uses its own BDTc and an
owner-granted, capped allowance. Repayments are held in escrow until the facility is fully repaid. Then:

| Flow | Amount |
|---|---|
| Peer yield `stake * yieldBps * tenor / (10000 * 365)` | 14.946517808219178082 + 13.078208219178082191 + 9.341572602739726027 = 37.3662986301369863 (rounds to 37.37) |
| Collateral unlocked to guarantors' free balance | 45,462.33 |
| Capital pool return (`amountRepaid - yield`) | 45,424.9637013698630137 (net +424.9637013698630137 over principal) |

## 3. Ordinary default: `liquidateDefault(invoiceId)`

- Callable by anyone, but only while the facility is `ACTIVE` and strictly after `dueAt + graceDays`.
  Otherwise it reverts `DEFAULT_BEFORE_GRACE_END`.
- `outstanding = grossRepayment - amountRepaid`. Each guarantor loses `locked_i * outstanding / totalLocked`. The last
  guarantor absorbs the rounding remainder, clamped to its own lock. The rest of each lock is released to the
  guarantor's free collateral.
- The funder receives the collected repayments plus the liquidated collateral. **No peer yield is paid on default.**
- The status becomes `DEFAULTED` (enum value 5). A second liquidation, a repayment, or a monsoon call reverts
  `FACILITY_NOT_ACTIVE`.

Worked example: 15,000.00 repaid, then a default after `dueAt + 3 days`. The outstanding exposure is 30,462.33.

| Guarantor | Locked | Liquidated | Residual released |
|---|---|---|---|
| AGT-04 | 18,184.93 | 12,184.930659886987754477 | 5,999.999340113012245523 |
| AGT-02 | 15,911.82 | 10,661.818515254277552426 | 5,250.001484745722447574 |
| AGT-03 | 11,365.58 | 7,615.580824858734693097 | 3,749.999175141265306903 |
| **Total** | 45,462.33 | **30,462.33** (exactly the outstanding exposure) | 15,000.00 |

Funder recovery is 15,000.00 + 30,462.33 = 45,462.33. Because the canonical facility is fully collateralized, the
funder recovers the full gross repayment. A facility that is not fully collateralized would recover at most the
locked collateral, and nothing beyond it is covered.

## 4. Monsoon relief: `extendMonsoonGrace(invoiceId, attestationHash)`

This follows `interface-v1.json#MonsoonPolicy`:

- The relayer is the only caller.
- The facility must be `ACTIVE` and within `dueAt + graceDays` (otherwise `GRACE_WINDOW_CLOSED`).
- The attestation hash must be nonzero.
- Relief is granted at most once per facility (otherwise `GRACE_ALREADY_EXTENDED`).
- The call adds 14 days to `dueAt`, records the hash, and emits `MonsoonGraceExtended`.
- Collateral stays locked. Nothing is paid, created or released.

The relayer must verify the weather attestation off-chain (Lead 3 `verify_attestation`) before submitting. That
wiring belongs to integration.

## 5. Removed: the legacy bailout

`triggerBesleyCoateBailout` is deleted. It paid funders out of a shared reserve without limit and unlocked all
collateral. `fundBailoutReserve` and its events are also deleted, because nothing can pay the reserve out any
more. `BAILED_OUT` stays in the enum only for storage and ABI compatibility and is never written. The Python
`execute_onchain_monsoon_bailout` survives only as a deprecated shim that never broadcasts. Lead 2 retires the
FSM/BFF bailout path.

## Known limits (contest scope)

- The 1.5% MDR stays in escrow under the legacy-named `bailoutReserveBalance` counter, and no function pays it out.
  Integration must decide whether it goes to the pool or a treasury. Deleting the reserve funding entry point
  means no new deposits can be trapped.
- Recovery is a single step. There is no restructuring, later collection, write-off, or unsecured-deficiency
  tracking.
- `liquidateDefault` is permissionless. Proceeds can go only to the stored funder, so a third-party caller gains
  nothing.
