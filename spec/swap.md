# Swap: a Minswap V2 order from the treasury

PRD R8. An admin proposes swapping treasury funds between ADA and a token on
[Minswap](https://minswap.org) DEX V2, on preprod. The swap is an ordinary
treasury spend ([`treasury.md`](treasury.md)): one of its approved outputs is a
Minswap **order**, so the same M-of-N approves it as any payment. Minswap's
batcher later executes the order against the pool and pays the result to the
treasury address, where it is treasury funds with no further step.

Khoom uses no Minswap code. The pool is read from the chain, the quote uses the
pool validator's own formula, and the order datum is encoded from its on-chain
type (`minswap-dex-v2`, `lib/amm_dex_v2/types.ak`), checked byte for byte
against an order the batcher executed on preprod.

Code: [`off-chain/src/swap/minswap.ts`](../off-chain/src/swap/minswap.ts)
(constants, pool, quote, order, `prepareSwap`), the `swap` proposal in
[`backend/src/transactions/proposals.ts`](../backend/src/transactions/proposals.ts),
shapes `SwapRequest` / `SwapSummary` in
[`model/src/proposals.ts`](../model/src/proposals.ts).

## Actors and assets

| Who | Does |
|---|---|
| Proposer | An admin who is a Cardano signer of the treasury (as for every proposal). Chooses the token, the direction, the amount and the slippage. |
| Approving group | M current signers, selected at publication. They approve the exact order output and the change. |
| Minswap batcher | Off-chain bot run by Minswap. Spends the order and the pool, pays the result to the treasury. |

The pair is always ADA and one token. On preprod the dApp offers tUSDM
(`11c93226…0214` + `0014df10745553444d`), the token salaries can be paid in.

## Deployment (preprod)

From `minswap/sdk` (`src/types/constants.ts`, `DexV2Constant.CONFIG`):

| | |
|---|---|
| Order script hash | `da9525463841173ad1230b1d5a1b5d0a3116bbdeb4412327148a1b7a` |
| Order address (enterprise) | `addr_test1wrdf2f2x8pq3wwk3yv936ksmt59rz94mm66yzge8zj9pk7s0kjph3` |
| Pool address (every pool) | `addr_test1zrtt4xm4p84vse3g3l6swtf2rqs943t0w39ustwdszxt3l5rajt8r8wqtygrfduwgukk73m5gcnplmztc5tl5ngy0upqhns793` |
| LP policy, pool token `MSP` | `d6aae2059baee188f74917493cf7637e679cd219bdfbbf4dcbeb1d0b`, `4d5350` |

Swaps are refused on any other network (`SWAP_UNAVAILABLE`).

## Finding the pool

A pair has one pool. Its UTxO sits at the pool address and holds the pair's
LP token, whose name is
`sha3_256(sha3_256(A) ‖ sha3_256(B))` (A, B = policy id ‖ asset name, ADA
first). The backend asks the indexer for the UTxO at the pool address holding
that LP token, and accepts it only if it also holds exactly one `MSP` token and
carries the pool datum. No pool: `NO_POOL`.

The pool datum is `PoolDatum`: batching credential, asset A, asset B, total
liquidity, **reserve A, reserve B**, fee numerator for A → B, for B → A, fee
sharing, dynamic fee. The quote uses the datum's reserves, not the UTxO's
value (which also holds the pool's deposit and accrued fees).

## Quote

With `d = 10000 − fee`, the fee of the direction:

```
expectedOut    = floor(d·in·reserveOut / (10000·reserveIn + d·in))
minimumReceive = floor(expectedOut · 10000 / (10000 + slippageBps))
priceImpactBps = (spot − expectedOut) · 10000 / spot,  spot = in·reserveOut / reserveIn
```

Slippage is 1 to 1,000 basis points (0.01% to 10%, `INVALID_SLIPPAGE`). A swap
whose minimum is 0 is refused (`SWAP_TOO_SMALL`).

### The live quote

While the proposer types the amount, the form shows what the pool pays for it:
`GET /api/swaps/quote?unitIn&unitOut&amountIn&slippageBps`, for any signed-in
user. The backend finds the pool and prices the swap exactly as above, with
the same errors, and answers the quote with the pool UTxO it read and the
Khoom fee the review would add. Nothing is
built, reserved or stored, and the treasury's funds are not checked: the
review does that.

The live quote is only shown. The order is priced again when the swap is
reviewed, from the pool as it is then, and that review is what the signers
approve.

## The order output

- **Address:** the order address, enterprise (no stake part).
- **Value:** the amount swapped, plus 2 ADA batcher fee, plus 2 ADA deposit. A
  token → ADA order carries the token and 4 ADA.
- **Inline datum** `OrderDatum` (constructor 0, nine fields):

| # | Field | Khoom's value |
|---|---|---|
| 0 | canceller | `OAMSpendScript(treasury hash)` = `C1[hash]` |
| 1 | refund receiver | the treasury address |
| 2 | its datum | `EODNoDatum` = `C0[]` |
| 3 | success receiver | the treasury address |
| 4 | its datum | `EODNoDatum` |
| 5 | LP asset | `C0[LP policy, LP name]` |
| 6 | step | `SwapExactIn` = `C0[a_to_b, C0[amount], minimumReceive, killable = True]` |
| 7 | max batcher fee | 2,000,000 |
| 8 | expiry | `None` = `C1[]` |

Bool is `False = C0[]`, `True = C1[]`. ADA is always asset A, so ADA → token is
`a_to_b = True`.

## The Khoom fee

PRD §11: Khoom takes a share of each swap paid from a treasury, as one more
approved output, shown on the review before anyone signs. Like the payroll fee
it is added by Khoom's transaction builder, not enforced on chain.

- **Rate,** by the swap's value in USD: **0.30%** up to USD 50,000, **0.20%**
  up to USD 1,000,000, **0.10%** above (`SWAP_FEE_TIERS`). The value is
  `amountIn` priced the way the payroll fee is: ADA at `KHOOM_FEE_ADA_USD`, a token
  of `KHOOM_FEE_TOKENS` at 1 USD per whole unit.
- **Always in ADA,** whichever way the swap goes, so the fee output needs no
  extra ADA to carry a token: `ceil(amountIn × bps / 10000)` for ADA paid in,
  the same share of the token's USD value converted at `KHOOM_FEE_ADA_USD` for a
  token paid in.
- **To** `KHOOM_FEE_ADDRESS`, an output with ADA only, no datum.
- **No fee** when there is no fee address or ADA price, when the token paid in
  has no USD price, or when the fee is below the ADA a Cardano output must hold
  (about 1 ADA, so swaps worth less than about 330 ADA at 0.30%): such a swap
  carries no fee output rather than a fee larger than its rate.

The live quote shows the fee the review would add for the same amount. Max in
the form keeps 0.30% of the amount aside for it, so the amount it fills in fits
whatever the tier.

## The rest of the transaction

The rest of the transaction is a plain treasury spend: `prepareOutputs` picks
treasury UTxOs (never the settings UTxO or reserved ones), the order comes
first, then the Khoom fee when there is one, the change goes back to the
treasury, and `spendDigest` covers them all. The spend rules apply to the order
and the fee like to any outflow.

## After confirmation

The order is executed by the batcher, usually within minutes:

- **Filled:** the treasury receives the bought asset and the 2 ADA deposit;
  the batcher keeps its fee.
- **Price moved past the slippage:** the order is killable, so the batcher
  refunds it to the treasury instead (deposit included, batcher fee kept).

Khoom does not follow the order: its result shows up as treasury funds.

## Cancellation

The canceller is `OAMSpendScript(treasury)`: a transaction that cancels the
order must spend a treasury UTxO, which needs the treasury's M-of-N. Khoom has
no cancel flow yet; an order the batcher never touches stays at the order
address until a cancel transaction is built by hand.

`OAMWithdrawScript(treasury)` is deliberately not used. `smart_account` has a
withdraw path anyone may call once rewards reach 10 ADA (`CompoundRewards`),
which would let anyone cancel the order and send its funds anywhere: the order
validator does not constrain a cancel's outputs.

## Invariants

1. The order's refund and success receivers are the treasury's own address,
   with no datum: whatever the batcher does, the funds come back to the
   treasury.
2. Only the treasury can cancel (`OAMSpendScript`).
3. The order output, its datum included, is an approved output: changing the
   amount, the minimum or the pool changes `spendDigest` and voids every
   approval.
4. The Khoom fee, when there is one, is an approved output paying ADA only to
   the fee address; it is never more than the tier's rate of the swap's value.
5. Swaps run on preprod only.
