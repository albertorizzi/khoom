// End-to-end tests on a local Yaci DevKit devnet.
//
// Runs only when INDEXER_URL and YACI_ADMIN_URL are set (../.env, written
// by `just -f devnet/Justfile dev`); otherwise every test is skipped.
//
//   1. native-script treasury 2-of-3: fund, spend with 2 signatures,
//      refuse 1 signature;
//   2. payroll owned by the treasury: create, batch claim by a relayer,
//      take the rest back with the treasury's signatures;
//   3. multichain smart account (Cardano + Bitcoin + Ethereum): create it
//      (mint the settings NFT and register its stake credential in one
//      transaction), register the spend_limit rule's credential, deposit,
//      spend 3-of-3 with real BTC/ETH signatures, refuse a missing
//      signature, approve a DeFi datum, change the settings to 2-of-3 with
//      a spend_limit rule, then spend within and over the limit.

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  MeshWallet,
  TxBuilder,
  collateral as collateralPart,
  collateralReturn,
  output,
  type BuiltTx,
  type Payer,
  type TxPart,
  type UTxO,
} from "@meshsdk/core";
import { DevnetProvider, resolveNetwork } from "../src/node.js";
import { ed25519 } from "@noble/curves/ed25519";
import { blake2b } from "@noble/hashes/blake2b";
import { beforeAll, describe, expect, it } from "vitest";
import {
  fromBech32,
  payrollAddress,
  payrollScript,
  ruleScript,
  smartAccountAddress,
  smartAccountScript,
  toBech32,
} from "../src/contracts.js";
import { bytesToHex, constr, hexToBytes, serialiseHex } from "../src/plutus/data.js";
import { outRefData, type Address, type TxOutput } from "../src/plutus/ledger.js";
import { buildTrie, planBatch, rootOf, total, type Payout } from "../src/payroll/payroll.js";
import {
  accountSettingsData,
  spendDigest,
  spendLimitConfig,
  type AccountSettings,
  type Signer,
} from "../src/smart-account/intent.js";
import { publicKeyFor, signDigest } from "../src/smart-account/wallets.js";
import { treasury } from "../src/treasury/native-script.js";
import {
  holdsSettings,
  payrollClaim,
  payrollCreate,
  payrollReclaim,
  registerScriptStake,
  settingsOutput,
  smartAccountCreate,
  smartAccountExecute,
  smartAccountUpdateSettings,
  treasurySpend,
} from "../src/tx/builders.js";
import { privateKey } from "../src/vectors.js";

function readEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  const path = resolve(__dirname, "..", "..", ".env");
  if (existsSync(path)) {
    for (const line of readFileSync(path, "utf-8").split(/\r?\n/)) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line);
      if (m) env[m[1]!] = m[2]!.trim();
    }
  }
  return { ...env, ...Object.fromEntries(Object.entries(process.env).filter(([, v]) => v) as [string, string][]) };
}

const env = readEnv();
const enabled = !!env.INDEXER_URL && !!env.YACI_ADMIN_URL;
// Tests and hooks that wait for the chain. Vitest's default hook timeout
// (10 s) is too short for the faucet top-up and a confirmed transaction.
const CHAIN_TIMEOUT = 300_000;
const ADA = 1_000_000n;

type Member = { name: string; wallet: MeshWallet; keyHash: string; address: string };

// Fresh Cardano keys every run: a shared devnet (`just -f devnet/Justfile shared`) may run
// another session's tests at the same time, and the same keys would spend each other's UTxOs.
const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

describe.skipIf(!enabled)("devnet (Yaci DevKit)", { timeout: CHAIN_TIMEOUT }, () => {
  let provider: DevnetProvider;
  // One builder for every transaction, on the provider the wallets read
  // through (one cache). It evaluates the scripts locally, on the devnet's
  // slot clock.
  let builder: TxBuilder;
  let alice: Member, bob: Member, carol: Member, dave: Member;

  async function member(name: string): Promise<Member> {
    const sk = privateKey(`devnet/${RUN}/${name}`);
    const keyHash = bytesToHex(blake2b(ed25519.getPublicKey(sk), { dkLen: 28 }));
    const wallet = new MeshWallet({
      networkId: 0,
      fetcher: provider,
      submitter: provider,
      key: { type: "cli", payment: "5820" + bytesToHex(sk) },
    });
    await wallet.init();
    return { name, wallet, keyHash, address: await wallet.getChangeAddress() };
  }

  async function waitFor(txHash: string): Promise<void> {
    for (let i = 0; i < 90; i++) {
      try {
        await provider.fetchTxInfo(txHash);
        return;
      } catch {
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
    throw new Error(`tx ${txHash} not confirmed`);
  }

  async function utxosAt(address: string): Promise<UTxO[]> {
    return provider.fetchAddressUTxOs(address);
  }

  const lovelaceOf = (us: UTxO[]) =>
    us.reduce((n, u) => n + BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0"), 0n);

  /** Builds with a member's wallet as payer (fees, collateral, change), or another payer. */
  const build = (parts: TxPart[], payer: Member | Exclude<Payer, string>) =>
    builder.build(parts, { payer: "keyHash" in payer ? payer.wallet : payer });

  /** The members' witness sets, as wallets give them (signTx(tx, true)). */
  async function witness(built: BuiltTx, signers: Member[]): Promise<void> {
    for (const s of signers) await built.addWitnesses(await s.wallet.signTx(built.tx, true));
  }

  /** Collects the members' witnesses, submits and waits for the block. */
  async function signAndSubmit(built: BuiltTx, signers: Member[]): Promise<string> {
    await witness(built, signers);
    await built.submit();
    await waitFor(built.txHash);
    return built.txHash;
  }

  async function payFrom(from: Member, to: string, amount: bigint): Promise<string> {
    return signAndSubmit(await build([output({ address: to, value: { lovelace: amount } })], from), [from]);
  }

  async function collateral(m: Member): Promise<UTxO> {
    const us = await utxosAt(m.address);
    const c = us.find((u) => u.output.amount.length === 1 && BigInt(u.output.amount[0]!.quantity) >= 5n * ADA);
    if (!c) throw new Error(`${m.name} has no collateral UTxO`);
    return c;
  }

  beforeAll(async () => {
    provider = new DevnetProvider(env.INDEXER_URL, env.YACI_ADMIN_URL);
    const network = await resolveNetwork(
      { network: "preprod", networkId: 0, provider: { kind: "yaci", url: env.INDEXER_URL }, mnemonic: [] },
      provider,
    );
    builder = new TxBuilder({ network, provider });
    [alice, bob, carol, dave] = await Promise.all(["alice", "bob", "carol", "dave"].map(member));
    // A top-up can still be refused, or time out, on a busy devnet: retry.
    // (Test files no longer share the faucet at once: see vitest.config.ts.)
    for (let attempt = 1; ; attempt++) {
      try {
        await provider.addressTopup(alice.address, "20000");
        break;
      } catch (error) {
        if (attempt === 10) throw error;
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
    for (let i = 0; i < 60 && lovelaceOf(await utxosAt(alice.address)) === 0n; i++) {
      await new Promise((r) => setTimeout(r, 1000));
    }
    // A second UTxO for collateral.
    await payFrom(alice, alice.address, 50n * ADA);
  }, CHAIN_TIMEOUT);

  // ------------------------------------------------------------ treasury

  describe("native-script treasury 2-of-3", () => {
    let t: ReturnType<typeof treasury>;

    beforeAll(async () => {
      t = treasury({ members: [alice.keyHash, bob.keyHash, carol.keyHash], required: 2 }, { type: "script" }, 0);
      await payFrom(alice, t.address, 1_000n * ADA);
    }, CHAIN_TIMEOUT);

    // The treasury pays its own fee: change back to it, no other UTxO.
    const treasuryPayer = () => ({ changeAddress: t.address, utxos: [] });

    it("spends with 2 signatures", async () => {
      const before = lovelaceOf(await utxosAt(dave.address));
      const built = await build(
        [
          ...treasurySpend({
            utxos: (await utxosAt(t.address)).slice(0, 1),
            scriptCbor: t.scriptCbor!,
            signers: [alice.keyHash, bob.keyHash],
          }),
          output({ address: dave.address, value: { lovelace: 10n * ADA } }),
        ],
        treasuryPayer(),
      );
      await signAndSubmit(built, [alice, bob]);
      expect(lovelaceOf(await utxosAt(dave.address)) - before).toBe(10n * ADA);
    });

    it("refuses 1 signature", async () => {
      const built = await build(
        [
          ...treasurySpend({
            utxos: (await utxosAt(t.address)).slice(0, 1),
            scriptCbor: t.scriptCbor!,
            signers: [alice.keyHash],
          }),
          output({ address: dave.address, value: { lovelace: 10n * ADA } }),
        ],
        treasuryPayer(),
      );
      await witness(built, [alice]);
      // Sent as it is, past the builder's own check: the ledger refuses it.
      await expect(provider.submitTx(built.partialTx)).rejects.toThrow();
    });

    // ------------------------------------------------------------ payroll

    describe("payroll owned by the treasury", () => {
      const script = payrollScript();
      let address: Address;
      let payouts: Payout[];

      beforeAll(() => {
        // Funds keep the treasury's stake credential while they wait.
        address = payrollAddress(script.hash, { type: "script", hash: t.scriptHash });
        payouts = [bob, carol, dave].map((m, i) => ({ beneficiary: fromBech32(m.address), amount: BigInt(30 - 10 * i) * ADA }));
      });

      async function latest() {
        const b = await provider.fetchLatestBlock();
        return { slot: Number(b.slot), timeMs: BigInt(b.time) * 1000n };
      }

      it("create -> batch claim by a relayer -> the multisig takes the rest back", async () => {
        const now = await latest();
        const terms = { policyId: "", assetName: "", claimAfter: now.timeMs - 60_000n, owner: fromBech32(t.address) };
        const trie = await buildTrie(payouts);
        const locked = total(payouts) + 2n * ADA;

        // 1. The company locks the period.
        const create = await build(
          payrollCreate({ address, root: rootOf(trie), terms, value: { "": { "": locked } }, networkId: 0 }),
          alice,
        );
        const createHash = await signAndSubmit(create, [alice]);
        const payrollBech32 = toBech32(address, 0);
        const [payroll] = (await utxosAt(payrollBech32)).filter((u) => u.input.txHash === createHash);
        expect(payroll).toBeDefined();

        // 2. Alice relays a batch claim for Bob and Carol.
        const planned = await planBatch(trie, payouts.slice(0, 2));
        const payrollRef = { txHash: payroll!.input.txHash, index: payroll!.input.outputIndex };
        const bobBefore = lovelaceOf(await utxosAt(bob.address));
        const claim = await build(
          payrollClaim({
            script, payroll: payroll!, payrollRef, terms, planned,
            rootAfter: planned[1]!.rootAfter,
            rest: { "": { "": locked - 50n * ADA } },
            validFromSlot: (await latest()).slot,
            networkId: 0,
          }),
          alice,
        );
        const claimHash = await signAndSubmit(claim, [alice]);
        expect(lovelaceOf(await utxosAt(bob.address)) - bobBefore).toBe(30n * ADA);
        // The payout carries the tag: inline datum = payroll OutputReference.
        const tagged = (await utxosAt(bob.address)).find((u) => u.input.txHash === claimHash);
        expect(tagged?.output.plutusData).toBe(serialiseHex(outRefData(payrollRef)));

        // 3. The treasury takes the rest back: it spends one of its own
        //    UTxOs in the same transaction, signed by 2 of 3 members.
        const [rest] = (await utxosAt(payrollBech32)).filter((u) => u.input.txHash === claimHash);
        expect(rest).toBeDefined();
        //    The change goes to the treasury; Alice lends the collateral.
        const reclaim = await build(
          [
            ...payrollReclaim({ script, payroll: rest! }),
            ...treasurySpend({
              utxos: (await utxosAt(t.address)).slice(0, 1),
              scriptCbor: t.scriptCbor!,
              signers: [alice.keyHash, bob.keyHash],
            }),
            collateralPart({ utxo: await collateral(alice) }),
            collateralReturn({ address: alice.address }),
          ],
          { changeAddress: t.address, utxos: [] },
        );
        await signAndSubmit(reclaim, [alice, bob]);
        expect((await utxosAt(payrollBech32)).filter((u) => u.input.txHash === claimHash)).toEqual([]);
      });

      it("the last claim closes the UTxO: no continuing output, the deposit goes to the submitter", async () => {
        const now = await latest();
        const terms = { policyId: "", assetName: "", claimAfter: now.timeMs - 60_000n, owner: fromBech32(t.address) };
        const last = [payouts[2]!]; // dave, 10 ADA
        const trie = await buildTrie(last);
        const create = await build(
          payrollCreate({ address, root: rootOf(trie), terms, value: { "": { "": total(last) + 2n * ADA } }, networkId: 0 }),
          alice,
        );
        const createHash = await signAndSubmit(create, [alice]);
        const payrollBech32 = toBech32(address, 0);
        const [payroll] = (await utxosAt(payrollBech32)).filter((u) => u.input.txHash === createHash);

        const planned = await planBatch(trie, last);
        const daveBefore = lovelaceOf(await utxosAt(dave.address));
        const claim = await build(
          payrollClaim({
            script, payroll: payroll!,
            payrollRef: { txHash: payroll!.input.txHash, index: payroll!.input.outputIndex },
            terms, planned,
            rootAfter: planned[0]!.rootAfter,
            rest: { "": { "": 2n * ADA } },
            validFromSlot: (await latest()).slot,
            networkId: 0,
          }),
          alice,
        );
        const claimHash = await signAndSubmit(claim, [alice]);
        expect(lovelaceOf(await utxosAt(dave.address)) - daveBefore).toBe(10n * ADA);
        // Closed: nothing new at the payroll address.
        expect((await utxosAt(payrollBech32)).filter((u) => u.input.txHash === claimHash)).toEqual([]);
      });

      it("refuses a reclaim without the treasury input", async () => {
        const now = await latest();
        const terms = { policyId: "", assetName: "", claimAfter: now.timeMs, owner: fromBech32(t.address) };
        const trie = await buildTrie(payouts);
        const create = await build(
          payrollCreate({ address, root: rootOf(trie), terms, value: { "": { "": 70n * ADA } }, networkId: 0 }),
          alice,
        );
        const createHash = await signAndSubmit(create, [alice]);
        const [payroll] = (await utxosAt(toBech32(address, 0))).filter((u) => u.input.txHash === createHash);
        // Refused by the payroll script when the build evaluates it.
        await expect(build(payrollReclaim({ script, payroll: payroll! }), alice)).rejects.toMatchObject({
          code: "EVALUATION_FAILED",
        });
      });
    });
  });

  // ------------------------------------------------------ smart account

  describe("multichain smart account (Cardano + Bitcoin + Ethereum)", () => {
    let signers: Signer[];
    let script: ReturnType<typeof smartAccountScript>;
    let limit: ReturnType<typeof ruleScript>;
    let accountBech32: string;
    let settings: AccountSettings;

    /** Registers a rule's stake credential; already registered is fine (a persistent devnet keeps it). */
    async function registerRule(rule: ReturnType<typeof ruleScript>) {
      try {
        await signAndSubmit(await build(registerScriptStake({ script: rule, redeemer: 0n }), alice), [alice]);
      } catch (error) {
        const text = `${(error as Error)?.message ?? ""} ${JSON.stringify(error)} ${String((error as Error)?.cause ?? "")}`;
        if (!/StakeKeyRegistered/.test(text)) throw error;
      }
    }

    const settingsUtxo = async () => {
      const found = (await utxosAt(accountBech32)).filter((u) => holdsSettings(u, script));
      expect(found).toHaveLength(1);
      return found[0]!;
    };

    const label = { bitcoin: "devnet/btc", ethereum: "devnet/eth" } as const;
    const sign = (types: ("bitcoin" | "ethereum")[], digest: Uint8Array) =>
      types.map((type) => ({ index: type === "bitcoin" ? 1 : 2, signature: signDigest(type, privateKey(label[type]), digest) }));

    beforeAll(async () => {
      signers = [
        { type: "cardano", keyHash: alice.keyHash },
        { type: "bitcoin", publicKey: publicKeyFor("bitcoin", privateKey("devnet/btc")) },
        { type: "ethereum", publicKey: publicKeyFor("ethereum", privateKey("devnet/eth")) },
      ];
      settings = { signers, threshold: 3, spendRules: [] };

      // 1. Alice creates the account: a fresh UTxO of hers is the seed. The
      //    same transaction registers its stake credential Script(h): every
      //    spend runs a withdraw-zero from it, so the spends below fail if
      //    the registration is missing (nothing else registers it).
      const seedHash = await payFrom(alice, alice.address, 5n * ADA);
      const seed = (await utxosAt(alice.address)).find(
        (u) => u.input.txHash === seedHash && lovelaceOf([u]) === 5n * ADA,
      )!;
      script = smartAccountScript({ txHash: seed.input.txHash, index: seed.input.outputIndex }, 0);
      const address = smartAccountAddress(script.hash, "self");
      accountBech32 = toBech32(address, 0);
      const create = await build(
        smartAccountCreate({ script, seed, settings, address, creator: alice.keyHash, registerStake: true, networkId: 0 }),
        alice,
      );
      // One transaction, one signature: the creator's.
      expect(create.signers.keyHashes).toEqual([alice.keyHash]);
      await signAndSubmit(create, [alice]);

      // 2. Register the spend_limit rule's stake credential: once a rule is
      //    in the settings, every spend runs it as withdraw-zero.
      limit = ruleScript("spend_limit", 0);
      await registerRule(limit);

      // 3. Deposit: a plain payment to the account address.
      await payFrom(alice, accountBech32, 50n * ADA);
    }, CHAIN_TIMEOUT);

    // Spends the largest account UTxO (never the settings): `amount` to
    // carol (with `datum`, as a DeFi order would carry), the rest back.
    async function execute(
      witnessTypes: ("bitcoin" | "ethereum")[],
      opts: { datum?: TxOutput["datum"]; amount?: bigint } = {},
    ) {
      const amount = opts.amount ?? 10n * ADA;
      const [utxo] = (await utxosAt(accountBech32))
        .filter((u) => !holdsSettings(u, script))
        .sort((x, y) => (lovelaceOf([y]) > lovelaceOf([x]) ? 1 : -1));
      const outputs: TxOutput[] = [
        { address: fromBech32(carol.address), assets: { "": { "": amount } }, datum: opts.datum ?? { type: "none" }, referenceScript: null },
        {
          address: fromBech32(accountBech32),
          assets: { "": { "": lovelaceOf([utxo!]) - amount } },
          datum: { type: "none" },
          referenceScript: null,
        },
      ];
      const refs = [{ txHash: utxo!.input.txHash, index: utxo!.input.outputIndex }];
      const built = await build(
        smartAccountExecute({
          script,
          settingsUtxo: await settingsUtxo(),
          signers,
          rules: settings.spendRules.length ? [limit] : [],
          utxos: [utxo!],
          outputs,
          witnesses: sign(witnessTypes, spendDigest(script.hash, refs, outputs)),
          cardanoSigners: [alice.keyHash],
          networkId: 0,
        }),
        alice,
      );
      return signAndSubmit(built, [alice]);
    }

    it("the settings NFT sits at the account with the settings datum", async () => {
      const u = await settingsUtxo();
      expect(u.output.plutusData).toBe(serialiseHex(accountSettingsData(settings)));
    });

    it("refuses a spend with only the Bitcoin signature (3-of-3)", async () => {
      // Rejected by the script (evaluation), not by anything else.
      await expect(execute(["bitcoin"])).rejects.toMatchObject({ code: "EVALUATION_FAILED" });
    });

    it("spends with Cardano + Bitcoin + Ethereum signatures", async () => {
      const carolBefore = lovelaceOf(await utxosAt(carol.address));
      const accountBefore = lovelaceOf(await utxosAt(accountBech32));
      await execute(["bitcoin", "ethereum"]);
      expect(lovelaceOf(await utxosAt(carol.address)) - carolBefore).toBe(10n * ADA);
      expect(accountBefore - lovelaceOf(await utxosAt(accountBech32))).toBe(10n * ADA);
    });

    it("approves an output with an inline datum (DeFi order)", async () => {
      const order = constr(0, [hexToBytes(alice.keyHash), 42n]);
      const hash = await execute(["bitcoin", "ethereum"], { datum: { type: "inline", data: order } });
      const paid = (await utxosAt(carol.address)).find((u) => u.input.txHash === hash);
      expect(paid?.output.plutusData).toBe(serialiseHex(order));
    });

    it("changes the settings (3-of-3 approve): 2-of-3 with a 15 ADA spend limit", async () => {
      const current = await settingsUtxo();
      const next: AccountSettings = {
        signers,
        threshold: 2,
        spendRules: [{ script: limit.hash, config: spendLimitConfig({ lovelace: 15n * ADA }) }],
      };
      const settingsOut = settingsOutput(script, fromBech32(accountBech32), next, lovelaceOf([current]));
      const refs = [{ txHash: current.input.txHash, index: current.input.outputIndex }];
      const built = await build(
        smartAccountUpdateSettings({
          script,
          settingsUtxo: current,
          signers,
          settings: next,
          witnesses: sign(["bitcoin", "ethereum"], spendDigest(script.hash, refs, [settingsOut])),
          cardanoSigners: [alice.keyHash],
          networkId: 0,
        }),
        alice,
      );
      await signAndSubmit(built, [alice]);
      settings = next;
      expect((await settingsUtxo()).output.plutusData).toBe(serialiseHex(accountSettingsData(next)));
    });

    it("with the new settings: 2 approvals and 10 ADA pass", async () => {
      const carolBefore = lovelaceOf(await utxosAt(carol.address));
      await execute(["bitcoin"]);
      expect(lovelaceOf(await utxosAt(carol.address)) - carolBefore).toBe(10n * ADA);
    });

    it("with the new settings: 20 ADA is over the spend limit", async () => {
      await expect(execute(["bitcoin", "ethereum"], { amount: 20n * ADA })).rejects.toMatchObject({
        code: "EVALUATION_FAILED",
      });
    });
  });
});
