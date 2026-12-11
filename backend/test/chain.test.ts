import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createProvider, DevnetProvider } from "@khoom/off-chain/node";
import { output, TxBuilder, TxError } from "@meshsdk/core";
import { describe, expect, it } from "vitest";
import {
  addWitnesses,
  addWitnessesAndMaybeSubmit,
  build,
  submitRecord,
} from "../src/chain/builder.ts";
import { ChainError, toChainError } from "../src/chain/errors.ts";
import {
  createChain,
  createChainIfConfigured,
  isNotFound,
  providerConfigOf,
  registrationOf,
} from "../src/chain/provider.ts";
import { loadEnv } from "../src/env.ts";
import { testApp } from "./helpers/app.ts";
import { fakeChain, testWallet } from "./helpers/chain.ts";

const env = (extra: Record<string, string> = {}) =>
  loadEnv({ CARDANO_NETWORK: "preprod", ...extra });

describe("provider config from the environment", () => {
  it("is none without a key: the chain is optional", () => {
    expect(providerConfigOf(env())).toBeNull();
    expect(providerConfigOf(env({ DEMETER_API_KEY: "   " }))).toBeNull();
  });

  it("points at Demeter for the configured network when a key is set", () => {
    expect(providerConfigOf(env({ DEMETER_API_KEY: "dmtr_abc" }))).toEqual({
      kind: "blockfrost",
      url: "https://dmtr_abc.cardano-preprod.blockfrost-m1.demeter.run/api/v0",
    });
  });

  it("prefers a local devnet's indexer to Demeter", () => {
    expect(
      providerConfigOf(
        env({
          DEMETER_API_KEY: "dmtr_abc",
          INDEXER_URL: "http://localhost:8080/api/v1",
          YACI_ADMIN_URL: "http://localhost:10000",
        }),
      ),
    ).toEqual({
      kind: "yaci",
      url: "http://localhost:8080/api/v1",
      adminUrl: "http://localhost:10000",
    });
  });

  it("can build the devnet provider from the off-chain package as built", () => {
    // @khoom/off-chain/node is its dist/, compiled by tsc: what the devnet walk-through runs.
    const provider = createProvider({
      kind: "yaci",
      url: "http://127.0.0.1:8080/api/v1/",
      adminUrl: "http://127.0.0.1:10000",
    });
    expect(provider).toBeInstanceOf(DevnetProvider);
  });

  it("creates one chain over Demeter without any request", async () => {
    const chain = await createChain(env({ DEMETER_API_KEY: "dmtr_abc" }));
    expect(chain.network).toBe("preprod");
    expect(chain.networkId).toBe(0);
    expect(chain.builder).toBeInstanceOf(TxBuilder);
  });

  it("refuses to create a chain with no provider, with a code the dApp can read", async () => {
    await expect(createChain(env())).rejects.toMatchObject({
      code: "CHAIN_NOT_CONFIGURED",
      statusCode: 503,
    });
  });
});

describe("build, witness, submit", () => {
  it("builds for a wallet context, takes its witness set and submits the same bytes", async () => {
    const chain = fakeChain();
    const wallet = await testWallet();
    const payee = wallet.changeAddress;

    const built = await build(
      chain,
      [output({ address: payee, value: { lovelace: 3_000_000n } })],
      wallet.context,
    );
    expect(built.txHash).toMatch(/^[0-9a-f]{64}$/);
    expect(built.missing).toHaveLength(1);

    // What the frontend does with the unsigned CBOR, and sends back.
    const witnessSet = await wallet.signTx(built.unsignedCbor);

    // A later request restores the stored record: the hash is the one the wallet signed.
    const state = await addWitnesses(chain, built.record, witnessSet);
    expect(state.txHash).toBe(built.txHash);
    expect(state.missing).toEqual([]);

    const sent = await submitRecord(chain, state.record);
    expect(sent.txHash).toBe(built.txHash);
    expect(chain.submitted).toHaveLength(1);
  });

  it("submits only once the last key has signed", async () => {
    const chain = fakeChain();
    const wallet = await testWallet();
    const built = await build(
      chain,
      [output({ address: wallet.changeAddress, value: { lovelace: 3_000_000n } })],
      wallet.context,
    );
    const done = await addWitnessesAndMaybeSubmit(
      chain,
      built.record,
      await wallet.signTx(built.unsignedCbor),
    );
    expect(done).toMatchObject({ submitted: true, missing: [], txHash: built.txHash });
    expect(chain.submitted).toHaveLength(1);
  });

  it("refuses a witness set of another transaction", async () => {
    const chain = fakeChain();
    const wallet = await testWallet();
    const parts = (n: bigint) => [
      output({ address: wallet.changeAddress, value: { lovelace: n } }),
    ];
    const first = await build(chain, parts(3_000_000n), wallet.context);
    const other = await build(chain, parts(4_000_000n), wallet.context);
    const foreign = await wallet.signTx(other.unsignedCbor);
    await expect(addWitnesses(chain, first.record, foreign)).rejects.toMatchObject({
      code: "INVALID_WITNESS",
      statusCode: 400,
    });
  });

  it("keeps the witness when the submit fails, so nothing signed is lost", async () => {
    const chain = fakeChain();
    const wallet = await testWallet();
    const built = await build(
      chain,
      [output({ address: wallet.changeAddress, value: { lovelace: 3_000_000n } })],
      wallet.context,
    );
    chain.failSubmit.next = true;
    const attempt = addWitnessesAndMaybeSubmit(
      chain,
      built.record,
      await wallet.signTx(built.unsignedCbor),
    );
    await expect(attempt).rejects.toMatchObject({
      code: "CHAIN_UNAVAILABLE",
      retryable: true,
      statusCode: 503,
    });
    const error = (await attempt.catch((e) => e)) as ChainError;
    // The message names no host and no stack: the dApp may show it as is.
    expect(error.message).not.toContain("ECONNREFUSED");
    // The record on the error already holds the witness: the retry submits it, no new signing.
    const retried = await submitRecord(chain, error.record ?? built.record);
    expect(retried.txHash).toBe(built.txHash);
  });

  it("says what is missing when the wallet cannot pay", async () => {
    const chain = fakeChain();
    const wallet = await testWallet(1_000_000n);
    await expect(
      build(
        chain,
        [output({ address: wallet.changeAddress, value: { lovelace: 500_000_000n } })],
        wallet.context,
      ),
    ).rejects.toMatchObject({ code: "INSUFFICIENT_FUNDS", statusCode: 422 });
  });
});

describe("error mapping", () => {
  const meshError = async (fn: () => Promise<unknown>) => (await fn().catch((e) => e)) as unknown;

  it("maps an output below min-ADA without Mesh's wording", async () => {
    const chain = fakeChain();
    const wallet = await testWallet();
    const error = toChainError(
      await meshError(() =>
        chain.builder.build(
          [output({ address: wallet.changeAddress, value: { lovelace: 1_000n } })],
          {
            payer: { changeAddress: wallet.changeAddress, utxos: wallet.context.utxos },
          },
        ),
      ),
    );
    expect(TxError.is((error as ChainError).cause)).toBe(true);
    expect(error).toBeInstanceOf(ChainError);
    expect(error).toMatchObject({ code: "OUTPUT_BELOW_MIN_COIN" });
    expect((error as ChainError).message).not.toMatch(/mesh|TxBuild|at .*\(/i);
  });

  it("leaves a failure that is not Mesh's alone", () => {
    const bug = new TypeError("undefined is not a function");
    expect(toChainError(bug)).toBe(bug);
  });
});

describe("the chain seam of the app", () => {
  it("boots without a chain, and a route that needs one answers 503", async () => {
    await using t = await testApp();
    expect(t.app.chain).toBeNull();
    t.app.get("/api/needs-chain", async () => {
      t.app.requireChain();
      return {};
    });
    const res = await t.app.inject({ method: "GET", url: "/api/needs-chain" });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({
      code: "CHAIN_NOT_CONFIGURED",
      message: "Chain access is not configured on this server.",
    });
  });

  it("hands routes the injected chain", async () => {
    const chain = fakeChain();
    await using t = await testApp({ chain });
    t.app.get("/api/which-chain", async () => ({ same: t.app.requireChain() === chain }));
    const res = await t.app.inject({ method: "GET", url: "/api/which-chain" });
    expect(res.json()).toEqual({ same: true });
  });

  it("describes a chain failure to the caller, not as an internal error", async () => {
    const chain = fakeChain();
    await using t = await testApp({ chain });
    t.app.get("/api/boom-chain", async () => {
      throw await outage();
    });
    const res = await t.app.inject({ method: "GET", url: "/api/boom-chain" });
    expect(res.statusCode).toBe(503);
    expect(res.json().code).toBe("CHAIN_UNAVAILABLE");
  });

  it("polls confirmation without waiting", async () => {
    const chain = fakeChain();
    expect(await chain.confirm("ab".repeat(32))).toBe(false);
    chain.confirmed.add("ab".repeat(32));
    expect(await chain.confirm("ab".repeat(32))).toBe(true);
  });
});

/** The ChainError of a submit that fails because the provider is unreachable. */
async function outage() {
  const chain = fakeChain();
  const wallet = await testWallet();
  const built = await build(
    chain,
    [output({ address: wallet.changeAddress, value: { lovelace: 3_000_000n } })],
    wallet.context,
  );
  chain.failSubmit.next = true;
  return addWitnessesAndMaybeSubmit(
    chain,
    built.record,
    await wallet.signTx(built.unsignedCbor),
  ).catch((e) => e);
}

describe("submit failures", () => {
  const submitWith = async (error: unknown) => {
    const chain = fakeChain();
    const wallet = await testWallet();
    const built = await build(
      chain,
      [output({ address: wallet.changeAddress, value: { lovelace: 3_000_000n } })],
      wallet.context,
    );
    chain.failSubmit.next = true;
    chain.failSubmit.error = error;
    return addWitnessesAndMaybeSubmit(
      chain,
      built.record,
      await wallet.signTx(built.unsignedCbor),
    ).then(
      () => {
        throw new Error("the submit was expected to fail");
      },
      (e: ChainError) => e,
    );
  };

  it("does not report a ledger refusal as an outage", async () => {
    const error = await submitWith({
      status: 400,
      message: 'StakePoolNotRegisteredOnKeyHash / "ValueNotConservedUTxO"',
    });
    expect(error).toBeInstanceOf(ChainError);
    expect(error.retryable).toBe(false);
    expect(error.statusCode).toBeLessThan(500);
    expect(error.code).toBe("TX_REJECTED");
  });

  it("keeps the retry for an unreachable node and for rate limits", async () => {
    expect(await submitWith({ status: 429 })).toMatchObject({
      code: "CHAIN_UNAVAILABLE",
      retryable: true,
    });
  });

  it("does not ask for a retry when the provider key is refused", async () => {
    expect(await submitWith({ status: 403 })).toMatchObject({
      code: "CHAIN_UNAVAILABLE",
      retryable: false,
    });
  });
});

describe("confirm and boot", () => {
  it("tells a transaction the indexer does not know from an outage", () => {
    expect(isNotFound(JSON.stringify({ data: { message: "x" }, status: 404 }))).toBe(true);
    expect(isNotFound("{}")).toBe(true);
    expect(isNotFound(JSON.stringify({ code: "ECONNREFUSED", message: "connect" }))).toBe(false);
    expect(isNotFound(JSON.stringify({ status: 503 }))).toBe(false);
  });

  it("still boots when the chain cannot be reached at start-up", async () => {
    const logged: unknown[] = [];
    const chain = await createChainIfConfigured(env({ INDEXER_URL: "http://127.0.0.1:1/api/v1" }), {
      error: (obj) => logged.push(obj),
    });
    expect(chain).toBeNull();
    expect(logged).toHaveLength(1);
  });

  it("loads the root .env first and backend/.env after it", () => {
    const dir = mkdtempSync(join(tmpdir(), "khoom-env-"));
    writeFileSync(
      join(dir, "root.env"),
      "CARDANO_NETWORK=preprod\nINDEXER_URL=http://root\nDEMETER_API_KEY=\n",
    );
    writeFileSync(join(dir, "backend.env"), "DEMETER_API_KEY=mine\n");
    const out = execFileSync(
      process.execPath,
      [
        `--env-file-if-exists=${join(dir, "root.env")}`,
        `--env-file-if-exists=${join(dir, "backend.env")}`,
        "-e",
        "console.log([process.env.CARDANO_NETWORK, process.env.INDEXER_URL, process.env.DEMETER_API_KEY].join())",
      ],
      { encoding: "utf8" },
    );
    expect(out.trim()).toBe("preprod,http://root,mine");
  });
});

describe("stake registration", () => {
  it("reads `registered`, and never takes an undelegated credential for an unregistered one", () => {
    // Demeter's answer for a rule's credential, registered and delegated nowhere.
    expect(registrationOf({ active: false, active_epoch: 330, registered: true })).toBe(true);
    expect(registrationOf({ active: false, registered: false })).toBe(false);
    expect(registrationOf({ active: true })).toBe(true);
    expect(registrationOf({ active: false })).toBeNull();
    expect(registrationOf({ stake_address: "stake_test1…" })).toBeNull();
    expect(registrationOf(null)).toBeNull();
  });
});
