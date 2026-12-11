// M6.6 of docs/PROGRESS.md, REWARDS-PLAN §2.6: what a drop of 10 rows and one of 1,000,000 rows
// cost, measured on the devnet in ../.env. For each size it builds the trie off chain (time,
// memory), locks one payroll UTxO with that root (the funding carries the root, not the rows),
// and claims one leaf against it (the proof grows with the trie). Not part of `just test`: a
// million leaves take minutes and several GB of memory.
//
//   npm run measure:drop -w off-chain                 # 10 and 1,000,000 rows
//   npm run measure:drop -w off-chain -- 10 100000    # other sizes
//
// Needs the devnet (`just -f devnet/Justfile shared`); prints JSON and a Markdown table.

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { type BuiltTx, MeshWallet, TxBuilder, type TxPart, type UTxO, validity } from "@meshsdk/core";
import { deserializeTx } from "@meshsdk/core-cst";
import { ed25519 } from "@noble/curves/ed25519";
import { blake2b } from "@noble/hashes/blake2b";
import { fromBech32, payrollAddress, payrollScript, toBech32 } from "../src/contracts.js";
import { DevnetProvider, resolveNetwork } from "../src/node.js";
import { bytesToHex } from "../src/plutus/data.js";
import type { Address } from "../src/plutus/ledger.js";
import { buildTrie, leafKey, type Payout, planBatch, rootOf } from "../src/payroll/payroll.js";
import { payrollClaim, payrollCreate } from "../src/tx/builders.js";
import { privateKey } from "../src/vectors.js";

const ADA = 1_000_000n;
const LEAF = 2n * ADA;
const LOCKED = 20n * ADA;

function readEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  const path = resolve(import.meta.dirname, "..", "..", ".env");
  if (existsSync(path)) {
    for (const line of readFileSync(path, "utf-8").split(/\r?\n/)) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line);
      if (m?.[2]?.trim()) env[m[1]!] = m[2]!.trim();
    }
  }
  return { ...env, ...(Object.fromEntries(Object.entries(process.env).filter(([, v]) => v)) as Record<string, string>) };
}

const env = readEnv();
if (!env.INDEXER_URL || !env.YACI_ADMIN_URL) {
  console.error("No devnet: start it with `just -f devnet/Justfile shared`.");
  process.exit(1);
}
const sizes = process.argv.slice(2).map(Number).filter((n) => n > 0);
if (sizes.length === 0) sizes.push(10, 1_000_000);

const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const provider = new DevnetProvider(env.INDEXER_URL, env.YACI_ADMIN_URL);
const network = await resolveNetwork(
  { network: "preprod", provider: { kind: "yaci", url: env.INDEXER_URL } },
  provider,
);
const builder = new TxBuilder({ network, provider });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Who = { wallet: MeshWallet; keyHash: string; address: string };
async function who(label: string): Promise<Who> {
  const sk = privateKey(`measure-drop/${RUN}/${label}`);
  const keyHash = bytesToHex(blake2b(ed25519.getPublicKey(sk), { dkLen: 28 }));
  const wallet = new MeshWallet({
    networkId: 0,
    fetcher: provider,
    submitter: provider,
    key: { type: "cli", payment: `5820${bytesToHex(sk)}` },
  });
  await wallet.init();
  return { wallet, keyHash, address: await wallet.getChangeAddress() };
}

async function waitFor(txHash: string) {
  for (let i = 0; i < 120; i++) {
    try {
      await provider.fetchTxInfo(txHash);
      return;
    } catch {
      await sleep(1000);
    }
  }
  throw new Error(`tx ${txHash} not confirmed`);
}

async function submit(built: BuiltTx, signer: Who) {
  await built.addWitnesses(await signer.wallet.signTx(built.tx, true));
  await built.submit();
  await waitFor(built.txHash);
  return built.txHash;
}

/** Size, fee and execution units of a built body. */
function measure(cbor: string) {
  const core = deserializeTx(cbor).toCore();
  const redeemers = core.witness.redeemers ?? [];
  return {
    bytes: cbor.length / 2,
    fee: Number(core.body.fee),
    mem: redeemers.reduce((n, r) => n + Number(r.executionUnits.memory), 0),
    steps: redeemers.reduce((n, r) => n + Number(r.executionUnits.steps), 0),
  };
}

/** `n` key addresses, the claimant first: the others are made-up keys, never spent from. */
function payouts(n: number, claimant: Address): Payout[] {
  const out: Payout[] = [{ beneficiary: claimant, amount: LEAF }];
  for (let i = 1; i < n; i++) {
    const hash = bytesToHex(blake2b(Buffer.from(`measure-drop/${i}`), { dkLen: 28 }));
    out.push({ beneficiary: { payment: { type: "key", hash }, stake: null }, amount: LEAF });
  }
  return out;
}

const owner = await who("owner");
const claimant = await who("claimant");
for (let attempt = 1; ; attempt++) {
  try {
    await provider.addressTopup(owner.address, "1000");
    await provider.addressTopup(claimant.address, "100");
    break;
  } catch (error) {
    if (attempt === 10) throw error;
    await sleep(3000);
  }
}
for (let i = 0; i < 60 && (await provider.fetchAddressUTxOs(claimant.address)).length === 0; i++) await sleep(1000);

const script = payrollScript();
const ownerAddress = fromBech32(owner.address);
const address = payrollAddress(script.hash, ownerAddress.stake ?? { type: "key", hash: owner.keyHash });
const results: Record<string, unknown>[] = [];

for (const n of sizes) {
  let peak = process.memoryUsage().rss;
  const sampler = setInterval(() => {
    peak = Math.max(peak, process.memoryUsage().rss);
  }, 100);
  const started = performance.now();
  const leaves = payouts(n, fromBech32(claimant.address));
  const trie = await buildTrie(leaves);
  const buildSeconds = (performance.now() - started) / 1000;
  const root = rootOf(trie);

  // The funding: one payroll UTxO carrying the root. Only the claimant's tranche needs to be
  // there for a claim; a real drop locks every tranche, which changes the value, not the size.
  const terms = { policyId: "", assetName: "", claimAfter: BigInt(Date.now() - 120_000), owner: ownerAddress };
  const funding = await builder.build(
    payrollCreate({ address, root, terms, value: { "": { "": LOCKED } }, networkId: 0 }),
    { payer: owner.wallet },
  );
  const fundingCost = measure(funding.tx);
  const fundingHash = await submit(funding, owner);
  const live = (await provider.fetchAddressUTxOs(toBech32(address, 0))).find(
    (u: UTxO) => u.input.txHash === fundingHash,
  )!;

  // The claim of the first leaf, with its proof against the whole trie.
  const proveStarted = performance.now();
  const proofSteps = ((await trie.prove(leafKey(leaves[0]!.beneficiary))).toJSON() as unknown[]).length;
  const planned = await planBatch(trie, [leaves[0]!]);
  const proveSeconds = (performance.now() - proveStarted) / 1000;
  clearInterval(sampler);
  const fromSlot = builder.slotAt(Math.max(Number(terms.claimAfter), Date.now() - 60_000), "up");
  const nowSlot = builder.slotAt(Date.now());
  const untilSlot = Math.min(builder.slotAt(Date.now() + 10 * 60_000), nowSlot + 200);
  const parts: TxPart[] = payrollClaim({
    script,
    payroll: live,
    payrollRef: { txHash: live.input.txHash, index: live.input.outputIndex },
    terms,
    planned,
    rootAfter: planned[0]!.rootAfter,
    rest: { "": { "": LOCKED - LEAF } },
    validFromSlot: fromSlot,
    networkId: 0,
  }).map((p) =>
    (p as { kind?: string }).kind === "validity"
      ? validity({ invalidBefore: fromSlot, invalidHereafter: untilSlot })
      : p,
  );
  const claim = await builder.build(parts, { payer: claimant.wallet });
  const claimCost = measure(claim.tx);
  const claimHash = await submit(claim, claimant);

  const result = {
    rows: n,
    root,
    trieBuildSeconds: +buildSeconds.toFixed(1),
    peakRssMB: Math.round(peak / 1e6),
    proofSteps,
    proveSeconds: +proveSeconds.toFixed(2),
    funding: { txHash: fundingHash, ...fundingCost },
    claim: { txHash: claimHash, ...claimCost },
  };
  results.push(result);
  console.log(JSON.stringify(result));
}

const ada = (lovelace: number) => (lovelace / 1e6).toFixed(6);
console.log(`
| Rows | Trie build | Peak memory | Funding: bytes / fee ADA | Proof steps | Claim: bytes / fee ADA / mem / steps |
|---:|---:|---:|---:|---:|---:|`);
for (const r of results as {
  rows: number;
  trieBuildSeconds: number;
  peakRssMB: number;
  proofSteps: number;
  funding: ReturnType<typeof measure>;
  claim: ReturnType<typeof measure>;
}[]) {
  console.log(
    `| ${r.rows.toLocaleString("en")} | ${r.trieBuildSeconds} s | ${r.peakRssMB} MB | ${r.funding.bytes} / ${ada(r.funding.fee)} | ${r.proofSteps} | ${r.claim.bytes} / ${ada(r.claim.fee)} / ${r.claim.mem.toLocaleString("en")} / ${r.claim.steps.toLocaleString("en")} |`,
  );
}
process.exit(0);
