// Preparing a payroll run from a smart account: one payroll output per month (the MPF root of
// that month's payouts in its datum), the Khoom fee, then the account's change. The outputs are
// the approved outputs of a proposal, so they go through the same selection as a payment
// (`prepareOutputs`): period `i` is output `i`, and its payroll id `<txHash>#i` once confirmed.
//
// Pure: no I/O. The caller passes the account's UTxOs, the out refs other proposals hold, the
// employees with their payout addresses and monthly amounts, and the fee it computed.

import type { UTxO } from "@meshsdk/core";
import { fromBech32, payrollAddress, toBech32 } from "../contracts.js";
import type { Address, TxOutput } from "../plutus/ledger.js";
import {
  PaymentError,
  type PreparedOutputs,
  minLovelace,
  prepareOutputs,
  recipientAddress,
  toLedgerAssets,
  type UnitAmounts,
} from "../smart-account/payment.js";
import {
  buildTrie,
  leafKey,
  monthlySchedule,
  payoutTag,
  payrollDatum,
  rootOf,
  type Payout,
} from "./payroll.js";

/** An employee of the run: `key` is the caller's id for them (the member id). */
export type FundingEmployee = { key: string; payoutAddress: string; amount: bigint };

export type PreparePayrollFundingArgs = {
  /** The funding smart account: owner of the payrolls and their stake credential. */
  treasury: { hash: string; address: string };
  payrollHash: string;
  /** `lovelace` or policy id + asset name, hex. One asset per run. */
  unit: string;
  /** `YYYY-MM-DD`: the first payday, at 00:00 UTC. Whether it is in the past is the caller's check. */
  firstPayday: string;
  /** 1 to 12 monthly paydays, on the same day of the month (or the month's last day). */
  months: number;
  /** Each paid `amount` every month. */
  employees: readonly FundingEmployee[];
  /** Null for no fee output. In `unit` (`lovelace` or a token), the run's asset when absent. */
  fee: FeeRequest | null;
  utxos: readonly UTxO[];
  reserved: ReadonlySet<string>;
  networkId: 0 | 1;
  coinsPerUtxoSize: number;
};

export type FundingPeriod = {
  /** `YYYY-MM-DD`. */
  payday: string;
  /** POSIX ms: payday at 00:00 UTC. */
  claimAfter: bigint;
  root: string;
  payouts: (FundingEmployee & { beneficiary: Address })[];
  /** The payouts together, in the run's asset. */
  total: bigint;
  /** Lovelace locked beside the payouts so the output holds its minimum ADA. */
  deposit: bigint;
  /** The payroll output's value. */
  value: UnitAmounts;
};

export type PreparedPayrollFunding = PreparedOutputs & {
  /** bech32. */
  payrollAddress: string;
  periods: FundingPeriod[];
  /** The fee output's content, null without a fee. */
  fee: LockedFee | null;
};

/** The Khoom fee to pay: `amount` of `unit` to `address`. `unit` defaults to the run's asset. */
export type FeeRequest = { address: string; amount: bigint; unit?: string };

/** The fee output: its asset, and the lovelace that travels with a token fee (0 for ADA). */
export type LockedFee = { address: string; unit: string; amount: bigint; accompanyingLovelace: bigint };

const PAYDAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** `YYYY-MM-DD` → POSIX ms at 00:00 UTC, or null when it is not a calendar day. */
export function paydayMs(payday: string): number | null {
  const m = PAYDAY.exec(payday);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const ms = Date.UTC(y, mo - 1, d);
  const back = new Date(ms);
  return back.getUTCFullYear() === y && back.getUTCMonth() === mo - 1 && back.getUTCDate() === d ? ms : null;
}

const dayOf = (ms: bigint) => new Date(Number(ms)).toISOString().slice(0, 10);

/**
 * Prepares a payroll run, or throws a `PaymentError` (`NO_EMPLOYEES`, `INVALID_MONTHS`,
 * `INVALID_PAYDAY`, `INVALID_PAYOUT_ADDRESS`, `DUPLICATE_PAYOUT_ADDRESS`, `AMOUNT_TOO_SMALL`,
 * and the selection's `INSUFFICIENT_TREASURY_FUNDS` / `FUNDS_RESERVED`).
 */
export async function preparePayrollFunding(a: PreparePayrollFundingArgs): Promise<PreparedPayrollFunding> {
  const { networkId, coinsPerUtxoSize } = a;
  if (a.employees.length === 0) {
    throw new PaymentError("NO_EMPLOYEES", "Choose at least one employee to pay.");
  }
  if (!Number.isInteger(a.months) || a.months < 1 || a.months > 12) {
    throw new PaymentError("INVALID_MONTHS", "A run pays 1 to 12 months.");
  }
  const start = paydayMs(a.firstPayday);
  if (start === null) {
    throw new PaymentError("INVALID_PAYDAY", "The first payday must be a date (YYYY-MM-DD).");
  }

  // Payout addresses: wallet addresses of this network, one per employee.
  const invalid: string[] = [];
  const beneficiaries = new Map<string, Address>();
  for (const e of a.employees) {
    try {
      beneficiaries.set(e.key, recipientAddress(e.payoutAddress, networkId));
    } catch {
      invalid.push(e.key);
    }
  }
  if (invalid.length) {
    throw new PaymentError(
      "INVALID_PAYOUT_ADDRESS",
      "Some employees have a payout address that is not a wallet address of this network.",
      { memberIds: invalid },
    );
  }
  const byLeaf = new Map<string, string[]>();
  for (const e of a.employees) {
    const k = leafKey(beneficiaries.get(e.key)!).toString("hex");
    byLeaf.set(k, [...(byLeaf.get(k) ?? []), e.key]);
  }
  const duplicates = [...byLeaf.values()].filter((keys) => keys.length > 1).flat();
  if (duplicates.length) {
    throw new PaymentError(
      "DUPLICATE_PAYOUT_ADDRESS",
      "Two employees share a payout address: each must be paid at their own.",
      { memberIds: duplicates },
    );
  }

  const isAda = a.unit === "lovelace";

  // Every claim pays one employee in an output tagged with the payroll's out ref: in ADA, the
  // amount alone must be enough for that output.
  const tooSmall: string[] = [];
  let payoutMin = 0n;
  for (const e of a.employees) {
    if (e.amount <= 0n) {
      tooSmall.push(e.key);
      continue;
    }
    if (!isAda) continue;
    const min = minLovelace(
      {
        address: beneficiaries.get(e.key)!,
        assets: toLedgerAssets({ lovelace: e.amount }),
        datum: { type: "inline", data: payoutTag({ txHash: "00".repeat(32), index: 0 }) },
        referenceScript: null,
      },
      networkId,
      coinsPerUtxoSize,
    );
    if (e.amount < min) {
      tooSmall.push(e.key);
      payoutMin = min > payoutMin ? min : payoutMin;
    }
  }
  if (tooSmall.length) {
    throw new PaymentError(
      "AMOUNT_TOO_SMALL",
      isAda
        ? "Some salaries are below the ADA a Cardano output must hold, so they could not be claimed."
        : "Every salary must be greater than zero.",
      { memberIds: tooSmall, ...(payoutMin ? { minimum: payoutMin.toString() } : {}) },
    );
  }

  const owner = fromBech32(a.treasury.address);
  const address = payrollAddress(a.payrollHash, { type: "script", hash: a.treasury.hash });
  const schedule = monthlySchedule(
    new Date(start),
    a.months,
    a.employees.map((e) => ({ beneficiary: beneficiaries.get(e.key)!, total: e.amount * BigInt(a.months) })),
  );
  const locked = await lockPeriods({
    address,
    owner,
    unit: a.unit,
    periods: schedule,
    fee: a.fee,
    networkId,
    coinsPerUtxoSize,
  });
  const periods: FundingPeriod[] = schedule.map((p, i) => ({
    payday: dayOf(p.claimAfter),
    claimAfter: p.claimAfter,
    ...locked.periods[i]!,
    payouts: a.employees.map((e) => ({ ...e, beneficiary: beneficiaries.get(e.key)! })),
  }));
  const { requested, fee } = locked;

  const prepared = prepareOutputs({
    accountHash: a.treasury.hash,
    accountAddress: a.treasury.address,
    networkId,
    utxos: a.utxos,
    reserved: a.reserved,
    requested,
    coinsPerUtxoSize,
    insufficientMessage: () =>
      "The treasury does not hold enough for this run: the salaries, the ADA locked with each month, and the fee.",
  });
  return { ...prepared, payrollAddress: toBech32(address, networkId), periods, fee };
}

/** What `lockPeriods` locks for one period. */
export type LockedPeriod = {
  root: string;
  /** The payouts together, in the asset. */
  total: bigint;
  /** Lovelace locked beside the payouts so the output holds its minimum ADA. */
  deposit: bigint;
  /** The payroll output's value. */
  value: UnitAmounts;
};

/**
 * The payroll outputs of `periods`, one each and in their order (the MPF root of its payouts in
 * the datum, with its claim date and the owner), then the fee output when there is one: the
 * approved outputs of a run or a drop, before the treasury's change. The fee is paid in its own
 * `unit`, which may differ from the payrolls' asset. Throws `AMOUNT_TOO_SMALL` for an ADA fee
 * below an output's minimum.
 */
export async function lockPeriods(a: {
  /** The payroll address: the payroll script, the treasury's stake credential. */
  address: Address;
  /** The treasury: who may reclaim. */
  owner: Address;
  unit: string;
  periods: readonly { claimAfter: bigint; payouts: readonly Payout[] }[];
  fee: FeeRequest | null;
  networkId: 0 | 1;
  coinsPerUtxoSize: number;
}): Promise<{
  requested: TxOutput[];
  periods: LockedPeriod[];
  fee: LockedFee | null;
}> {
  const { networkId, coinsPerUtxoSize } = a;
  const isAda = a.unit === "lovelace";
  const [policyId, assetName] = isAda ? ["", ""] : [a.unit.slice(0, 56), a.unit.slice(56)];
  const asset = (q: bigint): UnitAmounts => (isAda ? { lovelace: q } : { lovelace: 0n, [a.unit]: q });

  const requested: TxOutput[] = [];
  const periods: LockedPeriod[] = [];
  for (const p of a.periods) {
    const root = rootOf(await buildTrie([...p.payouts]));
    const total = p.payouts.reduce((n, x) => n + x.amount, 0n);
    const datum = {
      type: "inline" as const,
      data: payrollDatum(root, { policyId, assetName, claimAfter: p.claimAfter, owner: a.owner }),
    };
    const shape = (value: UnitAmounts): TxOutput => ({
      address: a.address,
      assets: toLedgerAssets(value),
      datum,
      referenceScript: null,
    });
    // ADA: the deposit is what stays once every payout is claimed. Token: the output's ADA.
    const deposit = minLovelace(shape(isAda ? { lovelace: 0n } : asset(total)), networkId, coinsPerUtxoSize);
    const value = isAda ? { lovelace: total + deposit } : { ...asset(total), lovelace: deposit };
    requested.push(shape(value));
    periods.push({ root, total, deposit, value });
  }

  let fee: LockedFee | null = null;
  if (a.fee) {
    const feeAddress = recipientAddress(a.fee.address, networkId);
    const unit = a.fee.unit ?? a.unit;
    const feeIsAda = unit === "lovelace";
    const amount = a.fee.amount;
    if (amount <= 0n) throw new PaymentError("AMOUNT_TOO_SMALL", "The fee must be positive.");
    const out = (lovelace: bigint): TxOutput => ({
      address: feeAddress,
      assets: toLedgerAssets(feeIsAda ? { lovelace } : { lovelace, [unit]: amount }),
      datum: { type: "none" },
      referenceScript: null,
    });
    const min = minLovelace(out(feeIsAda ? amount : 0n), networkId, coinsPerUtxoSize);
    if (feeIsAda && amount < min) {
      throw new PaymentError("AMOUNT_TOO_SMALL", "The fee is below the ADA a Cardano output must hold.", {
        minimum: min.toString(),
      });
    }
    requested.push(out(feeIsAda ? amount : min));
    fee = { address: a.fee.address, unit, amount, accompanyingLovelace: feeIsAda ? 0n : min };
  }
  return { requested, periods, fee };
}
