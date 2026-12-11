# Protocol specification

This folder holds the **specification** of khoom: what the protocol
does and why it is safe, written as plain text (Markdown) for people to read.
Nothing in it is executed or built.

Use it to design a change before writing validators, and to review changes
against: if the code and the spec disagree, one of them is wrong.

## Conventions

- One document per protocol or feature (e.g. `giftcard.md`). Add new ones next
  to it and list them below.
- Each document describes **actors**, **assets**, **validators** (parameters,
  datum, redeemer, and the rules they enforce), **transactions** (inputs,
  outputs, mint), and the **invariants** the protocol must keep.
- Keep the spec in step with the code: a pull request that changes a validator
  updates its spec in the same change.
- Formal, machine-checked specifications belong to the formal-methods
  component, not here. This folder is the human-readable source of intent.

## Documents

- [`smart-account.md`](smart-account.md): multichain M-of-N smart account
  (Cardano, Bitcoin, Ethereum, secp256k1, Schnorr, Ed25519 signers) with a
  settings NFT and optional spend rules (`unlock_after`, `spend_limit`).
- [`payroll.md`](payroll.md): salaries, vesting and rewards claimed from a
  Merkle Patricia Forestry root.
- [`payroll-backend.md`](payroll-backend.md): what the backend stores for
  the smart account and payroll, and what it checks
  ([`payroll-backend.sql`](payroll-backend.sql): reference schema).
- [`treasury.md`](treasury.md): the treasury as Khoom builds it: a smart
  account created by the backend in one transaction, its proposals
  (payments, settings changes) with their approvals and final transaction,
  database rows, API routes and states.
- [`native-script.md`](native-script.md): Cardano-only native-script
  multisig (not developed further for now).
- [`giftcard.md`](giftcard.md): the gift-card example protocol shipped with the
  generated project. Replace it with your own protocol's spec.
