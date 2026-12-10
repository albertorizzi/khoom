# Payroll: salaries, vesting and rewards (Merkle Patricia Forestry)

Code: [`on-chain/validators/payroll/payroll.ak`](../on-chain/validators/payroll/payroll.ak),
[`on-chain/lib/khoom/payroll/`](../on-chain/lib/khoom/payroll/),
off chain [`off-chain/src/payroll/payroll.ts`](../off-chain/src/payroll/payroll.ts),
`payrollCreate` / `payrollClaim` / `payrollReclaim` in
[`off-chain/src/tx/builders.ts`](../off-chain/src/tx/builders.ts), history in
[`off-chain/src/backend/payroll-store.ts`](../off-chain/src/backend/payroll-store.ts).

The company locks the payouts of one period (for example "salaries of March
2027") in **one UTxO**. The datum holds the root of a trie of payouts and
the time from which they can be claimed. Each claim removes leaves from the
trie and pays them. Until they are claimed, funds keep earning staking
rewards for the creator.

Salaries, vesting and user rewards use the same contract: a year of monthly
salaries is 12 UTxOs (`monthlySchedule`), and a rewards distribution is one
UTxO (or a few shards).

## Address

`Script(payroll)` + the **creator's stake credential** (key or script, for
example the treasury's). The validator keeps the address unchanged on every
partial claim, so the stake credential cannot be changed by a claim.

The `payroll` validator has no parameters: one script hash for every
company and every period.

## Trie

Merkle Patricia Forestry ([aiken-lang/merkle-patricia-forestry](https://github.com/aiken-lang/merkle-patricia-forestry),
on chain v2.1.0, off chain `@aiken-lang/merkle-patricia-forestry` 1.3.1).

| | |
| --- | --- |
| key | `cbor(beneficiary: Address)` (Plutus Data, stake credential included) |
| value | `cbor(amount: Int)` |
| empty root | 32 zero bytes |

One leaf per beneficiary per UTxO. A beneficiary paid twice in one period
gets one leaf with the sum.

## Datum

```
PayrollDatum {
  root:       ByteArray,   -- MPF root of the unclaimed payouts
  policy_id:  PolicyId,    -- asset paid; ("", "") = ADA, amounts in lovelace
  asset_name: AssetName,
  claim_after: Int,        -- POSIX ms; claims allowed from this time
  owner:      Address,     -- who can take everything back
}
```

The datum is required (the validator fails without one). `owner` is
normally the company multisig: the smart account (or the native-script
treasury). A key address also works. A smart account owner approves a
reclaim with its current settings; its spend rules run too.

## Redeemers

```
PayrollRedeemer =
  | ClaimPayouts { claims: List<Claim>, rest_output: Int }
  | Reclaim

Claim { beneficiary: Address, amount: Int, proof: Proof, output_index: Int }
```

### ClaimPayouts: anyone can submit

For the payroll input spent with `own_ref`:

1. Claims are applied in order. Each one deletes `(beneficiary, amount)`
   from the trie with its `proof`. Proof `k` is computed on the trie with
   claims `0..k-1` already removed (`planBatch` does this).
2. Each claim's output, `outputs[output_index]`:
   - is at exactly `beneficiary` (payment and stake credential);
   - carries `InlineDatum(own_ref)`, the **tag**;
   - holds `>= amount` of the payroll asset.
   `output_index` is strictly ascending across the batch, and `amount > 0`.
3. Total claimed `> 0`.
4. The transaction's lower bound is `>= claim_after`.
5. Exactly one input of the transaction is at `Script(payroll)`.
6. Then:
   - **Trie not empty**: `outputs[rest_output]` is the continuing UTxO. It
     is at the same address, has `InlineDatum(PayrollDatum { ..same terms, root: new })`,
     value `>=` input value minus the claimed amount, no other asset, and no
     reference script. It is not one of the payout outputs.
   - **Trie empty (last claim)**: the UTxO is closed. Nothing has to stay,
     and `rest_output` is ignored. Whatever is left goes to the submitter,
     as change.

Funds can only reach the beneficiaries, so the contract lets anyone
submit a claim, including a batch. Khoom runs no relayer: each beneficiary
claims from their own wallet and pays the fee (decided 10 Dec).

### Reclaim: the owner takes everything back

At any time, before or after `claim_after`, to cancel a period, correct a
mistake or recover what was not claimed.

- `owner` with a key: the key signs the transaction (`extra_signatories`).
- `owner` with a script (treasury, smart account): the transaction spends
  at least one UTxO at the owner's payment credential, so the owner's own
  rules (M-of-N signatures, or the smart account's `Execute`) run in the
  same transaction. A script hash in `extra_signatories` does not count.
- `owner` cannot be the payroll script itself.

## Min-ADA and fees

| Who | Pays |
| --- | --- |
| Creator | payouts total + the min-ADA of **one** UTxO (about 2 ADA; more for token payrolls) |
| Submitter of a claim (beneficiary or relayer) | the fees, and the min-ADA of each token payout output |
| Submitter of the last claim | gets back what is left: the creator's min-ADA deposit |

- ADA payroll: payout outputs are ADA, so they need no extra min-ADA.
- Token payroll: before the last claim, the continuing UTxO must keep its
  ADA, so the submitter adds the min-ADA of each payout output. The last
  claim can take the deposit for the last payout output, so the last
  beneficiary needs no ADA.
- The last claim can never be blocked by min-ADA: when the trie becomes
  empty, no continuing output is needed.

Lock exactly `sum(payouts) + deposit`. Anything above that goes to the
submitter of the last claim, unless the owner reclaims it first.

## Transactions

| Action | Inputs | Outputs | Signers |
| --- | --- | --- | --- |
| Create (`payrollCreate`) | funder's UTxOs (treasury: M-of-N) | payroll UTxO with the datum | funder |
| Claim (`payrollClaim`) | payroll UTxO + submitter's UTxOs | payouts `0..n-1` (tagged), then the continuing UTxO at `n` unless the trie is empty | submitter (fees) |
| Reclaim (`payrollReclaim`) | payroll UTxO + one owner UTxO (`treasurySpend` / `smartAccountExecute`) | anywhere | owner (M-of-N) |

`payrollClaim` sets `invalidBefore` to `validFromSlot`, which the caller
picks at or after the slot of `claim_after`.

## Contention and scale

Claims of one UTxO are sequential, because each claim spends the UTxO the
previous one created. Mitigations:

- batch claims (one transaction pays many leaves), if a relayer is ever added;
- split a period into several UTxOs with `shard(payouts, n)`, which places
  a beneficiary in the same shard every time.

Cost from the Aiken tests (trie of 3 leaves; proofs grow with the log of
the number of leaves):

| Case | mem | cpu |
| --- | ---: | ---: |
| claim 1 payout | 1.09M | 322M |
| batch of 2 | 1.74M | 510M |
| batch of 3, closing the UTxO | 2.08M | 596M |
| last leaf alone, closing the UTxO | 552K | 164M |
| token claim | 1.14M | 337M |
| reclaim, multisig owner | 108K | 39M |
| reclaim, key owner | 82K | 28M |

With the 14M mem limit per transaction, plan batches of roughly 10–20
claims on large tries, and measure with the evaluator.

## Off-chain history

The chain keeps only the current root. To prove a leaf you need every leaf
still in the trie, so the backend keeps an append-only log: the leaves at
creation, every claim (leaves removed, transaction, root after it) and the
live UTxO. See [`payroll-backend.md`](payroll-backend.md).

## Invariants

- A payout leaves the UTxO only to its beneficiary, at most once (the leaf
  is deleted) and only after `claim_after`.
- While the trie is not empty, the continuing UTxO keeps the address (so
  the creator's stake credential), the terms, and the value that was not
  claimed.
- One payout output cannot satisfy two payroll UTxOs or another contract
  (tag + single payroll input).
- The owner can always take everything back. Beneficiaries trust the
  company not to do this: it is payroll management, not trustless vesting.

## Tests

- Aiken: [`payroll.test.ak`](../on-chain/validators/payroll/payroll.test.ak):
  datum encoding, single and batch claims, last claim with and without
  leftover output, last beneficiary alone, token payrolls (deposit as
  min-ADA at the end, not before), timing, wrong amounts, untagged and short
  payouts, the same leaf twice, unsorted indexes, continuing output rules
  (stake credential, root, terms, value, extra tokens), double
  satisfaction, and reclaim by multisig and key owners.
- Off chain: [`payroll.test.ts`](../off-chain/test/payroll.test.ts),
  [`backend.test.ts`](../off-chain/test/backend.test.ts),
  [`builders.test.ts`](../off-chain/test/builders.test.ts).
- Devnet: create → batch claim by a relayer → reclaim by the 2-of-3
  treasury; last claim closing the UTxO; reclaim refused without the
  treasury input.
