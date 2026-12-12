// A treasury's spend rules between the form and the API: what a person types (a draft), the
// rules the API takes (`SpendRuleSpec`) and the rules it shows back (`SpendRuleView`), and the
// sentence each one reads as. Pure, so it is tested without a page.
//
// Two rules exist, the example ones of the smart account: `unlock_after` (funds move only from
// a time on) and `spend_limit` (at most this much leaves per transaction, in ADA and optionally
// one token). Both are checked on chain; the API refuses a payment that would break one.

import type { SpendRuleSpec, SpendRuleView } from "@khoom/model";
import type { AssetFormat } from "@/lib/assets";
import { adaToLovelace, lovelaceToAdaInput } from "@/lib/transactions";

/** The form's state: each rule switched on or off, with the text typed for it. */
export type RulesDraft = {
  unlock: { on: boolean; at: string };
  limit: { on: boolean; ada: string; token: boolean; unit: string; quantity: string };
};

export const EMPTY_RULES: RulesDraft = {
  unlock: { on: false, at: "" },
  limit: { on: false, ada: "", token: false, unit: "", quantity: "" },
};

const UNIT = /^[0-9a-f]{56}([0-9a-f]{2}){0,32}$/;

/** A `datetime-local` value, read in the browser's time zone, as an ISO instant. */
export function localToIso(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(value)) return null;
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

/** An ISO instant as a `datetime-local` value, in the browser's time zone, to the minute. */
export function isoToLocal(iso: string): string {
  const date = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** The draft of rules a treasury has now; rules Khoom cannot read are left out of it. */
export function draftFromRules(rules: readonly SpendRuleView[], format: AssetFormat): RulesDraft {
  const draft: RulesDraft = {
    unlock: { ...EMPTY_RULES.unlock },
    limit: { ...EMPTY_RULES.limit },
  };
  for (const rule of rules) {
    if (rule.kind === "unlock_after") draft.unlock = { on: true, at: isoToLocal(rule.unlockAt) };
    if (rule.kind === "spend_limit") {
      draft.limit = {
        on: true,
        ada: lovelaceToAdaInput(rule.lovelace),
        token: rule.unit !== null,
        unit: rule.unit ?? "",
        quantity: rule.unit && rule.quantity ? format.toInput(rule.unit, rule.quantity) : "",
      };
    }
  }
  return draft;
}

export type RulesResult =
  | { rules: SpendRuleSpec[]; problem: null }
  | { rules: null; problem: string };

/**
 * The rules a draft asks for, or what is wrong with it. A cap of 0 ADA is allowed only with a
 * token cap: on its own it would lock the treasury, since every output carries some ADA.
 */
export function rulesFromDraft(draft: RulesDraft, format: AssetFormat): RulesResult {
  const rules: SpendRuleSpec[] = [];
  const fail = (problem: string): RulesResult => ({ rules: null, problem });

  if (draft.unlock.on) {
    const unlockAt = localToIso(draft.unlock.at);
    if (!unlockAt) return fail("Choose the date and time the funds unlock.");
    rules.push({ kind: "unlock_after", unlockAt });
  }

  if (draft.limit.on) {
    const lovelace = adaToLovelace(draft.limit.ada);
    if (!lovelace) return fail("Enter the most ADA one transaction may send, more than 0.");
    if (draft.limit.token) {
      const unit = draft.limit.unit.trim().toLowerCase();
      if (!UNIT.test(unit)) {
        return fail("The token is its policy ID followed by its asset name, in hex.");
      }
      const quantity = format.parse(unit, draft.limit.quantity);
      if (!quantity) return fail(format.inputRule(unit));
      rules.push({ kind: "spend_limit", lovelace, unit, quantity });
    } else {
      rules.push({ kind: "spend_limit", lovelace });
    }
  }

  return { rules, problem: null };
}

/** Whether the rules asked for are the ones a treasury has: same kinds, same values. */
export function sameRules(
  asked: readonly SpendRuleSpec[],
  current: readonly SpendRuleView[],
): boolean {
  if (asked.length !== current.length) return false;
  return asked.every((spec) =>
    current.some((rule) => {
      if (spec.kind === "unlock_after" && rule.kind === "unlock_after") {
        return Date.parse(spec.unlockAt) === Date.parse(rule.unlockAt);
      }
      if (spec.kind === "spend_limit" && rule.kind === "spend_limit") {
        return (
          spec.lovelace === rule.lovelace &&
          (spec.unit ?? null) === rule.unit &&
          (spec.quantity ?? null) === rule.quantity
        );
      }
      return false;
    }),
  );
}

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

/** A rule as a person reads it: "Funds move only from 31 Dec 2026, 00:00." */
export function ruleSentence(rule: SpendRuleView | SpendRuleSpec, format: AssetFormat): string {
  if (rule.kind === "unlock_after") {
    return `Funds move only from ${dateTime.format(new Date(rule.unlockAt))}.`;
  }
  if (rule.kind === "spend_limit") {
    const token =
      rule.unit && rule.quantity
        ? ` and ${format.amount({ unit: rule.unit, quantity: rule.quantity })}`
        : "";
    return `At most ${lovelaceToAdaInput(rule.lovelace)} ADA${token} leave in one transaction.`;
  }
  return `A rule Khoom cannot read (script ${rule.script.slice(0, 8)}…). Payments from this treasury are refused while it is in place.`;
}

/** The short name of a rule, for a label. */
export const RULE_NAME: Record<SpendRuleView["kind"], string> = {
  unlock_after: "Unlock date",
  spend_limit: "Limit per transaction",
  unknown: "Other rule",
};

/** The token a draft caps, once it reads as one: the asset its amount is typed in. */
export function draftUnit(draft: RulesDraft): string | null {
  const unit = draft.limit.unit.trim().toLowerCase();
  return draft.limit.on && draft.limit.token && UNIT.test(unit) ? unit : null;
}

/** The tokens rules cap: what reading them needs the decimals of. */
export const ruleUnits = (rules: readonly (SpendRuleView | SpendRuleSpec)[]) =>
  rules.flatMap((rule) => (rule.kind === "spend_limit" && rule.unit ? [rule.unit] : []));
