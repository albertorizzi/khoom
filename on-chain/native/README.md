# Native scripts: the Cardano-only multisig treasury

The company treasury is a **native script** (no Plutus, no Aiken):

```
atLeast(M, [sig(member_1), …, sig(member_N)])
```

- It is the **payment** credential of the treasury address.
- By default it is also the **stake** credential: delegating and withdrawing
  rewards need the same M-of-N signatures. Optionally the stake credential is
  the stake key of the member who creates the treasury.
- Members are sorted by key hash, so the same members always give the same
  address.

Native scripts are not compiled by Aiken. They are built off chain by
[`off-chain/src/treasury/native-script.ts`](../../off-chain/src/treasury/native-script.ts)
and this folder only holds examples in the cardano-cli JSON format.

Generate one:

```bash
cd off-chain
npm run treasury -- --required 2 \
  --member <keyhash1> --member <keyhash2> --member <keyhash3> \
  [--stake-key <creator stake key hash>] [--mainnet] --out ../on-chain/native/my-treasury.json
```

Check the address independently with cardano-cli:

```bash
cardano-cli address build --payment-script-file my-treasury.json \
  --stake-script-file my-treasury.json --testnet-magic 42
```

See [spec/treasury.md](../../spec/treasury.md).
