// What a proposal stores in `transactions.intent`: the request as the proposer made it, and the
// immutable snapshot it is executed from (the settings it was checked against, the selected
// signers, the exact inputs and outputs the digest covers). JSON only: integer strings, CBOR hex.
import type { SettingsChangeSummary, SpendRuleSpec, SpendSummary } from "@khoom/model";
import type { StoredOutput } from "@khoom/off-chain";
import type { StoredSettings } from "../accounts/settings.ts";

export type StoredRef = { txHash: string; outputIndex: number };
export type StoredInput = StoredRef & { assets: { unit: string; quantity: string }[] };

type ProposalBase = {
  version: 1;
  purpose: string | null;
  /** The settings UTxO the proposal was checked against, and its datum's CBOR. */
  settingsRef: StoredRef;
  settingsDatum: string;
  /** The treasury's settings then: ordered signers (who each is), threshold, spend rules. */
  settingsSnapshot: StoredSettings;
  /** Signer indices of the approving group, ascending; the proposer among them. */
  participants: number[];
  proposerIndex: number;
  /** Account UTxOs spent, with their full value. */
  inputs: StoredInput[];
  /** The approved outputs, in order. */
  outputs: StoredOutput[];
  previewHash: string;
};

export type SpendIntent = ProposalBase & {
  kind: "spend";
  request: { recipient: string; unit: string; quantity: string };
  summary: SpendSummary;
};

export type SettingsChangeIntent = ProposalBase & {
  kind: "settings_change";
  request: { signerMemberIds: string[]; threshold: number; spendRules?: SpendRuleSpec[] };
  /** `accounts.settings` once it confirms. */
  nextSettings: StoredSettings;
  summary: SettingsChangeSummary;
};

export type ProposalIntent = SpendIntent | SettingsChangeIntent;

/** What the final build fixed, stored in `transactions.build`. */
export type BuildInfo = {
  fee: string;
  /** Payer inputs the body consumes, `txHash#index`: reserved with the proposal. */
  payerInputs: string[];
  /** First slot the body is no longer valid in. */
  invalidHereafter: number;
  /** Cardano keys of the account that sign the body. */
  accountKeys: string[];
  /** Keys whose witness is still missing, with their roles; updated at every witness. */
  missing: { keyHash: string; roles: string[] }[];
};

export const PROPOSAL_KINDS = ["spend", "settings_change"] as const;

export function isProposal(kind: string): kind is ProposalIntent["kind"] {
  return (PROPOSAL_KINDS as readonly string[]).includes(kind);
}

export const refKeyOf = (r: StoredRef) => `${r.txHash}#${r.outputIndex}`;
