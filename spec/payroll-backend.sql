-- Reference schema (PostgreSQL) for the smart account and payroll data the
-- backend must keep; to be ported to the Drizzle schema in backend/src/db/.
-- See payroll-backend.md. Tables marked APPEND-ONLY must never see an
-- UPDATE or DELETE: the payroll tries are rebuilt from them.

-- ------------------------------------------------------------ team registry
-- organizations, users and the chain enum are the sign-in and organization
-- tables of PRD §10.1, already in backend/src/db/schema.ts.

CREATE TABLE members (
  -- UUID like every table of the backend that the API exposes by id
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- the registry is per organization: one person can sign for several (PRD R2)
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  -- the user who created the organization or accepted the invitation
  user_id        UUID REFERENCES users(id) ON DELETE SET NULL,
  display_name   TEXT NOT NULL,
  -- independent roles: an admin who does not sign is valid (PRD §10.1)
  is_admin       BOOLEAN NOT NULL DEFAULT false,
  is_signer      BOOLEAN NOT NULL DEFAULT false,
  is_employee    BOOLEAN NOT NULL DEFAULT false,
  -- signers: cardano | ethereum | bitcoin; the key is the payment key hash
  -- (cardano, 28 bytes) or the compressed public key (33 bytes), hex, proved by
  -- the signature that accepted the invitation
  signer_type    chain,
  signer_key     TEXT,
  -- employees: Cardano address where payroll pays them, bech32, and the salary
  -- per period in the smallest unit of `salary_unit` (lovelace or policy+name)
  payout_address TEXT,
  salary_unit    TEXT,
  salary_quantity NUMERIC,
  twitter        TEXT,
  discord        TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, user_id),
  -- one key signs once per organization
  UNIQUE (organization_id, signer_type, signer_key)
);

-- ----------------------------------------------- treasuries / smart accounts

CREATE TABLE accounts (
  id           BIGSERIAL PRIMARY KEY,
  kind         TEXT NOT NULL CHECK (kind IN ('treasury', 'smart_account')),
  name         TEXT NOT NULL,
  -- treasury: members + required (+ after); smart account: the seed OutputReference
  parameters   JSONB NOT NULL,
  -- smart account: current settings (signers, threshold, spend_rules),
  -- mirrored from the settings NFT datum after each confirmed change
  settings     JSONB,
  script_hash  TEXT NOT NULL UNIQUE,
  address      TEXT NOT NULL UNIQUE,
  -- 'script' (same script) or the creator's stake key hash
  stake        TEXT NOT NULL,
  network      TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE account_members (
  account_id   BIGINT NOT NULL REFERENCES accounts(id),
  member_id    UUID NOT NULL REFERENCES members(id),
  -- position in the current settings' `signers` (smart account)
  signer_index INT,
  PRIMARY KEY (account_id, member_id)
);

-- Pending external approvals of a smart-account proposal (spend or settings
-- change): only from the signers selected for it, removed when it is
-- confirmed, fails or expires. The permanent record is in the backend's
-- transaction_signatures. The backend's port adds transaction_id (the
-- proposal's transactions row) and keeps the intent there, not here.
CREATE TABLE approvals (
  id           BIGSERIAL PRIMARY KEY,
  account_id   BIGINT NOT NULL REFERENCES accounts(id),
  digest       TEXT NOT NULL,          -- 32 bytes hex
  intent       JSONB NOT NULL,         -- utxos + outputs, to rebuild the tx
  signer_index INT NOT NULL,
  signature    TEXT NOT NULL,          -- normalised: 64-byte low-S / Schnorr / Ed25519
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (digest, signer_index)
);

-- ------------------------------------------------------------------ payroll

-- The backend's port keeps these tables as written, except that accounts and
-- members have UUID ids there, so owner_account is a UUID. No foreign key of the
-- history tables cascades: a cascading delete or SET NULL would hit the
-- append-only triggers.
-- A reward drop: one confirmed reward_funding and the payrolls it created
-- (one per unlock date and shard). Written at confirmation, never changed.
CREATE TABLE reward_drops (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id      UUID NOT NULL REFERENCES accounts(id),
  label           TEXT NOT NULL,
  unit            TEXT NOT NULL,          -- 'lovelace' or policy id + asset name
  schedule        JSONB NOT NULL,         -- { firstUnlock, unlocks, everyMonths }
  recipient_count INT NOT NULL,
  total           NUMERIC(30, 0) NOT NULL,
  funding_transaction_id UUID NOT NULL UNIQUE REFERENCES transactions(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE payrolls (
  id            TEXT PRIMARY KEY,      -- "<txHash>#<index>" of the first UTxO
  owner_account BIGINT REFERENCES accounts(id),
  owner_address TEXT NOT NULL,         -- bech32
  address       TEXT NOT NULL,         -- payroll script + creator stake, bech32
  policy_id     TEXT NOT NULL,         -- '' for ADA
  asset_name    TEXT NOT NULL,         -- '' for ADA
  claim_after   BIGINT NOT NULL,       -- POSIX ms
  initial_root  TEXT NOT NULL,
  locked_value  JSONB NOT NULL,        -- assets locked at creation
  label         TEXT,                  -- e.g. 'salaries 2027-03', 'rewards Q1'
  shard         INT,                   -- shard number when a period is split
  drop_id       UUID REFERENCES reward_drops(id), -- NULL for a payroll run's month
  -- derived from the events; kept for queries
  status        TEXT NOT NULL CHECK (status IN ('open', 'emptied', 'reclaimed')),
  live_utxo     TEXT,                  -- "<txHash>#<index>", NULL when closed
  current_root  TEXT NOT NULL
);

-- APPEND-ONLY. The leaves at creation.
CREATE TABLE payroll_leaves (
  payroll_id    TEXT NOT NULL REFERENCES payrolls(id),
  beneficiary   TEXT NOT NULL,         -- cbor(Address) hex = the trie key
  beneficiary_bech32 TEXT NOT NULL,
  amount        NUMERIC(30, 0) NOT NULL CHECK (amount > 0),
  member_id     UUID REFERENCES members(id),
  payment_key   TEXT,                  -- payment key hash; a drop's leaf is claimed by it
  PRIMARY KEY (payroll_id, beneficiary)
);

-- APPEND-ONLY. Every event, in order. `body` is the PayrollEvent JSON that
-- PayrollStore.fromEvents replays (bigints as strings).
CREATE TABLE payroll_events (
  seq           BIGSERIAL PRIMARY KEY,
  payroll_id    TEXT NOT NULL REFERENCES payrolls(id),
  kind          TEXT NOT NULL CHECK (kind IN ('created', 'claimed', 'reclaimed')),
  tx_hash       TEXT NOT NULL,
  spent_utxo    TEXT,                  -- NULL for 'created'
  next_utxo     TEXT,                  -- continuing UTxO, NULL when closed
  root_after    TEXT,
  block_slot    BIGINT,
  block_hash    TEXT,
  body          JSONB NOT NULL,
  recorded_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tx_hash, payroll_id)
);

-- APPEND-ONLY. Every leaf removed by a claim: the history needed to rebuild
-- the trie and prove the leaves that remain.
CREATE TABLE payroll_removed_leaves (
  payroll_id    TEXT NOT NULL,
  beneficiary   TEXT NOT NULL,
  amount        NUMERIC(30, 0) NOT NULL,
  event_seq     BIGINT NOT NULL REFERENCES payroll_events(seq),
  tx_hash       TEXT NOT NULL,
  root_after    TEXT NOT NULL,
  PRIMARY KEY (payroll_id, beneficiary),
  FOREIGN KEY (payroll_id, beneficiary) REFERENCES payroll_leaves(payroll_id, beneficiary)
);

CREATE INDEX payroll_events_by_payroll ON payroll_events (payroll_id, seq);
CREATE INDEX payrolls_by_live_utxo ON payrolls (live_utxo);
CREATE INDEX payroll_leaves_by_member ON payroll_leaves (member_id);
CREATE INDEX payroll_leaves_by_payment_key ON payroll_leaves (payment_key);

-- Enforce append-only on the history tables.
CREATE FUNCTION forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END $$;

CREATE TRIGGER payroll_leaves_append_only
  BEFORE UPDATE OR DELETE ON payroll_leaves
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER payroll_events_append_only
  BEFORE UPDATE OR DELETE ON payroll_events
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER payroll_removed_leaves_append_only
  BEFORE UPDATE OR DELETE ON payroll_removed_leaves
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
