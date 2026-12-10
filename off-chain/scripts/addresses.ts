// Writes ../blueprint/addresses.json from ../blueprint/plutus.json:
//
// - every validator of the blueprint with its hash and size;
// - the addresses of the contracts that take no parameters (payroll);
// - the addresses of the parameterised contracts with EXAMPLE parameters
//   (smart account, native-script treasury). Example parameters use keys
//   derived from public labels: they are for checking the tooling and the
//   address derivation, never for funds.
//
//   npm run addresses
//
// Hashes are recomputed from the compiled code and checked against the ones
// in plutus.json, so the file also proves that the off-chain bindings and the
// blueprint agree.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sha256 } from "@noble/hashes/sha256";
import { blake2b } from "@noble/hashes/blake2b";
import { ed25519 } from "@noble/curves/ed25519";
import {
  payrollAddress,
  payrollScript,
  smartAccountAddress,
  ruleScript,
  smartAccountScript,
  toBech32,
  type Blueprint,
} from "../src/contracts.js";
import { bytesToHex, serialiseHex } from "../src/plutus/data.js";
import type { Address } from "../src/plutus/ledger.js";
import {
  SETTINGS_TOKEN_NAME,
  accountSettingsData,
  spendLimitConfig,
  type AccountSettings,
  type Signer,
} from "../src/smart-account/intent.js";
import { publicKeyFor } from "../src/smart-account/wallets.js";
import { toCardanoCliJson, treasury } from "../src/treasury/native-script.js";

const here = dirname(fileURLToPath(import.meta.url));
const blueprintPath = resolve(here, "..", "..", "blueprint", "plutus.json");
const outPath = resolve(here, "..", "..", "blueprint", "addresses.json");

const raw = readFileSync(blueprintPath, "utf-8");
const blueprint = JSON.parse(raw) as Blueprint & {
  preamble: { title: string; version: string; plutusVersion: string; compiler?: { name: string; version: string } };
  validators: { title: string; hash: string; compiledCode: string; parameters?: { title: string }[] }[];
};

// ----------------------------------------------------------- example keys

const exampleKey = (label: string) => sha256(new TextEncoder().encode(`khoom/example/${label}`));
const keyHash = (label: string) => bytesToHex(blake2b(ed25519.getPublicKey(exampleKey(label)), { dkLen: 28 }));

const EXAMPLE = {
  alice: keyHash("alice"),
  bob: keyHash("bob"),
  carol: keyHash("carol"),
  creatorStake: keyHash("creator-stake"),
  bitcoin: publicKeyFor("bitcoin", exampleKey("bitcoin")),
  ethereum: publicKeyFor("ethereum", exampleKey("ethereum")),
};

const networks = { testnet: 0, mainnet: 1 } as const;
const both = (address: Address) => ({
  testnet: toBech32(address, networks.testnet),
  mainnet: toBech32(address, networks.mainnet),
});

// -------------------------------------------------------------- validators

const validators = blueprint.validators.map((v) => ({
  title: v.title,
  hash: v.hash,
  sizeBytes: v.compiledCode.length / 2,
  parameters: ((v.parameters ?? []) as { title: string }[]).map((p) => p.title),
}));

const hashOf = (suffix: string) => {
  const v = blueprint.validators.find((x) => x.title.endsWith(suffix));
  if (!v) throw new Error(`validator ${suffix} not in the blueprint`);
  return v.hash;
};

// ----------------------------------------------------------------- payroll

const payroll = payrollScript(blueprint);
if (payroll.hash !== hashOf("payroll.spend")) {
  throw new Error(`payroll hash ${payroll.hash} != blueprint ${hashOf("payroll.spend")}`);
}

const payrollEntry = {
  hash: payroll.hash,
  parameters: "none: one script for every company and period",
  addresses: {
    noStake: both(payrollAddress(payroll.hash, null)),
    exampleCreatorStakeKey: both(payrollAddress(payroll.hash, { type: "key", hash: EXAMPLE.creatorStake })),
  },
  note: "A real payroll UTxO sits at payroll + the creator's stake credential (key or script).",
};

// ----------------------------------------------------------- smart account

// Dummy seed: a real account uses a UTxO of the creator, spent when the
// settings NFT is minted.
const seed = { txHash: "5e".repeat(32), index: 0 };
const account = smartAccountScript(seed, networks.testnet, blueprint);
const accountMainnet = smartAccountScript(seed, networks.mainnet, blueprint);
const unlockAfter = ruleScript("unlock_after", networks.testnet, blueprint);
const spendLimit = ruleScript("spend_limit", networks.testnet, blueprint);
const signers: Signer[] = [
  { type: "cardano", keyHash: EXAMPLE.alice },
  { type: "bitcoin", publicKey: EXAMPLE.bitcoin },
  { type: "ethereum", publicKey: EXAMPLE.ethereum },
];
const exampleSettings: AccountSettings = {
  signers,
  threshold: 2,
  spendRules: [{ script: spendLimit.hash, config: spendLimitConfig({ lovelace: 1_000_000_000n }) }],
};

const smartAccountEntry = {
  unappliedHash: hashOf("smart_account.spend"),
  parameters: "seed: OutputReference (spent by the creation transaction)",
  example: {
    seed,
    hash: account.hash,
    settingsNft: { policyId: account.hash, assetName: SETTINGS_TOKEN_NAME, unit: account.hash + SETTINGS_TOKEN_NAME },
    addresses: {
      selfStaking: both(smartAccountAddress(account.hash, "self")),
      exampleCreatorStakeKey: both(smartAccountAddress(account.hash, { keyHash: EXAMPLE.creatorStake })),
    },
    rewardAddress: { testnet: account.rewardAddress, mainnet: accountMainnet.rewardAddress },
    settings: {
      signers,
      threshold: exampleSettings.threshold,
      spendRules: [{ script: spendLimit.hash, rule: "spend_limit", config: { lovelace: "1000000000" } }],
      datumCbor: serialiseHex(accountSettingsData(exampleSettings)),
    },
  },
  note: "Each account has its own hash (= settings NFT policy). Signers, threshold and spend rules live in the settings datum and change without moving funds.",
};

const rulesEntry = Object.fromEntries(
  [
    ["unlock_after", unlockAfter, "Int: POSIX ms; funds move only from then on"],
    ["spend_limit", spendLimit, "SpendLimit { lovelace, policy_id, asset_name, quantity }: cap per transaction"],
  ].map(([name, s, config]) => {
    const script = s as typeof unlockAfter;
    const mainnet = ruleScript(name as "unlock_after", networks.mainnet, blueprint);
    if (script.hash !== hashOf(`${name}.withdraw`)) throw new Error(`${name} hash mismatch`);
    return [
      name,
      {
        hash: script.hash,
        parameters: "none: one script for every account",
        configuration: config,
        rewardAddress: { testnet: script.rewardAddress, mainnet: mainnet.rewardAddress },
      },
    ];
  }),
);

// ---------------------------------------------------------------- treasury

const members = [EXAMPLE.alice, EXAMPLE.bob, EXAMPLE.carol];
const t = treasury({ members, required: 2 }, { type: "script" }, networks.testnet);
const tMainnet = treasury({ members, required: 2 }, { type: "script" }, networks.mainnet);
const tCreator = treasury({ members, required: 2 }, { type: "creator", stakeKeyHash: EXAMPLE.creatorStake }, networks.testnet);
const tCreatorMainnet = treasury(
  { members, required: 2 },
  { type: "creator", stakeKeyHash: EXAMPLE.creatorStake },
  networks.mainnet,
);

const treasuryEntry = {
  kind: "native script (no Plutus validator); Cardano-only, not developed further for now: the smart account is the treasury",
  example: {
    parameters: { members, required: 2 },
    hash: t.scriptHash,
    addresses: {
      selfStaking: { testnet: t.address, mainnet: tMainnet.address },
      exampleCreatorStakeKey: { testnet: tCreator.address, mainnet: tCreatorMainnet.address },
    },
    cardanoCli: toCardanoCliJson(t.script),
  },
};

// ------------------------------------------------------------------ output

const out = {
  generatedBy: "off-chain/scripts/addresses.ts",
  blueprint: {
    title: blueprint.preamble.title,
    version: blueprint.preamble.version,
    plutusVersion: blueprint.preamble.plutusVersion,
    compiler: blueprint.preamble.compiler ?? null,
    sha256: createHash("sha256").update(raw).digest("hex"),
  },
  validators,
  payroll: payrollEntry,
  smartAccount: smartAccountEntry,
  spendRules: rulesEntry,
  treasury: treasuryEntry,
  exampleKeys: {
    warning: "Example parameters: keys derived from public labels. Never send funds to these addresses.",
    ...EXAMPLE,
  },
};

writeFileSync(outPath, JSON.stringify(out, null, 2) + "\n");
console.log(`wrote ${outPath}`);
console.log(`  payroll        ${payroll.hash}`);
console.log(`  smart_account  ${smartAccountEntry.unappliedHash} (unapplied), example ${account.hash}`);
console.log(`  unlock_after   ${unlockAfter.hash}`);
console.log(`  spend_limit    ${spendLimit.hash}`);
console.log(`  treasury       example ${t.scriptHash}`);
