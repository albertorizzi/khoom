// What the devnet tests share: the environment that turns them on, the faucet, waiting for the
// chain, and a wallet as the dApp sends it (CIP-30 CBOR). The chain is the real one the server
// would create, pointed at the devnet named by INDEXER_URL and YACI_ADMIN_URL.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cardanoTestWallet } from "@khoom/off-chain";
import type { DevnetProvider } from "@khoom/off-chain/node";
import { MeshWallet, type UTxO } from "@meshsdk/core";
import { toTxUnspentOutput } from "@meshsdk/core-cst";
import type { Chain } from "../../src/chain/provider.ts";

/** The root .env under the process environment, as the off-chain devnet test reads them. */
export function readEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  const path = resolve(import.meta.dirname, "..", "..", "..", ".env");
  if (existsSync(path)) {
    for (const line of readFileSync(path, "utf-8").split(/\r?\n/)) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line);
      if (m?.[1] && m[2] !== undefined) env[m[1]] = m[2].trim();
    }
  }
  for (const [key, value] of Object.entries(process.env)) if (value) env[key] = value;
  return env;
}

export const devnetEnv = readEnv();
/** Whether a devnet is configured: without one the devnet tests skip. */
export const devnetEnabled = !!devnetEnv.INDEXER_URL && !!devnetEnv.YACI_ADMIN_URL;

export const ADA = 1_000_000n;
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** How much of `unit` some UTxOs hold. */
export const quantityOf = (us: readonly UTxO[], unit = "lovelace") =>
  us.reduce(
    (n, u) => n + BigInt(u.output.amount.find((a) => a.unit === unit)?.quantity ?? "0"),
    0n,
  );
export const lovelaceOf = (us: readonly UTxO[]) => quantityOf(us, "lovelace");

/** Waits until `check` holds, polling every two seconds for up to two minutes. */
export async function until<T>(what: string, read: () => Promise<T>, check: (v: T) => boolean) {
  let last: T | undefined;
  for (let i = 0; i < 60; i++) {
    last = await read();
    if (check(last)) return last;
    await sleep(2000);
  }
  throw new Error(`timed out waiting for ${what}; last: ${JSON.stringify(last)}`);
}

/** The faucet, retried: it fails now and then while another test uses it. */
export async function topup(chain: Chain, address: string, ada: number) {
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

/** Tops an address up and waits until the indexer serves at least `ada` there. */
export async function fundAddress(chain: Chain, address: string, ada: number) {
  const before = lovelaceOf(await chain.utxosAt(address));
  await topup(chain, address, ada);
  await until(
    `${ada} ADA at ${address}`,
    () => chain.utxosAt(address),
    (us) => lovelaceOf(us) >= before + BigInt(ada) * ADA,
  );
}

/** Fresh keys, as a person connects them: their address and key hash, and `signTx`. */
export async function freshWallet() {
  const words = MeshWallet.brew() as string[];
  const signer = await cardanoTestWallet(words);
  const wallet = new MeshWallet({ networkId: 0, key: { type: "mnemonic", words } });
  await wallet.init();
  return { ...signer, wallet, signTx: (cbor: string) => wallet.signTx(cbor, true) };
}
export type FreshWallet = Awaited<ReturnType<typeof freshWallet>>;

/**
 * What the dApp sends for a wallet: the change address, the UTxOs and the collateral, CIP-30
 * CBOR. The collateral is the smallest pure-ADA UTxO of at least 5 ADA.
 */
export async function walletContextOf(chain: Chain, address: string) {
  const utxos = await chain.utxosAt(address);
  const cbor = (u: UTxO) => toTxUnspentOutput(u).toCbor();
  const collateral = utxos
    .filter((u) => u.output.amount.length === 1 && lovelaceOf([u]) >= 5n * ADA)
    .sort((a, b) => (lovelaceOf([a]) < lovelaceOf([b]) ? -1 : 1))
    .slice(0, 1);
  return { changeAddress: address, utxos: utxos.map(cbor), collateral: collateral.map(cbor) };
}
