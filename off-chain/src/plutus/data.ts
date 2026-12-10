// Plutus Data and its CBOR encoding, byte-for-byte the same as the Plutus
// builtin `serialiseData` (what Aiken's `cbor.serialise` calls on chain).
//
// Why our own encoder: the smart account signs hashes of CBOR-encoded Plutus
// Data (UTxO lists, outputs, certificates). The off-chain hash must equal the
// on-chain hash exactly. The rules of `serialiseData` (indefinite-length lists
// and constructor fields, 64-byte chunks for long byte strings, compact
// constructor tags) are not what general-purpose CBOR libraries do by default.

export type PData =
  | bigint
  | Uint8Array
  | PData[]
  | { constr: number; fields: PData[] }
  | { map: [PData, PData][] };

export const constr = (index: number, fields: PData[] = []): PData => ({
  constr: index,
  fields,
});
export const int = (n: number | bigint): PData => BigInt(n);
export const bytes = (hex: string): PData => hexToBytes(hex);
export const list = (items: PData[]): PData => items;
export const map = (entries: [PData, PData][]): PData => ({ map: entries });

// ------------------------------------------------------------------ encoding

function head(major: number, n: bigint): number[] {
  const m = major << 5;
  if (n < 24n) return [m | Number(n)];
  if (n < 0x100n) return [m | 24, Number(n)];
  if (n < 0x10000n) return [m | 25, Number(n >> 8n), Number(n & 0xffn)];
  if (n < 0x100000000n) return [m | 26, ...beBytes(n, 4)];
  return [m | 27, ...beBytes(n, 8)];
}

function beBytes(n: bigint, size: number): number[] {
  const out: number[] = [];
  for (let i = size - 1; i >= 0; i--) out.push(Number((n >> BigInt(8 * i)) & 0xffn));
  return out;
}

function minimalBe(n: bigint): number[] {
  if (n === 0n) return [];
  const out: number[] = [];
  while (n > 0n) {
    out.unshift(Number(n & 0xffn));
    n >>= 8n;
  }
  return out;
}

function encodeBytes(b: Uint8Array): number[] {
  if (b.length <= 64) return [...head(2, BigInt(b.length)), ...b];
  // Long byte strings: indefinite length, 64-byte chunks.
  const out = [0x5f];
  for (let i = 0; i < b.length; i += 64) {
    const chunk = b.subarray(i, i + 64);
    out.push(...head(2, BigInt(chunk.length)), ...chunk);
  }
  out.push(0xff);
  return out;
}

const MAX_U64 = (1n << 64n) - 1n;

function encodeInt(n: bigint): number[] {
  if (n >= 0n) {
    if (n <= MAX_U64) return head(0, n);
    return [0xc2, ...encodeBytes(Uint8Array.from(minimalBe(n)))];
  }
  const m = -1n - n;
  if (m <= MAX_U64) return head(1, m);
  return [0xc3, ...encodeBytes(Uint8Array.from(minimalBe(m)))];
}

function encodeList(items: PData[]): number[] {
  // serialiseData: empty list is definite (0x80), others indefinite.
  if (items.length === 0) return [0x80];
  return [0x9f, ...items.flatMap(encode), 0xff];
}

function encode(d: PData): number[] {
  if (typeof d === "bigint") return encodeInt(d);
  if (d instanceof Uint8Array) return encodeBytes(d);
  if (Array.isArray(d)) return encodeList(d);
  if ("map" in d) {
    return [
      ...head(5, BigInt(d.map.length)),
      ...d.map.flatMap(([k, v]) => [...encode(k), ...encode(v)]),
    ];
  }
  const { constr: i, fields } = d;
  if (i < 0) throw new Error(`negative constructor index ${i}`);
  if (i < 7) return [...head(6, BigInt(121 + i)), ...encodeList(fields)];
  if (i < 128) return [...head(6, BigInt(1280 + i - 7)), ...encodeList(fields)];
  return [...head(6, 102n), 0x82, ...encodeInt(BigInt(i)), ...encodeList(fields)];
}

/** CBOR bytes of `d`, as `serialiseData` / Aiken `cbor.serialise`. */
export function serialise(d: PData): Uint8Array {
  return Uint8Array.from(encode(d));
}

export function serialiseHex(d: PData): string {
  return bytesToHex(serialise(d));
}

// --------------------------------------------------------------- hex helpers

export function hexToBytes(hex: string): Uint8Array {
  if (hex.length % 2 !== 0 || /[^0-9a-fA-F]/.test(hex)) {
    throw new Error(`invalid hex: ${hex.slice(0, 20)}…`);
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  return out;
}

export function bytesToHex(b: Uint8Array): string {
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}
