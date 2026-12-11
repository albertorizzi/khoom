// A treasury's settings, between the members it is made of and what `smart_account` reads.
// Members' rows become an ordered signer list (the order is fixed at creation: witness indices
// point into it), checked with the validator's own rules, and come back out as the view the API
// returns. Pure: no database, no chain.
import type { AccountSettingsView, Chain } from "@khoom/model";
import {
  type AccountSettings,
  accountSettingsData,
  accountSettingsFromData,
  deserialiseHex,
  type Signer,
  type SpendRule,
  serialiseHex,
  validateSettings,
} from "@khoom/off-chain";
import { apiError } from "../errors.ts";
import { ruleView } from "./rules.ts";

/** A member of the organization as a possible signer of a treasury. */
export type SignerCandidate = {
  memberId: string;
  displayName: string;
  isSigner: boolean;
  /** The chain and key the member signs with, null for a member who does not sign. */
  chain: Chain | null;
  key: string | null;
};

/** One signer as stored in `accounts.settings`, at its index in `signers`. */
export type StoredSigner = { memberId: string; chain: Chain; key: string };

/** A spend rule as stored: its script hash and its configuration's CBOR. */
export type StoredRule = { script: string; config: string };

/**
 * `accounts.settings`: the on-chain settings plus who each signer is. Spend rules are set at
 * creation or by a settings change (`accounts/rules.ts`), in their on-chain order.
 */
export type StoredSettings = {
  signers: StoredSigner[];
  threshold: number;
  spendRules: StoredRule[];
};

/**
 * The on-chain order: Cardano keys first (the ones that also witness transaction bodies), then
 * every other key, each group by key hex. Stable for a given set of signers, whoever picks them
 * and in whatever order.
 */
export function orderSigners<T extends { chain: Chain; key: string }>(signers: readonly T[]): T[] {
  const rank = (s: T) => (s.chain === "cardano" ? 0 : 1);
  return [...signers].sort((a, b) =>
    rank(a) !== rank(b) ? rank(a) - rank(b) : a.key < b.key ? -1 : a.key > b.key ? 1 : 0,
  );
}

/** A stored signer as `smart_account` lists it. */
export function toSigner(s: StoredSigner): Signer {
  return s.chain === "cardano"
    ? { type: "cardano", keyHash: s.key }
    : { type: s.chain, publicKey: s.key };
}

/** The settings the validator reads. */
export function toAccountSettings(stored: StoredSettings): AccountSettings {
  return {
    signers: stored.signers.map(toSigner),
    threshold: stored.threshold,
    spendRules: (stored.spendRules ?? []).map(
      (r): SpendRule => ({ script: r.script, config: deserialiseHex(r.config) }),
    ),
  };
}

/** A spend rule as stored. */
export function toStoredRule(rule: SpendRule): StoredRule {
  return { script: rule.script.toLowerCase(), config: serialiseHex(rule.config) };
}

/** The settings held by a settings UTxO's inline datum, or null when it holds none we read. */
export function settingsOfDatum(plutusData: string | undefined): AccountSettings | null {
  if (!plutusData) return null;
  try {
    return accountSettingsFromData(deserialiseHex(plutusData));
  } catch {
    return null;
  }
}

/** Whether two settings are the same on chain: same datum bytes. */
export function sameSettings(a: AccountSettings, b: AccountSettings): boolean {
  return serialiseHex(accountSettingsData(a)) === serialiseHex(accountSettingsData(b));
}

/** The API view of stored settings. A signer whose member has left keeps their key, unnamed. */
export function toSettingsView(
  stored: StoredSettings,
  names: ReadonlyMap<string, string>,
): AccountSettingsView {
  return {
    signers: stored.signers.map((s, index) => ({
      memberId: s.memberId,
      displayName: names.get(s.memberId) ?? "Former member",
      chain: s.chain,
      key: s.key,
      index,
    })),
    threshold: stored.threshold,
    spendRules: (stored.spendRules ?? []).map(ruleView),
  };
}

export type SettingsRequest = {
  /** The members chosen to sign, in any order. */
  signerMemberIds: readonly string[];
  threshold: number;
  /** The organization's members the ids may name. Others are refused. */
  candidates: readonly SignerCandidate[];
  /**
   * The member creating the treasury, and the Cardano key their wallet pays and signs with
   * (null in a preview, which has no wallet). The creator signs the creation transaction, so
   * they must be one of the chosen signers, with a Cardano key: that key when one is given.
   * Left out for a settings change: its proposer is authorised by the current settings and need
   * not stay in the next ones.
   */
  creator?: { memberId: string; cardanoKey: string | null };
  /** The spend rules, as stored (`accounts/rules.ts` turns a request into them). */
  spendRules?: StoredRule[];
};

/**
 * Turns a choice of members and a threshold into ordered, valid settings, or refuses with the
 * code the dApp shows. The checks are those of the validator (`validateSettings`), stated one
 * by one so that each failure has its own code.
 */
export function resolveSettings(request: SettingsRequest): {
  stored: StoredSettings;
  settings: AccountSettings;
  names: Map<string, string>;
} {
  const { signerMemberIds, threshold, candidates, creator } = request;
  if (signerMemberIds.length === 0) {
    throw apiError(400, "NO_SIGNERS", "Choose at least one signer.");
  }
  if (new Set(signerMemberIds).size !== signerMemberIds.length) {
    throw apiError(400, "DUPLICATE_SIGNER_KEY", "A signer is listed twice.");
  }
  const byId = new Map(candidates.map((c) => [c.memberId, c]));
  const chosen: (StoredSigner & { displayName: string })[] = signerMemberIds.map((id) => {
    const c = byId.get(id);
    if (!c?.isSigner || !c.chain || !c.key) {
      throw apiError(
        400,
        "UNKNOWN_SIGNER",
        "Every signer must be a member of this organization with a signing wallet.",
      );
    }
    return { memberId: id, chain: c.chain, key: c.key.toLowerCase(), displayName: c.displayName };
  });

  const keys = chosen.map((s) => s.key);
  if (new Set(keys).size !== keys.length) {
    throw apiError(
      400,
      "DUPLICATE_SIGNER_KEY",
      "Two of the chosen signers sign with the same key: keep one of them.",
    );
  }
  if (!chosen.some((s) => s.chain === "cardano")) {
    throw apiError(
      400,
      "NO_CARDANO_SIGNER",
      "At least one signer must sign with a Cardano wallet: Cardano keys sign every transaction.",
    );
  }
  if (!Number.isInteger(threshold) || threshold < 1 || threshold > chosen.length) {
    throw apiError(
      400,
      "THRESHOLD_OUT_OF_RANGE",
      `The threshold must be between 1 and the number of signers (${chosen.length}).`,
    );
  }
  if (creator) {
    const me = chosen.find((s) => s.memberId === creator.memberId);
    if (me?.chain !== "cardano") {
      throw apiError(
        400,
        "CREATOR_NOT_A_SIGNER",
        "You create the treasury with your Cardano wallet: include yourself among the signers.",
      );
    }
    if (creator.cardanoKey !== null && creator.cardanoKey.toLowerCase() !== me.key) {
      throw apiError(
        400,
        "CREATOR_NOT_A_SIGNER",
        "The connected wallet is not the Cardano wallet you sign with in this organization.",
      );
    }
  }

  const ordered = orderSigners(chosen);
  const stored: StoredSettings = {
    signers: ordered.map(({ memberId, chain, key }) => ({ memberId, chain, key })),
    threshold,
    spendRules: request.spendRules ?? [],
  };
  const settings = toAccountSettings(stored);
  const errors = validateSettings(settings);
  if (errors.length > 0) {
    throw apiError(400, "INVALID_SETTINGS", `These settings are not valid: ${errors.join("; ")}.`);
  }
  return { stored, settings, names: new Map(chosen.map((s) => [s.memberId, s.displayName])) };
}
