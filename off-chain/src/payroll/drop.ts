// Preparing a reward drop from a smart account (docs/REWARDS-PLAN.md §2): a CSV of recipients,
// each total split over the unlock dates of a vesting schedule, each unlock date split into
// shards, one payroll output per unlock date and shard, then the Khoom fee and the account's
// change. On chain a drop is a payroll: the same validator, datum and claims.
//
// Pure: no I/O. The caller passes the CSV text, the asset's decimals, the schedule, the account's
// UTxOs, the out refs other proposals hold and the fee it computed.

import type { UTxO } from "@meshsdk/core";
import { fromBech32, payrollAddress, toBech32 } from "../contracts.js";
import type { Address } from "../plutus/ledger.js";
import {
  minLovelace,
  PaymentError,
  type PreparedOutputs,
  prepareOutputs,
  recipientAddress,
  toLedgerAssets,
} from "../smart-account/payment.js";
import { type LockedPeriod, lockPeriods, paydayMs } from "./funding.js";
import { leafKey, type Payout, payoutTag, shard } from "./payroll.js";

/** At most this many rows through the API (REWARDS-PLAN §2.6). */
export const MAX_RECIPIENTS = 10_000;
/** At most this many payroll outputs in one drop: the transaction's size (REWARDS-PLAN §2.1). */
export const MAX_DROP_OUTPUTS = 24;
/** Recipients per shard: one payroll UTxO takes about one claim per block (REWARDS-PLAN §2.4). */
export const SHARD_SIZE = 500;
/** How far apart unlock dates may be, in months. */
export const UNLOCK_INTERVALS = [1, 3, 6, 12] as const;

/** One row of the CSV: its line in the file (from 1), the address and the amount in base units. */
export type DropRow = { line: number; address: string; amount: bigint };

const lines = (ns: number[], more = "") => ({
  lines: ns.slice(0, 50).map(String),
  ...(ns.length > 50 ? { more: String(ns.length - 50) } : {}),
  ...(more ? { note: more } : {}),
});
const listed = (ns: number[]) =>
  `line${ns.length > 1 ? "s" : ""} ${ns.slice(0, 10).join(", ")}${ns.length > 10 ? ` and ${ns.length - 10} more` : ""}`;

/** What a bech32 Shelley address starts with: `address` in a header is not one. */
const BECH32_ADDRESS = /^addr(_test)?1/;

/** `12.5` with `decimals` 6 → 12_500_000n; null when it has more decimals than the asset. */
function baseUnits(text: string, decimals: number): bigint | null {
  const [whole, fraction = ""] = text.split(".");
  if (fraction.length > decimals) return null;
  return BigInt(whole! + fraction.padEnd(decimals, "0"));
}

/**
 * Reads a CSV of `address,amount`, one recipient a line. A first line that is not a row is taken
 * as a header. A line with `;` uses `;` between fields and may write decimals with a comma (a
 * spreadsheet saved in Italian or German). Quotes around a field are dropped; blank lines are
 * skipped. Amounts are in the asset's display unit, `decimals` places at most. Throws
 * `INVALID_CSV` (lines that are not rows, or no rows), `AMOUNT_TOO_PRECISE`, with the lines.
 * Addresses are checked by `prepareDropFunding`.
 */
export function parseRewardCsv(text: string, decimals: number): DropRow[] {
  const rows: DropRow[] = [];
  const bad: number[] = [];
  const precise: number[] = [];
  const all = text.split(/\r?\n/);
  let seenRow = false;
  all.forEach((raw, i) => {
    const line = i + 1;
    const trimmed = raw.trim();
    if (!trimmed) return;
    const semicolon = trimmed.includes(";");
    const fields = trimmed.split(semicolon ? ";" : ",").map((f) => f.trim().replace(/^"(.*)"$/, "$1").trim());
    const [address = "", rawAmount = "", ...rest] = fields;
    const amount = semicolon ? rawAmount.replace(",", ".") : rawAmount;
    const isRow = rest.every((f) => f === "") && BECH32_ADDRESS.test(address) && /^\d+(\.\d+)?$/.test(amount);
    if (!isRow) {
      // The first line may be a header.
      if (!seenRow && rows.length === 0 && bad.length === 0 && !BECH32_ADDRESS.test(address)) return;
      bad.push(line);
      return;
    }
    seenRow = true;
    const units = baseUnits(amount, decimals);
    if (units === null) {
      precise.push(line);
      return;
    }
    rows.push({ line, address, amount: units });
  });
  if (bad.length) {
    throw new PaymentError(
      "INVALID_CSV",
      `Each line must be an address and an amount (address,amount): see ${listed(bad)}.`,
      lines(bad),
    );
  }
  if (precise.length) {
    throw new PaymentError(
      "AMOUNT_TOO_PRECISE",
      `Amounts have at most ${decimals} decimals in this asset: see ${listed(precise)}.`,
      lines(precise),
    );
  }
  if (rows.length === 0) throw new PaymentError("INVALID_CSV", "The CSV has no recipients.");
  return rows;
}

/** A vesting schedule: `unlocks` dates `everyMonths` apart from `firstUnlock` (`YYYY-MM-DD`). */
export type DropSchedule = { firstUnlock: string; unlocks: number; everyMonths: number };

/**
 * The unlock dates of a schedule, POSIX ms at 00:00 UTC: the same day of the month, or the
 * month's last day (a schedule from 31 Jan unlocks on 28/29 Feb). Throws `INVALID_SCHEDULE`.
 */
export function unlockDates(s: DropSchedule): bigint[] {
  const start = paydayMs(s.firstUnlock);
  if (start === null) throw new PaymentError("INVALID_SCHEDULE", "The first unlock must be a date (YYYY-MM-DD).");
  if (!Number.isInteger(s.unlocks) || s.unlocks < 1 || s.unlocks > MAX_DROP_OUTPUTS) {
    throw new PaymentError("INVALID_SCHEDULE", `A drop unlocks 1 to ${MAX_DROP_OUTPUTS} times.`);
  }
  if (!(UNLOCK_INTERVALS as readonly number[]).includes(s.everyMonths)) {
    throw new PaymentError("INVALID_SCHEDULE", "Unlocks are 1, 3, 6 or 12 months apart.");
  }
  const first = new Date(start);
  return Array.from({ length: s.unlocks }, (_, k) => {
    const year = first.getUTCFullYear();
    const month = first.getUTCMonth() + k * s.everyMonths;
    const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    return BigInt(Date.UTC(year, month, Math.min(first.getUTCDate(), lastDay)));
  });
}

/** `total` in `unlocks` even parts, the remainder of the division on the last one. */
export function splitVesting(total: bigint, unlocks: number): bigint[] {
  const share = total / BigInt(unlocks);
  return Array.from({ length: unlocks }, (_, k) => (k === unlocks - 1 ? total - share * BigInt(unlocks - 1) : share));
}

/** How many shards a drop of `recipients` takes. */
export const shardCount = (recipients: number) => Math.max(1, Math.ceil(recipients / SHARD_SIZE));

export type PrepareDropFundingArgs = {
  /** The funding smart account: owner of the payrolls and their stake credential. */
  treasury: { hash: string; address: string };
  payrollHash: string;
  /** `lovelace` or policy id + asset name, hex. One asset per drop. */
  unit: string;
  /** The rows, as `parseRewardCsv` reads them. */
  rows: readonly DropRow[];
  schedule: DropSchedule;
  /** In the drop's asset; null for no fee output. */
  fee: { address: string; amount: bigint } | null;
  utxos: readonly UTxO[];
  reserved: ReadonlySet<string>;
  networkId: 0 | 1;
  coinsPerUtxoSize: number;
};

/** One payroll output of a drop: an unlock date and a shard. */
export type DropOutput = LockedPeriod & {
  /** `YYYY-MM-DD`. */
  unlock: string;
  /** POSIX ms: the unlock date at 00:00 UTC. */
  claimAfter: bigint;
  /** 0-based: which unlock date and which shard of it. */
  unlockIndex: number;
  shard: number;
  payouts: (Payout & { line: number; address: string })[];
};

export type PreparedDropFunding = PreparedOutputs & {
  /** bech32. */
  payrollAddress: string;
  /** In output order: every shard of the first unlock date, then of the next one. */
  drops: DropOutput[];
  shards: number;
  recipients: number;
  /** Every recipient's amount together, in the drop's asset. */
  total: bigint;
  fee: { address: string; amount: bigint; accompanyingLovelace: bigint } | null;
};

const dayOf = (ms: bigint) => new Date(Number(ms)).toISOString().slice(0, 10);

/**
 * Prepares a reward drop, or throws a `PaymentError` with the lines at fault
 * (`TOO_MANY_RECIPIENTS`, `INVALID_RECIPIENT`, `WRONG_NETWORK`, `DUPLICATE_RECIPIENT`,
 * `AMOUNT_TOO_SMALL`), `INVALID_SCHEDULE`, `TOO_MANY_OUTPUTS`, and the selection's
 * `INSUFFICIENT_TREASURY_FUNDS` / `FUNDS_RESERVED`.
 */
export async function prepareDropFunding(a: PrepareDropFundingArgs): Promise<PreparedDropFunding> {
  const { networkId, coinsPerUtxoSize } = a;
  if (a.rows.length === 0) throw new PaymentError("INVALID_CSV", "The CSV has no recipients.");
  if (a.rows.length > MAX_RECIPIENTS) {
    throw new PaymentError(
      "TOO_MANY_RECIPIENTS",
      `A drop pays at most ${MAX_RECIPIENTS.toLocaleString("en")} recipients; this CSV has ${a.rows.length.toLocaleString("en")}.`,
      { maximum: String(MAX_RECIPIENTS) },
    );
  }
  const dates = unlockDates(a.schedule);
  const shards = shardCount(a.rows.length);
  if (dates.length * shards > MAX_DROP_OUTPUTS) {
    throw new PaymentError(
      "TOO_MANY_OUTPUTS",
      `${dates.length} unlocks × ${shards} shards is ${dates.length * shards} payroll outputs; one drop holds at most ${MAX_DROP_OUTPUTS}. Use fewer unlocks or split the CSV.`,
      { maximum: String(MAX_DROP_OUTPUTS) },
    );
  }

  // Addresses: wallet addresses of this network, each once.
  const wrongNetwork: number[] = [];
  const invalid: number[] = [];
  const beneficiary = new Map<number, Address>();
  for (const r of a.rows) {
    try {
      beneficiary.set(r.line, recipientAddress(r.address, networkId));
    } catch (error) {
      ((error as PaymentError).code === "WRONG_NETWORK" ? wrongNetwork : invalid).push(r.line);
    }
  }
  if (wrongNetwork.length) {
    throw new PaymentError(
      "WRONG_NETWORK",
      `Some addresses are for another network: see ${listed(wrongNetwork)}.`,
      lines(wrongNetwork),
    );
  }
  if (invalid.length) {
    throw new PaymentError(
      "INVALID_RECIPIENT",
      `Some addresses are not wallet addresses (a payment key, so the recipient can sign in to claim): see ${listed(invalid)}.`,
      lines(invalid),
    );
  }
  const firstLine = new Map<string, number>();
  const duplicate: number[] = [];
  for (const r of a.rows) {
    const k = leafKey(beneficiary.get(r.line)!).toString("hex");
    const seen = firstLine.get(k);
    if (seen === undefined) firstLine.set(k, r.line);
    else duplicate.push(r.line);
  }
  if (duplicate.length) {
    throw new PaymentError(
      "DUPLICATE_RECIPIENT",
      `Some addresses appear more than once: see ${listed(duplicate)}. Give each address one line, with its whole amount.`,
      lines(duplicate),
    );
  }

  // Every tranche must be claimable: more than zero, and in ADA at least an output's minimum.
  const isAda = a.unit === "lovelace";
  const tranches = new Map(a.rows.map((r) => [r.line, splitVesting(r.amount, dates.length)]));
  const tooSmall: number[] = [];
  let minimum = 0n;
  for (const r of a.rows) {
    const smallest = tranches.get(r.line)!.reduce((m, x) => (x < m ? x : m));
    if (smallest <= 0n) {
      tooSmall.push(r.line);
      continue;
    }
    if (!isAda) continue;
    const min = minLovelace(
      {
        address: beneficiary.get(r.line)!,
        assets: toLedgerAssets({ lovelace: smallest }),
        datum: { type: "inline", data: payoutTag({ txHash: "00".repeat(32), index: 0 }) },
        referenceScript: null,
      },
      networkId,
      coinsPerUtxoSize,
    );
    if (smallest < min) {
      tooSmall.push(r.line);
      minimum = min > minimum ? min : minimum;
    }
  }
  if (tooSmall.length) {
    throw new PaymentError(
      "AMOUNT_TOO_SMALL",
      isAda
        ? `Some amounts, split over ${dates.length} unlock${dates.length > 1 ? "s" : ""}, are below the ADA a Cardano output must hold, so they could not be claimed: see ${listed(tooSmall)}.`
        : `Some amounts are too small to split over ${dates.length} unlocks: see ${listed(tooSmall)}.`,
      { ...lines(tooSmall), ...(minimum ? { minimum: minimum.toString() } : {}) },
    );
  }

  // One period per unlock date and shard; a recipient is in the same shard at every date.
  const withLine = a.rows.map((r) => ({
    beneficiary: beneficiary.get(r.line)!,
    amount: r.amount,
    line: r.line,
    address: r.address,
  }));
  const byShard = shard(withLine, shards) as (typeof withLine)[];
  const periods: { claimAfter: bigint; unlockIndex: number; shard: number; payouts: DropOutput["payouts"] }[] = [];
  dates.forEach((claimAfter, k) => {
    byShard.forEach((members, n) => {
      if (members.length === 0) return;
      periods.push({
        claimAfter,
        unlockIndex: k,
        shard: n,
        payouts: members.map((m) => ({
          beneficiary: m.beneficiary,
          amount: tranches.get(m.line)![k]!,
          line: m.line,
          address: m.address,
        })),
      });
    });
  });

  const address = payrollAddress(a.payrollHash, { type: "script", hash: a.treasury.hash });
  const locked = await lockPeriods({
    address,
    owner: fromBech32(a.treasury.address),
    unit: a.unit,
    periods,
    fee: a.fee,
    networkId,
    coinsPerUtxoSize,
  });
  const drops: DropOutput[] = periods.map((p, i) => ({
    ...locked.periods[i]!,
    unlock: dayOf(p.claimAfter),
    claimAfter: p.claimAfter,
    unlockIndex: p.unlockIndex,
    shard: p.shard,
    payouts: p.payouts,
  }));

  const prepared = prepareOutputs({
    accountHash: a.treasury.hash,
    accountAddress: a.treasury.address,
    networkId,
    utxos: a.utxos,
    reserved: a.reserved,
    requested: locked.requested,
    coinsPerUtxoSize,
    insufficientMessage: () =>
      "The treasury does not hold enough for this drop: the rewards, the ADA locked with each unlock date, and the fee.",
  });
  return {
    ...prepared,
    payrollAddress: toBech32(address, networkId),
    drops,
    shards,
    recipients: a.rows.length,
    total: a.rows.reduce((n, r) => n + r.amount, 0n),
    fee: locked.fee,
  };
}
