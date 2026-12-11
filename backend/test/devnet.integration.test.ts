// The treasury walk-through on a local Yaci DevKit devnet, through the API: an admin previews
// and creates a 2-of-3 treasury (two Cardano signers, one Ethereum), signs the creation with
// `signTx(cbor, true)` as the dApp does, follows it to `confirmed`, sees the treasury `active`,
// and sees a plain payment from an unrelated wallet (the devnet faucet) in its balance.
//
// The chain is the real one the server would create from the environment, pointed at the
// devnet. Runs only when INDEXER_URL and YACI_ADMIN_URL are set (`just test-integration` sets
// them; so does `just -f devnet/Justfile dev`, in the root .env); otherwise it is skipped.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type {
  AccountBalance,
  AccountPreview,
  CreatedAccount,
  OrganizationSummary,
  TreasuryAccount,
  UnsignedTransaction,
} from "@khoom/model";
import { cardanoTestWallet } from "@khoom/off-chain";
import type { DevnetProvider } from "@khoom/off-chain/node";
import { MeshWallet, type UTxO } from "@meshsdk/core";
import { deserializeTx, toTxUnspentOutput } from "@meshsdk/core-cst";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Chain, createChain } from "../src/chain/provider.ts";
import { members } from "../src/db/schema.ts";
import { testApp } from "./helpers/app.ts";
import { type CardanoTestWallet, ethKey, ethPublicKeyOf, signInCardano } from "./helpers/auth.ts";

/** The root .env under the process environment, as the off-chain devnet test reads them. */
function readEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  const path = resolve(import.meta.dirname, "..", "..", ".env");
  if (existsSync(path)) {
    for (const line of readFileSync(path, "utf-8").split(/\r?\n/)) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line);
      if (m?.[1] && m[2] !== undefined) env[m[1]] = m[2].trim();
    }
  }
  for (const [key, value] of Object.entries(process.env)) if (value) env[key] = value;
  return env;
}

const env = readEnv();
const enabled = !!env.INDEXER_URL && !!env.YACI_ADMIN_URL;
const CHAIN_TIMEOUT = 300_000;
const ADA = 1_000_000n;
const ETH_SIGNER = ethPublicKeyOf(ethKey("55"));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const lovelaceOf = (us: readonly UTxO[]) =>
  us.reduce(
    (n, u) => n + BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0"),
    0n,
  );

describe.skipIf(!enabled)("treasury walk-through (Yaci devnet)", { timeout: CHAIN_TIMEOUT }, () => {
  let chain: Chain;
  let harness: Awaited<ReturnType<typeof testApp>>;
  let app: FastifyInstance;
  let alice: CardanoTestWallet;
  /** Alice's wallet as the browser has it: the same mnemonic, answering `signTx`. */
  let aliceWallet: MeshWallet;
  let cookie: string;
  let org: OrganizationSummary;
  let ids: { alice: string; bob: string; eve: string };

  const send = (method: "GET" | "POST", url: string, payload?: object) =>
    app.inject({ method, url, payload, headers: { cookie } });

  /** Waits until `check` holds, polling every two seconds. */
  async function until<T>(what: string, read: () => Promise<T>, check: (v: T) => boolean) {
    let last: T | undefined;
    for (let i = 0; i < 60; i++) {
      last = await read();
      if (check(last)) return last;
      await sleep(2000);
    }
    throw new Error(`timed out waiting for ${what}; last: ${JSON.stringify(last)}`);
  }

  /** The faucet, retried: it fails now and then while another test uses it. */
  async function topup(address: string, ada: number) {
    const faucet = chain.provider as DevnetProvider;
    for (let attempt = 1; ; attempt++) {
      try {
        await faucet.addressTopup(address, String(ada));
        return;
      } catch (error) {
        if (attempt === 10) throw error;
        await sleep(3000);
      }
    }
  }

  beforeAll(async () => {
    chain = await createChain({
      CARDANO_NETWORK: "preprod",
      DEMETER_API_KEY: "",
      INDEXER_URL: env.INDEXER_URL ?? "",
      YACI_ADMIN_URL: env.YACI_ADMIN_URL ?? "",
    });
    harness = await testApp({ chain });
    app = harness.app;

    // Fresh keys every run, so a persistent devnet carries nothing over from the last one.
    const words = MeshWallet.brew() as string[];
    alice = await cardanoTestWallet(words);
    aliceWallet = new MeshWallet({ networkId: 0, key: { type: "mnemonic", words } });
    await aliceWallet.init();
    const bob = await cardanoTestWallet(MeshWallet.brew() as string[]);

    cookie = await signInCardano(app, alice);
    const created = await send("POST", "/api/organizations", {
      name: "Acme",
      displayName: "Alice",
      signerWallet: { chain: "cardano", key: alice.keyHash },
    });
    expect(created.statusCode, created.body).toBe(200);
    org = created.json() as OrganizationSummary;
    // Two more accepted signers, as if they had answered their invitations.
    const [aliceMember] = await harness.db.select().from(members);
    const [bobMember, eveMember] = await harness.db
      .insert(members)
      .values([
        {
          organizationId: org.id,
          displayName: "Bob",
          isSigner: true,
          signerType: "cardano",
          signerKey: bob.keyHash,
        },
        {
          organizationId: org.id,
          displayName: "Eve",
          isSigner: true,
          signerType: "ethereum",
          signerKey: ETH_SIGNER,
        },
      ])
      .returning();
    if (!aliceMember || !bobMember || !eveMember) throw new Error("no members");
    ids = { alice: aliceMember.id, bob: bobMember.id, eve: eveMember.id };

    // Two UTxOs in Alice's wallet: one becomes the seed, the other is her collateral.
    await topup(alice.address, 100);
    await topup(alice.address, 10);
    await until(
      "Alice's funds",
      () => chain.utxosAt(alice.address),
      (us) => us.length >= 2,
    );
  }, CHAIN_TIMEOUT);

  afterAll(async () => {
    await harness?.[Symbol.asyncDispose]();
  });

  /** What the dApp sends: the change address, the UTxOs and the collateral, CIP-30 CBOR. */
  async function walletContext() {
    const utxos = await chain.utxosAt(alice.address);
    const cbor = (u: UTxO) => toTxUnspentOutput(u).toCbor();
    const collateral = utxos
      .filter((u) => u.output.amount.length === 1 && lovelaceOf([u]) >= 5n * ADA)
      .sort((a, b) => (lovelaceOf([a]) < lovelaceOf([b]) ? -1 : 1))
      .slice(0, 1);
    return {
      changeAddress: alice.address,
      utxos: utxos.map(cbor),
      collateral: collateral.map(cbor),
    };
  }

  it("creates a 2-of-3 treasury, confirms it, and shows a deposit in its balance", async () => {
    const choice = { signerMemberIds: [ids.alice, ids.bob, ids.eve], threshold: 2, stake: "self" };

    // 1. The preview states the cost from the devnet's protocol parameters.
    const previewRes = await send("POST", `/api/organizations/${org.id}/accounts/preview`, choice);
    expect(previewRes.statusCode, previewRes.body).toBe(200);
    const preview = previewRes.json() as AccountPreview;
    expect(preview.signers.map((s) => s.chain)).toEqual(["cardano", "cardano", "ethereum"]);

    // 2. Creating it returns the unsigned transaction, built on the devnet's UTxOs.
    const createRes = await send("POST", `/api/organizations/${org.id}/accounts`, {
      ...choice,
      name: "Operations",
      wallet: await walletContext(),
    });
    expect(createRes.statusCode, createRes.body).toBe(200);
    const { account, transaction } = createRes.json() as CreatedAccount;
    expect(account.status).toBe("creating");
    expect(transaction.requiredCardanoSigners).toEqual([alice.keyHash]);
    const body = deserializeTx(transaction.unsignedCbor).body();
    expect(body.outputs()[0]?.amount().coin().toString()).toBe(preview.cost.settingsOutput);
    const registrations = (body.certs()?.values() ?? [])
      .map((c) => c.asRegistrationCert()?.stakeCredential())
      .filter((c) => c !== undefined);
    expect(registrations.map((c) => c.hash)).toEqual([account.scriptHash]);

    // 3. Alice signs it in her wallet; with her witness it is complete and goes out.
    const witness = await aliceWallet.signTx(transaction.unsignedCbor, true);
    const signed = await send("POST", `/api/transactions/${transaction.id}/witnesses`, {
      witness,
    });
    expect(signed.statusCode, signed.body).toBe(200);
    expect((signed.json() as UnsignedTransaction).status).toBe("submitted");

    // 4. Reading it follows it to the chain.
    const confirmed = await until(
      "the creation to confirm",
      async () =>
        (await send("GET", `/api/transactions/${transaction.id}`)).json() as UnsignedTransaction,
      (t) => t.status !== "submitted",
    );
    expect(confirmed.status).toBe("confirmed");
    const active = (await send("GET", `/api/accounts/${account.id}`)).json() as TreasuryAccount;
    expect(active.status).toBe("active");
    expect(active.settings.threshold).toBe(2);

    // 5. A deposit is a plain payment to the address, here from the faucet.
    await topup(account.address, 25);
    await until(
      "the deposit",
      () => chain.utxosAt(account.address),
      (us) => us.length >= 2,
    );
    const balanceRes = await send("GET", `/api/accounts/${account.id}/balance`);
    expect(balanceRes.statusCode, balanceRes.body).toBe(200);
    const balance = balanceRes.json() as AccountBalance;
    expect(balance.utxoCount).toBe(2);
    expect(balance.utxos.filter((u) => u.holdsSettings)).toHaveLength(1);
    const lovelace = balance.assets.find((a) => a.unit === "lovelace")?.quantity;
    expect(BigInt(lovelace ?? "0")).toBe(BigInt(preview.cost.settingsOutput) + 25n * ADA);
  });
});
