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

// ------------------------------------------------------------------ decoding

/**
 * Plutus Data from its CBOR: the inverse of `serialise` for what it writes
 * (definite or indefinite lists, maps, tags 121–127, 1280–1400 and 102,
 * chunked byte strings, big integers). Used to load data stored as CBOR, so
 * `serialise(deserialise(x))` gives `x` back byte for byte.
 */
export function deserialise(input: Uint8Array): PData {
  let at = 0;
  const byte = () => {
    if (at >= input.length) throw new Error("CBOR ends early");
    return input[at++]!;
  };
  const uint = (info: number): bigint => {
    if (info < 24) return BigInt(info);
    const size = info === 24 ? 1 : info === 25 ? 2 : info === 26 ? 4 : info === 27 ? 8 : 0;
    if (size === 0) throw new Error(`unsupported CBOR length ${info}`);
    let n = 0n;
    for (let i = 0; i < size; i++) n = (n << 8n) | BigInt(byte());
    return n;
  };
  const bytesOf = (info: number): Uint8Array => {
    if (info === 31) {
      const chunks: number[] = [];
      for (;;) {
        const h = byte();
        if (h === 0xff) break;
        if (h >> 5 !== 2) throw new Error("a chunked byte string holds a non-byte chunk");
        chunks.push(...bytesOf(h & 31));
      }
      return Uint8Array.from(chunks);
    }
    const n = Number(uint(info));
    if (at + n > input.length) throw new Error("CBOR ends early");
    const out = input.slice(at, at + n);
    at += n;
    return out;
  };
  const items = (info: number): PData[] => {
    const out: PData[] = [];
    if (info === 31) {
      while (input[at] !== 0xff) out.push(item());
      at++;
      return out;
    }
    const n = Number(uint(info));
    for (let i = 0; i < n; i++) out.push(item());
    return out;
  };
  const toBig = (b: Uint8Array) => b.reduce((n, x) => (n << 8n) | BigInt(x), 0n);
  function item(): PData {
    const h = byte();
    const major = h >> 5;
    const info = h & 31;
    switch (major) {
      case 0:
        return uint(info);
      case 1:
        return -1n - uint(info);
      case 2:
        return bytesOf(info);
      case 4:
        return items(info);
      case 5: {
        const entries: [PData, PData][] = [];
        const n = Number(uint(info));
        for (let i = 0; i < n; i++) entries.push([item(), item()]);
        return { map: entries };
      }
      case 6: {
        const tag = Number(uint(info));
        if (tag === 2) return toBig(item() as Uint8Array);
        if (tag === 3) return -1n - toBig(item() as Uint8Array);
        if (tag >= 121 && tag <= 127) return constr(tag - 121, item() as PData[]);
        if (tag >= 1280 && tag <= 1400) return constr(tag - 1280 + 7, item() as PData[]);
        if (tag === 102) {
          const [index, fields] = item() as [bigint, PData[]];
          return constr(Number(index), fields);
        }
        throw new Error(`unsupported CBOR tag ${tag}`);
      }
      default:
        throw new Error(`unsupported CBOR major type ${major}`);
    }
  }
  const out = item();
  if (at !== input.length) throw new Error("trailing bytes after the CBOR item");
  return out;
}

export function deserialiseHex(hex: string): PData {
  return deserialise(hexToBytes(hex));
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
