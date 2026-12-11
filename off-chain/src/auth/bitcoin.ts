// Bitcoin addresses used as identities, not as transaction destinations.
import { ripemd160 } from "@noble/hashes/ripemd160";
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils";
import { bech32, createBase58check } from "@scure/base";

const base58check = createBase58check(sha256);
const hash160 = (bytes: Uint8Array) => ripemd160(sha256(bytes));

export type BitcoinAddressInfo = {
  address: string;
  type: "p2pkh" | "p2sh-p2wpkh" | "p2wpkh";
  hash: string;
};

/** Checks the checksum and supported format. Base58 is case sensitive. */
export function bitcoinAddressInfo(address: string): BitcoinAddressInfo | null {
  try {
    if (/^(bc|tb)1/i.test(address)) {
      const decoded = bech32.decode(address as `${string}1${string}`);
      const program = bech32.fromWords(decoded.words.slice(1));
      if (!["bc", "tb"].includes(decoded.prefix) || decoded.words[0] !== 0 || program.length !== 20) {
        return null;
      }
      return { address: address.toLowerCase(), type: "p2wpkh", hash: bytesToHex(program) };
    }
    const bytes = base58check.decode(address);
    if (bytes.length !== 21) return null;
    const version = bytes[0];
    const type = version === 0 || version === 111 ? "p2pkh"
      : version === 5 || version === 196 ? "p2sh-p2wpkh" : null;
    return type ? { address, type, hash: bytesToHex(bytes.subarray(1)) } : null;
  } catch {
    return null;
  }
}

/** A P2SH identity is valid only when it wraps this key's P2WPKH script. */
export function bitcoinKeyMatchesAddress(publicKey: string, address: BitcoinAddressInfo): boolean {
  const keyHash = hash160(hexToBytes(publicKey));
  const expected = address.type === "p2sh-p2wpkh"
    ? hash160(Uint8Array.from([0, 20, ...keyHash]))
    : keyHash;
  return bytesToHex(expected) === address.hash;
}
