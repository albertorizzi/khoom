// Fixed vectors for the sign-in proof: the same shapes browser wallets return.
import { deserializeAddress, MeshWallet, pubKeyAddress, serializeAddressObj } from "@meshsdk/core";
import { describe, expect, it } from "vitest";
import { hexToBytes } from "../plutus/data.js";
import { ethereumAddress, ethereumWalletSign, publicKeyFor } from "../smart-account/wallets.js";
import { cardanoPaymentCredential, ProofError, verifyProof } from "./proof.js";

const MESSAGE = "khoom.local wants you to sign in.\n\nNonce: 7f3a9c\n";

// ---------------------------------------------------------------- Ethereum

const PRIVATE_KEY = hexToBytes("4c0883a69102937d6231471b5dbb6204fe5129617082792ae468d01a3f362318");
const PUBLIC_KEY = publicKeyFor("ethereum", PRIVATE_KEY);
const ADDRESS = ethereumAddress(PUBLIC_KEY);

describe("verifyProof, ethereum", () => {
  const proof = (signature: string) => ({ chain: "ethereum" as const, signature });

  it("returns the public key the account must list", async () => {
    const signature = ethereumWalletSign(PRIVATE_KEY, MESSAGE);
    await expect(
      verifyProof({ message: MESSAGE, address: ADDRESS, proof: proof(signature) }),
    ).resolves.toEqual({ key: PUBLIC_KEY });
  });

  it("accepts the address in any case, as wallets return it", async () => {
    const signature = ethereumWalletSign(PRIVATE_KEY, MESSAGE);
    const { key } = await verifyProof({
      message: MESSAGE,
      address: ADDRESS.toUpperCase().replace("0X", "0x"),
      proof: proof(signature),
    });
    expect(key).toBe(PUBLIC_KEY);
  });

  it("refuses a signature over another message", async () => {
    const signature = ethereumWalletSign(PRIVATE_KEY, `${MESSAGE} `);
    await expect(
      verifyProof({ message: MESSAGE, address: ADDRESS, proof: proof(signature) }),
    ).rejects.toMatchObject({ reason: "address-mismatch" });
  });

  it("refuses a signature by another key", async () => {
    const other = hexToBytes("1".repeat(64));
    const signature = ethereumWalletSign(other, MESSAGE);
    await expect(
      verifyProof({ message: MESSAGE, address: ADDRESS, proof: proof(signature) }),
    ).rejects.toBeInstanceOf(ProofError);
  });

  it("refuses something that is not a signature", async () => {
    await expect(
      verifyProof({ message: MESSAGE, address: ADDRESS, proof: proof(`0x${"0".repeat(130)}`) }),
    ).rejects.toMatchObject({ reason: "invalid-signature" });
  });
});

// ----------------------------------------------------------------- Cardano

// The two standard bip39 test vectors, so the fixtures are fixed and nothing secret is here.
const MNEMONIC = `${"abandon ".repeat(23)}art`.split(" ");
const OTHER_MNEMONIC = `${"abandon ".repeat(11)}about`.split(" ");

async function cardanoWallet(words: string[] = MNEMONIC) {
  const wallet = new MeshWallet({ networkId: 0, key: { type: "mnemonic", words } });
  await wallet.init();
  return wallet;
}

describe("verifyProof, cardano", () => {
  it("returns the payment key hash of the signing address", async () => {
    const wallet = await cardanoWallet();
    const address = await wallet.getChangeAddress();
    const { signature, key } = await wallet.signData(MESSAGE, address);

    const result = await verifyProof({
      message: MESSAGE,
      address,
      proof: { chain: "cardano", signature, key },
    });
    expect(result.key).toMatch(/^[0-9a-f]{56}$/);
  });

  it("refuses a signature over another message", async () => {
    const wallet = await cardanoWallet();
    const address = await wallet.getChangeAddress();
    const { signature, key } = await wallet.signData("another message", address);

    await expect(
      verifyProof({ message: MESSAGE, address, proof: { chain: "cardano", signature, key } }),
    ).rejects.toMatchObject({ reason: "invalid-signature" });
  });

  it("refuses a proof for another address", async () => {
    const wallet = await cardanoWallet();
    const address = await wallet.getChangeAddress();
    const { signature, key } = await wallet.signData(MESSAGE, address);
    const other = await cardanoWallet(OTHER_MNEMONIC);

    await expect(
      verifyProof({
        message: MESSAGE,
        address: await other.getChangeAddress(),
        proof: { chain: "cardano", signature, key },
      }),
    ).rejects.toMatchObject({ reason: "address-mismatch" });
  });

  // Mesh's checkSignature alone accepts the stake key of a base address. An attacker pairs
  // the victim's payment key hash (public on chain) with their own stake key and signs with
  // it: the address "matches", and its payment key hash would sign them in as the victim.
  it("refuses the stake key of a base address that borrows someone's payment key hash", async () => {
    const victim = await cardanoWallet();
    const attacker = await cardanoWallet(OTHER_MNEMONIC);
    const victimKeyHash = deserializeAddress(await victim.getChangeAddress()).pubKeyHash;
    const attackerStake = deserializeAddress(await attacker.getChangeAddress()).stakeCredentialHash;
    const forged = serializeAddressObj(pubKeyAddress(victimKeyHash, attackerStake), 0);
    const [rewardAddress] = await attacker.getRewardAddresses();
    const { signature, key } = await attacker.signData(MESSAGE, rewardAddress as string);

    await expect(
      verifyProof({ message: MESSAGE, address: forged, proof: { chain: "cardano", signature, key } }),
    ).rejects.toMatchObject({ reason: "address-mismatch" });
  });

  it("refuses a malformed COSE key", async () => {
    const wallet = await cardanoWallet();
    const address = await wallet.getChangeAddress();
    const { signature } = await wallet.signData(MESSAGE, address);

    await expect(
      verifyProof({ message: MESSAGE, address, proof: { chain: "cardano", signature, key: "a1" } }),
    ).rejects.toMatchObject({ reason: "invalid-signature" });
  });

  it("refuses a script address, which cannot sign", async () => {
    const wallet = await cardanoWallet();
    const { signature, key } = await wallet.signData(MESSAGE, await wallet.getChangeAddress());
    await expect(
      verifyProof({
        message: MESSAGE,
        address: "addr_test1wz097h06r5kqfndaq8qprtcpy22cpjmm5gz2k5cdqvm07mq4jm64h",
        proof: { chain: "cardano", signature, key },
      }),
    ).rejects.toMatchObject({ reason: "unsigned-address" });
  });
});

describe("verifyProof, bitcoin", () => {
  it("says sign-in with a Bitcoin wallet is not available yet", async () => {
    await expect(
      verifyProof({
        message: MESSAGE,
        address: "1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2",
        proof: { chain: "bitcoin", signature: `${"A".repeat(87)}=` },
      }),
    ).rejects.toMatchObject({ reason: "unsupported-chain" });
  });
});

describe("cardanoPaymentCredential", () => {
  it("reads the payment key hash of a key address", async () => {
    const wallet = await cardanoWallet();
    const address = await wallet.getChangeAddress();
    expect(cardanoPaymentCredential(address)).toEqual({
      kind: "key",
      keyHash: deserializeAddress(address).pubKeyHash,
    });
  });

  it("tells a script address apart", () => {
    expect(
      cardanoPaymentCredential("addr_test1wz097h06r5kqfndaq8qprtcpy22cpjmm5gz2k5cdqvm07mq4jm64h"),
    ).toEqual({ kind: "script" });
  });

  it("refuses a reward address, a bad checksum and text", async () => {
    const [reward] = await (await cardanoWallet()).getRewardAddresses();
    for (const address of [
      reward as string,
      "addr_test1wz0twha06r5kqnxm6qwqyd0qzg5cpjk7hgz2k5cdqvm0ldqq6rrgp",
      "not an address",
    ]) {
      expect(cardanoPaymentCredential(address)).toEqual({ kind: "invalid" });
    }
  });
});
