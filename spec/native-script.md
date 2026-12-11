# Native-script multisig: Cardano-only M-of-N

> **Not developed further for now.** The [treasury](treasury.md) is a
> [smart account](smart-account.md): it covers Cardano-only M-of-N and adds
> external signers, settings that change without moving funds, and spend
> rules. The native-script code below is kept and tested, but new features
> go to the smart account.

Code: [`off-chain/src/treasury/native-script.ts`](../off-chain/src/treasury/native-script.ts),
CLI [`off-chain/src/treasury-cli.ts`](../off-chain/src/treasury-cli.ts),
examples in [`on-chain/native/`](../on-chain/native/).

There is no Aiken validator: the treasury is a ledger **native script**, so
there is nothing to compile or audit beyond the script itself.

## Script

```
atLeast(M, [sig(k_1), …, sig(k_N)])                     (default)
all([after(slot), atLeast(M, [sig(k_1), …, sig(k_N)])]) (with a lock-up)
```

- `k_i`: payment key hashes (28 bytes) of the members, **sorted** ascending.
  The same members always give the same script and address.
- `M`: required signatures, `1 <= M <= N`.
- Optional `after(slot)`: funds cannot move before `slot`.

Script hash = `blake2b_224(0x00 ‖ cbor(script))`. The code computes it
itself and checks it against MeshJS in the tests.

## Address

| Option | Payment | Stake | Who controls staking |
| --- | --- | --- | --- |
| `{ type: "script" }` (default) | script | same script | M-of-N members |
| `{ type: "creator", stakeKeyHash }` | script | creator's stake key | the creator |

With the default, delegation and reward withdrawal need the same M-of-N
signatures as spending.

## Transactions

| Action | Inputs | Witnesses |
| --- | --- | --- |
| Fund | any | the payer |
| Spend | treasury UTxOs (+ the native script in the witness set) | M member signatures; the builder lists them as required signers |
| Authorise a payroll reclaim | one treasury UTxO, in the same tx as the payroll input | M member signatures |
| Delegate / withdraw rewards (default stake) | any | M member signatures |

Signing flow: one member (or the backend) builds the transaction; each
member signs it with `signTx(tx, partialSign = true)` in their wallet; the
last one submits it.

## Rules (checked off chain before the address is used)

- At least one member; no duplicate key hash; every key hash is 28 bytes.
- `1 <= M <= N`.

The ledger enforces the script itself. A wrong configuration (for example
`M > N`) would lock funds forever, so `treasuryScript` refuses it.

## Tests

- Unit: [`off-chain/test/treasury.test.ts`](../off-chain/test/treasury.test.ts):
  script shape, hash equal to MeshJS's, address independent of member order,
  both staking options, cardano-cli JSON, bad configurations.
- Devnet: [`off-chain/test/devnet.integration.test.ts`](../off-chain/test/devnet.integration.test.ts):
  2-of-3 spends with 2 signatures, is refused with 1.
