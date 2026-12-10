import { describe, expect, it } from "vitest";
import { fromBech32, smartAccountAddress, smartAccountScript, toBech32 } from "../src/contracts.js";
import { bytesToHex, serialiseHex } from "../src/plutus/data.js";
import {
  approvals,
  digestText,
  normaliseWitnesses,
  outputsHash,
  publishDigest,
  spendDigest,
  spendIntentData,
  accountSettingsData,
  spendLimitConfig,
  unlockAfterConfig,
  validateConfig,
  validateSettings,
  type AccountSettings,
  type Signer,
} from "../src/smart-account/intent.js";
import {
  bitcoinWalletSign,
  ethereumAddress,
  ethereumWalletSign,
  fromBitcoinWalletSignature,
  fromEthereumWalletSignature,
  publicKeyFor,
  recoverBitcoinPublicKey,
  recoverEthereumPublicKey,
  signDigest,
  verifyDigest,
} from "../src/smart-account/wallets.js";
import { secp256k1 } from "@noble/curves/secp256k1";
import {
  ACCOUNT,
  ALICE,
  BOB,
  DEADLINE,
  DELEGATION,
  OUTPUTS,
  SIGNERS,
  UTXOS,
  privateKey,
} from "../src/vectors.js";

const EXTERNAL = ["bitcoin", "ethereum", "secp256k1", "schnorr", "ed25519"] as const;
const LABEL = { bitcoin: "btc", ethereum: "eth", secp256k1: "secp", schnorr: "schnorr", ed25519: "ed25519" };

describe("account configuration", () => {
  it("accepts the 7-member test account", () => {
    expect(validateConfig(SIGNERS, 4)).toEqual([]);
  });

  it("requires a Cardano member", () => {
    expect(validateConfig(SIGNERS.filter((s) => s.type !== "cardano"), 2)).toContain(
      "at least one Cardano signer is required",
    );
  });

  it("rejects one key listed twice, even under two chains", () => {
    const btc = SIGNERS[1] as Extract<Signer, { type: "bitcoin" }>;
    const twice: Signer[] = [SIGNERS[0]!, btc, { type: "ethereum", publicKey: btc.publicKey }];
    expect(validateConfig(twice, 2)).toContain("two signers share the same key");
  });

  it("checks thresholds and key lengths", () => {
    expect(validateConfig(SIGNERS, 0)).toContain("threshold must be >= 1");
    expect(validateConfig(SIGNERS, 8)).toContain("threshold is larger than the number of signers");
    expect(validateConfig([{ type: "cardano", keyHash: "aa" }], 1)[0]).toMatch(/28 bytes/);
  });
});

describe("message to sign (hash everything)", () => {
  const digest = spendDigest(ACCOUNT, UTXOS, OUTPUTS);

  it("binds the account, the UTxOs and the outputs", () => {
    const other = spendDigest("bc".repeat(28), UTXOS, OUTPUTS);
    const fewer = spendDigest(ACCOUNT, UTXOS.slice(0, 1), OUTPUTS);
    const changed = spendDigest(ACCOUNT, UTXOS, [{ ...OUTPUTS[0]!, assets: { "": { "": 1n } } }, OUTPUTS[1]!]);
    for (const d of [other, fewer, changed]) expect(bytesToHex(d)).not.toBe(bytesToHex(digest));
  });

  it("wallets display 64 uppercase hex characters", () => {
    expect(digestText(digest)).toMatch(/^[0-9A-F]{64}$/);
  });

  it("spend and publish digests are different domains", () => {
    expect(bytesToHex(publishDigest(ACCOUNT, DELEGATION, DEADLINE))).not.toBe(bytesToHex(digest));
  });

  it("intent CBOR starts with constructor 0 and the account hash", () => {
    const hex = serialiseHex(spendIntentData(ACCOUNT, UTXOS, outputsHash(OUTPUTS)));
    expect(hex.startsWith("d8799f581c" + ACCOUNT)).toBe(true);
  });

  for (const type of EXTERNAL) {
    it(`${type}: sign and verify, and reject a tampered digest`, () => {
      const sk = privateKey(LABEL[type]);
      const pk = publicKeyFor(type, sk);
      const sig = signDigest(type, sk, digest);
      expect(sig).toHaveLength(128);
      expect(verifyDigest(type, pk, digest, sig)).toBe(true);
      const tampered = digest.slice();
      tampered[0] ^= 1;
      expect(verifyDigest(type, pk, tampered, sig)).toBe(false);
    });
  }

  it("a Bitcoin key's signature does not verify in the Ethereum envelope", () => {
    const sk = privateKey("btc");
    const sig = signDigest("bitcoin", sk, digest);
    expect(verifyDigest("ethereum", publicKeyFor("ethereum", sk), digest, sig)).toBe(false);
  });

  it("high-S ECDSA signatures are refused, like Plutus does", () => {
    const sk = privateKey("secp");
    const low = secp256k1.Signature.fromCompact(signDigest("secp256k1", sk, digest));
    const high = new secp256k1.Signature(low.r, secp256k1.CURVE.n - low.s).toCompactHex();
    expect(verifyDigest("secp256k1", publicKeyFor("secp256k1", sk), digest, high)).toBe(false);
  });
});

describe("browser wallet signatures", () => {
  const digest = spendDigest(ACCOUNT, UTXOS, OUTPUTS);

  it("Bitcoin signMessage (base64, 65 bytes) -> 64-byte witness", () => {
    const sk = privateKey("btc");
    const fromWallet = bitcoinWalletSign(sk, digestText(digest));
    const witness = fromBitcoinWalletSignature(fromWallet);
    expect(verifyDigest("bitcoin", publicKeyFor("bitcoin", sk), digest, witness)).toBe(true);
    expect(recoverBitcoinPublicKey(digestText(digest), fromWallet)).toBe(publicKeyFor("bitcoin", sk));
  });

  it("Ethereum personal_sign (0x…, 65 bytes) -> 64-byte witness, and key recovery", () => {
    const sk = privateKey("eth");
    const pk = publicKeyFor("ethereum", sk);
    const registration = "Join company account 1";
    const fromWallet = ethereumWalletSign(sk, registration);
    // Onboarding: recover the public key from a signed registration message.
    expect(recoverEthereumPublicKey(registration, fromWallet)).toBe(pk);
    expect(ethereumAddress(pk)).toMatch(/^0x[0-9a-f]{40}$/);
    // Spending: the wallet signs the digest text.
    const witness = fromEthereumWalletSignature(ethereumWalletSign(sk, digestText(digest)));
    expect(verifyDigest("ethereum", pk, digest, witness)).toBe(true);
  });

  it("known Ethereum address of private key 1", () => {
    const one = new Uint8Array(32);
    one[31] = 1;
    expect(ethereumAddress(publicKeyFor("ethereum", one))).toBe("0x7e5f4552091a69125d5dfcb7b8c2659029395bdf");
  });
});

describe("witness rules (same as on chain)", () => {
  const sig = "00".repeat(64);
  it("sorts witnesses by signer index", () => {
    expect(normaliseWitnesses(SIGNERS, [{ index: 2, signature: sig }, { index: 1, signature: sig }]).map((w) => w.index)).toEqual([1, 2]);
  });
  it("refuses duplicates, Cardano targets, unknown indexes, bad lengths", () => {
    expect(() => normaliseWitnesses(SIGNERS, [{ index: 1, signature: sig }, { index: 1, signature: sig }])).toThrow(/two witnesses/);
    expect(() => normaliseWitnesses(SIGNERS, [{ index: 0, signature: sig }])).toThrow(/Cardano/);
    expect(() => normaliseWitnesses(SIGNERS, [{ index: 9, signature: sig }])).toThrow(/no signer/);
    expect(() => normaliseWitnesses(SIGNERS, [{ index: 1, signature: "00" }])).toThrow(/64 bytes/);
  });
  it("counts approvals: Cardano members who sign + distinct witnesses", () => {
    expect(approvals(SIGNERS, [{ index: 1, signature: sig }], [ALICE, "ee".repeat(28)])).toBe(2);
    expect(approvals(SIGNERS, [], [ALICE, BOB])).toBe(2);
  });
});

describe("smart account script from the blueprint", () => {
  const SEED = { txHash: "5e".repeat(32), index: 0 };

  it("the seed is the only parameter: each account has its own hash", () => {
    const a = smartAccountScript(SEED, 0);
    const b = smartAccountScript({ ...SEED, index: 1 }, 0);
    expect(a.hash).toMatch(/^[0-9a-f]{56}$/);
    expect(a.hash).not.toBe(b.hash);
    expect(smartAccountScript(SEED, 1).hash).toBe(a.hash);
    expect(a.rewardAddress.startsWith("stake_test1")).toBe(true);
  });

  it("address can stake with the script or the creator's key", () => {
    const { hash } = smartAccountScript(SEED, 0);
    const self = smartAccountAddress(hash, "self");
    const creator = smartAccountAddress(hash, { keyHash: "5a".repeat(28) });
    expect(fromBech32(toBech32(self, 0))).toEqual(self);
    expect(fromBech32(toBech32(creator, 1))).toEqual(creator);
  });
});

describe("account settings", () => {
  const settings: AccountSettings = { signers: SIGNERS, threshold: 3, spendRules: [] };

  it("encodes as AccountSettings { signers, threshold, spend_rules }", () => {
    const rule = { script: "a1".repeat(28), config: unlockAfterConfig(1_700_000_000_000n) };
    const hex = serialiseHex(accountSettingsData({ ...settings, spendRules: [rule] }));
    expect(hex.startsWith("d8799f")).toBe(true);
    // spend_rules is a map: script hash -> configuration.
    expect(hex).toContain("a1581c" + "a1".repeat(28));
  });

  it("validates signers, threshold and rules", () => {
    expect(validateSettings(settings)).toEqual([]);
    const rule = { script: "a1".repeat(28), config: spendLimitConfig({ lovelace: 10_000_000n }) };
    expect(validateSettings({ ...settings, spendRules: [rule, rule] })).toContain("a spend rule is listed twice");
    expect(validateSettings({ ...settings, spendRules: [{ ...rule, script: "a1" }] })[0]).toMatch(/28-byte/);
    expect(validateSettings({ ...settings, threshold: 8 })).toContain("threshold is larger than the number of signers");
  });

  it("rule configurations", () => {
    expect(serialiseHex(unlockAfterConfig(1n))).toBe("01");
    expect(
      serialiseHex(spendLimitConfig({ lovelace: 1n, policyId: "70".repeat(28), assetName: "55534443", quantity: 2n })),
    ).toBe("d8799f01581c" + "70".repeat(28) + "4455534443" + "02ff");
  });
});
