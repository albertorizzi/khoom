// A treasury's spend rules between the API and the settings datum: a requested rule
// (`SpendRuleSpec`) becomes the script hash and configuration `smart_account` reads, and a stored
// rule comes back decoded (`SpendRuleView`). The rule scripts are the example ones of
// `validators/rules/`, shared by every treasury.
import type { SpendRuleSpec, SpendRuleView } from "@khoom/model";
import {
  deserialiseHex,
  type KnownSpendRule,
  knownSpendRule,
  ruleScript,
  serialiseHex,
  spendLimitConfig,
  unlockAfterConfig,
} from "@khoom/off-chain";
import type { Chain } from "../chain/provider.ts";
import { apiError } from "../errors.ts";
import type { StoredRule } from "./settings.ts";

const invalid = (why: string) => apiError(400, "INVALID_SPEND_RULE", why);

/**
 * The requested rules as stored, in the order given; refused unless each one is valid and there
 * is at most one of each kind. A script hash is the same on every network, so `networkId` only
 * picks the reward address, which is not stored.
 */
export function storedRules(specs: readonly SpendRuleSpec[], networkId: 0 | 1): StoredRule[] {
  const kinds = specs.map((s) => s.kind);
  if (new Set(kinds).size !== kinds.length) {
    throw invalid("A treasury has at most one rule of each kind.");
  }
  return specs.map((spec): StoredRule => {
    if (spec.kind === "unlock_after") {
      const time = Date.parse(spec.unlockAt);
      if (!Number.isFinite(time)) throw invalid("The unlock time is not a valid date.");
      return {
        script: ruleScript("unlock_after", networkId).hash,
        config: serialiseHex(unlockAfterConfig(BigInt(time))),
      };
    }
    const { unit, quantity } = spec;
    if (unit === "lovelace") {
      throw invalid("Cap ADA with `lovelace`; `unit` names a token.");
    }
    if ((unit === undefined) !== (quantity === undefined)) {
      throw invalid("A token cap needs both the token (`unit`) and its `quantity`.");
    }
    return {
      script: ruleScript("spend_limit", networkId).hash,
      config: serialiseHex(
        spendLimitConfig({
          lovelace: BigInt(spec.lovelace),
          policyId: unit?.slice(0, 56),
          assetName: unit?.slice(56),
          quantity: quantity === undefined ? undefined : BigInt(quantity),
        }),
      ),
    };
  });
}

/** A stored rule, decoded for the API; `unknown` when Khoom cannot read it. */
export function ruleView(rule: StoredRule): SpendRuleView {
  const script = rule.script.toLowerCase();
  const unknown: SpendRuleView = { kind: "unknown", script, config: rule.config };
  let known: KnownSpendRule | null;
  try {
    known = knownSpendRule({ script, config: deserialiseHex(rule.config) }, 0);
  } catch {
    return unknown;
  }
  if (!known) return unknown;
  if (known.name === "unlock_after") {
    const time = Number(known.time);
    // A time no `Date` can hold is not one a person chose.
    if (!Number.isSafeInteger(time) || Number.isNaN(new Date(time).getTime())) return unknown;
    return { kind: "unlock_after", script, unlockAt: new Date(time).toISOString() };
  }
  return {
    kind: "spend_limit",
    script,
    lovelace: known.lovelace.toString(),
    unit: known.unit,
    quantity: known.unit === null ? null : known.quantity.toString(),
  };
}

/**
 * Refuses rules whose stake credentials are not registered on this network: every payment from
 * the treasury withdraws zero from each of them, and the ledger refuses a withdrawal from an
 * unregistered credential. A rule is registered once per network, for every treasury.
 */
export async function requireRulesRegistered(chain: Chain, rules: readonly StoredRule[]) {
  const scripts = rules.flatMap((rule) => {
    try {
      const known = knownSpendRule(
        { script: rule.script, config: deserialiseHex(rule.config) },
        chain.networkId,
      );
      return known ? [known] : [];
    } catch {
      return [];
    }
  });
  const states = await Promise.all(
    scripts.map((r) => chain.stakeRegistered(r.script.rewardAddress)),
  );
  const missing = scripts.filter((_, i) => states[i] === false).map((r) => r.name);
  if (missing.length > 0) {
    throw apiError(
      409,
      "SPEND_RULE_NOT_REGISTERED",
      `The ${missing.join(" and ")} rule is not registered on this network yet, so the chain would refuse any payment under it. Ask whoever runs this Khoom deployment to register it.`,
    );
  }
}
