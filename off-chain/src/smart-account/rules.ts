// The example spend rules (`validators/rules/`) as the backend reads them: which rule an entry of
// `spend_rules` is, its configuration decoded, and the checks the rule will make on chain, run
// before anyone signs. A spend that a rule would refuse is refused here first, with a reason, so
// no approval is collected for a transaction that can never pass.
import type { UTxO } from "@meshsdk/core";
import { type Blueprint, fromBech32, type RuleName, ruleScript, type SmartAccountScript } from "../contracts.js";
import { bytesToHex, type PData } from "../plutus/data.js";
import type { TxOutput } from "../plutus/ledger.js";
import type { SpendRule } from "./intent.js";
import { fromLedgerAssets, type UnitAmounts, valueOf } from "./payment.js";

/** A spend rule Khoom knows, with its configuration decoded. */
export type KnownSpendRule =
  /** Funds move only in a transaction that starts at or after `time` (POSIX ms). */
  | { name: "unlock_after"; script: SmartAccountScript; time: bigint }
  /**
   * At most `lovelace` leaves the account per transaction and, when `unit` is not null, at most
   * `quantity` of that token (policy id + asset name, hex).
   */
  | {
      name: "spend_limit";
      script: SmartAccountScript;
      lovelace: bigint;
      unit: string | null;
      quantity: bigint;
    };

/** A configuration that is not the one its rule expects: every spend would fail on chain. */
export class SpendRuleConfigError extends Error {
  constructor(
    readonly rule: RuleName,
    why: string,
  ) {
    super(`the ${rule} configuration is not valid: ${why}`);
    this.name = "SpendRuleConfigError";
  }
}

const isConstr = (d: PData): d is { constr: number; fields: PData[] } =>
  typeof d === "object" && !(d instanceof Uint8Array) && !Array.isArray(d) && "constr" in d;

/**
 * The rule an entry of `spend_rules` is, or null when its script is none of ours. Throws
 * `SpendRuleConfigError` when the script is ours but the configuration is not what it reads
 * (`expect` fails on chain for it, so the account could never spend).
 */
export function knownSpendRule(
  rule: SpendRule,
  networkId: 0 | 1,
  blueprint?: Blueprint | null,
): KnownSpendRule | null {
  const hash = rule.script.toLowerCase();
  const unlock = ruleScript("unlock_after", networkId, blueprint);
  if (hash === unlock.hash) {
    if (typeof rule.config !== "bigint") {
      throw new SpendRuleConfigError("unlock_after", "expected a POSIX time in milliseconds");
    }
    return { name: "unlock_after", script: unlock, time: rule.config };
  }
  const limit = ruleScript("spend_limit", networkId, blueprint);
  if (hash === limit.hash) {
    const c = rule.config;
    const fail = (why: string): never => {
      throw new SpendRuleConfigError("spend_limit", why);
    };
    if (!isConstr(c) || c.constr !== 0 || c.fields.length !== 4) {
      return fail("expected SpendLimit { lovelace, policy_id, asset_name, quantity }");
    }
    const [lovelace, policy, name, quantity] = c.fields;
    if (typeof lovelace !== "bigint" || typeof quantity !== "bigint") {
      return fail("the caps must be integers");
    }
    if (!(policy instanceof Uint8Array) || !(name instanceof Uint8Array)) {
      return fail("the token must be a policy id and an asset name");
    }
    // The validator refuses negative caps: no spend could pass.
    if (lovelace < 0n || quantity < 0n) return fail("a cap is negative");
    return {
      name: "spend_limit",
      script: limit,
      lovelace,
      unit: policy.length === 0 ? null : bytesToHex(policy) + bytesToHex(name),
      quantity,
    };
  }
  return null;
}

/**
 * What leaves the account in a transaction, per unit, as `rules.outflow` counts it on chain:
 * what the spent inputs at the account's payment credential hold minus what the outputs send
 * back to that credential. A unit can be negative when the account receives more than it spends.
 */
export function accountOutflow(
  accountHash: string,
  inputs: readonly UTxO[],
  outputs: readonly TxOutput[],
): UnitAmounts {
  const own = accountHash.toLowerCase();
  const out: UnitAmounts = { lovelace: 0n };
  const add = (value: UnitAmounts, sign: 1n | -1n) => {
    for (const [unit, q] of Object.entries(value)) out[unit] = (out[unit] ?? 0n) + sign * q;
  };
  for (const u of inputs) {
    const payment = fromBech32(u.output.address).payment;
    if (payment.type === "script" && payment.hash.toLowerCase() === own) add(valueOf(u), 1n);
  }
  for (const o of outputs) {
    if (o.address.payment.type === "script" && o.address.payment.hash.toLowerCase() === own) {
      add(fromLedgerAssets(o.assets), -1n);
    }
  }
  return out;
}

/** Why a rule would refuse a spend. */
export type SpendRuleViolation =
  | { code: "FUNDS_LOCKED"; until: bigint }
  | { code: "SPEND_LIMIT_EXCEEDED"; unit: string; cap: bigint; outflow: bigint };

/**
 * The checks the rules make on chain, for a spend whose net outflow is `outflow` and that can
 * start no earlier than `now` (POSIX ms). Empty when every rule accepts it.
 */
export function spendRuleViolations(
  rules: readonly KnownSpendRule[],
  spend: { now: bigint; outflow: UnitAmounts },
): SpendRuleViolation[] {
  const found: SpendRuleViolation[] = [];
  for (const rule of rules) {
    if (rule.name === "unlock_after") {
      if (spend.now < rule.time) found.push({ code: "FUNDS_LOCKED", until: rule.time });
      continue;
    }
    const lovelace = spend.outflow.lovelace ?? 0n;
    if (lovelace > rule.lovelace) {
      found.push({ code: "SPEND_LIMIT_EXCEEDED", unit: "lovelace", cap: rule.lovelace, outflow: lovelace });
    }
    if (rule.unit !== null) {
      const token = spend.outflow[rule.unit] ?? 0n;
      if (token > rule.quantity) {
        found.push({ code: "SPEND_LIMIT_EXCEEDED", unit: rule.unit, cap: rule.quantity, outflow: token });
      }
    }
  }
  return found;
}
