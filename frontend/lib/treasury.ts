// The rules the treasury screens restate before the API enforces them: who may sign, who may
// create, what a threshold means in words, and how an asset reads. Pure, so they are tested
// without a page.

import type {
  AccountCost,
  AssetAmount,
  Chain,
  Invitation,
  Member,
  TreasuryAccount,
} from "@khoom/model";
import { amountToDecimalString, formatAmount } from "@/lib/format";

/** A member who can be put in a treasury's signer list: a signer with a proved key. */
export type EligibleSigner = {
  memberId: string;
  displayName: string;
  chain: Chain;
  key: string;
  /** The person using the dApp: preselected, and fixed, since they sign the creation. */
  isMe: boolean;
};

/** Signers with a key, the user first, then Cardano keys, then by name. */
export function eligibleSigners(
  members: readonly Member[],
  myUserId: string | undefined,
): EligibleSigner[] {
  return members
    .filter((member) => member.roles.isSigner && member.signer !== null)
    .map((member) => ({
      memberId: member.id,
      displayName: member.displayName,
      chain: member.signer?.chain ?? "cardano",
      key: member.signer?.key ?? "",
      isMe: myUserId !== undefined && member.userId === myUserId,
    }))
    .sort(
      (a, b) =>
        Number(b.isMe) - Number(a.isMe) ||
        Number(b.chain === "cardano") - Number(a.chain === "cardano") ||
        a.displayName.localeCompare(b.displayName),
    );
}

/** Invitations that will make a signer once accepted: the likeliest reason a list looks short. */
export const pendingSignerInvitations = (invitations: readonly Invitation[]) =>
  invitations.filter((one) => one.status === "pending" && one.roles.isSigner);

export type CreateBlocker = "not-admin" | "no-signer" | "no-cardano-signer" | "creator-not-cardano";

/** Why "Create treasury" cannot be pressed yet, or null when it can. */
export function createBlocker({
  isAdmin,
  signers,
}: {
  isAdmin: boolean;
  signers: readonly EligibleSigner[];
}): CreateBlocker | null {
  if (!isAdmin) return "not-admin";
  if (signers.length === 0) return "no-signer";
  if (!signers.some((one) => one.chain === "cardano")) return "no-cardano-signer";
  if (!signers.some((one) => one.isMe && one.chain === "cardano")) return "creator-not-cardano";
  return null;
}

export const CREATE_BLOCKER_SENTENCE: Record<CreateBlocker, string> = {
  "not-admin": "Only an admin can create a treasury. You can see every treasury you are part of.",
  "no-signer":
    "Nobody has accepted as a signer yet. A treasury is made of its signers, so it waits for the first one.",
  "no-cardano-signer":
    "No signer has a Cardano wallet yet. At least one is needed: they sign the transaction body, so a person sees the whole transaction.",
  "creator-not-cardano":
    "You sign the creation from a Cardano wallet, and your own signing key is not a Cardano one. Ask an admin who signs with Cardano to create it.",
};

/** More than half: the usual choice for a team that should survive one absence. */
export const majority = (signers: number) => Math.floor(signers / 2) + 1;

/** "2 of the 3 signers must approve every outflow." */
export function thresholdSentence(threshold: number, signers: number): string {
  if (signers <= 1) return "The only signer approves every outflow alone.";
  if (threshold >= signers) return `All ${signers} signers must approve every outflow.`;
  return `${threshold} of the ${signers} signers must approve every outflow.`;
}

/** Lovelace as ADA, with the digits a cost needs. */
export const ada = (lovelace: string, fractionDigits = 2) =>
  formatAmount({ amount: lovelace, decimals: 6, symbol: "ADA" }, fractionDigits);

/** The estimated wallet debit excludes collateral, which is not consumed on success. */
export const estimatedCreationDebit = (cost: AccountCost) =>
  (BigInt(cost.settingsOutput) + BigInt(cost.stakeDeposit) + BigInt(cost.estimatedFee)).toString();

/** CRC-8 (polynomial 0x07, initial 0), the checksum of a CIP-67 asset name label. */
function crc8(bytes: readonly number[]): number {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = crc & 0x80 ? ((crc << 1) ^ 0x07) & 0xff : (crc << 1) & 0xff;
    }
  }
  return crc;
}

/**
 * The asset name without its CIP-67 label, when it has one: four bytes `0` + label (16 bits) +
 * CRC-8 of the label + `0`, as USDM's `0014df10` (label 333, fungible token) before "USDM".
 */
function withoutCip67Label(nameHex: string): string {
  const prefix = nameHex.slice(0, 8).toLowerCase();
  if (!/^0[0-9a-f]{6}0$/.test(prefix)) return nameHex;
  const label = Number.parseInt(prefix.slice(1, 5), 16);
  const checksum = Number.parseInt(prefix.slice(5, 7), 16);
  return crc8([label >> 8, label & 0xff]) === checksum ? nameHex.slice(8) : nameHex;
}

/**
 * An asset as a person reads it. ADA by name; a native token by its name when the hex decodes
 * to printable text, after any CIP-67 label, otherwise by its policy, shortened. Quantities of
 * tokens are shown raw: their decimals are registered off-chain, and a wrong guess is worse than
 * none.
 */
export function assetLabel(unit: string): string {
  if (unit === "lovelace") return "ADA";
  const nameHex = withoutCip67Label(unit.slice(56));
  const name = nameHex.match(/../g)?.map((byte) => Number.parseInt(byte, 16)) ?? [];
  const printable = name.length > 0 && name.every((code) => code >= 0x20 && code < 0x7f);
  return printable ? String.fromCharCode(...name) : `${unit.slice(0, 8)}…${unit.slice(52, 56)}`;
}

/**
 * The assets that are funds: everything but the settings NFT. The treasury's own script mints
 * only that token, so any unit under its policy (`scriptHash`) is it, wherever it sits.
 */
export function fundAssets<T extends { unit: string }>(
  assets: readonly T[],
  scriptHash: string,
): T[] {
  const policy = scriptHash.toLowerCase();
  return assets.filter(
    (one) => one.unit === "lovelace" || !one.unit.toLowerCase().startsWith(policy),
  );
}

export function assetAmount({ unit, quantity }: { unit: string; quantity: string }): string {
  return unit === "lovelace"
    ? `${new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 6 }).format(amountToDecimalString({ amount: quantity, decimals: 6 }))} ADA`
    : `${quantity} ${assetLabel(unit)}`;
}

/**
 * Where a treasury still being created is followed and signed: the wizard's last step, on the
 * creation transaction the server names for it.
 */
export function creationHref(
  account: Pick<TreasuryAccount, "id" | "organizationId" | "creationTransactionId">,
): string {
  const base = `/o/${account.organizationId}/treasury/new?account=${account.id}`;
  return account.creationTransactionId ? `${base}&tx=${account.creationTransactionId}` : base;
}

export type ProposeBlocker = "not-active" | "not-admin" | "not-cardano-signer";

/**
 * Why this user cannot propose an outflow from this treasury, or null when they can: an admin
 * whose registered Cardano key is a current signer of it (TRANSACTIONS-PLAN §2.1). The API
 * checks again; this only decides whether the button works and what it says.
 */
export function proposeBlocker({
  isAdmin,
  account,
  wallets,
}: {
  isAdmin: boolean;
  account: Pick<TreasuryAccount, "status" | "settings">;
  wallets: readonly { chain: Chain; key: string }[] | undefined;
}): ProposeBlocker | null {
  if (account.status !== "active") return "not-active";
  if (!isAdmin) return "not-admin";
  const mine = account.settings.signers.some(
    (signer) =>
      signer.chain === "cardano" &&
      (wallets ?? []).some(
        (wallet) => wallet.chain === "cardano" && wallet.key.toLowerCase() === signer.key,
      ),
  );
  return mine ? null : "not-cardano-signer";
}

export const PROPOSE_BLOCKER_SENTENCE: Record<ProposeBlocker, string> = {
  "not-active": "The treasury is not active yet: nothing can leave it until it is created.",
  "not-admin":
    "Only an admin who signs for this treasury with Cardano can propose a payment. You can still approve the ones that need you.",
  "not-cardano-signer":
    "A proposal is prepared and paid for from a Cardano wallet that signs for this treasury, and yours is not one of its signers.",
};

/** The three tabs of a treasury's page, in the `?tab=` they are linked by. */
export const TREASURY_TABS = ["transactions", "assets", "settings"] as const;
export type TreasuryTab = (typeof TREASURY_TABS)[number];

/** A missing or unknown `?tab=` opens the Transactions tab. */
export const parseTreasuryTab = (value: string | null): TreasuryTab =>
  (TREASURY_TABS as readonly string[]).includes(value ?? "")
    ? (value as TreasuryTab)
    : "transactions";

type TreasuryPath = { organizationId: string; accountId: string };

export const treasuryHref = ({ organizationId, accountId }: TreasuryPath, tab?: TreasuryTab) =>
  `/o/${organizationId}/treasury/${accountId}${tab ? `?tab=${tab}` : ""}`;

export const transactionHref = (path: TreasuryPath, transactionId: string) =>
  `/o/${path.organizationId}/treasury/${path.accountId}/transactions/${transactionId}`;

/** The payment form, optionally prefilled from an earlier request that expired or failed. */
export function newPaymentHref(
  path: TreasuryPath,
  prefill?: {
    recipient: string;
    unit: string;
    quantity: string;
    assets?: AssetAmount[];
    purpose: string | null;
  },
): string {
  const base = `/o/${path.organizationId}/treasury/${path.accountId}/transactions/new`;
  if (!prefill) return base;
  const query = new URLSearchParams({
    recipient: prefill.recipient,
    unit: prefill.unit,
    quantity: prefill.quantity,
  });
  if (prefill.assets) query.set("assets", JSON.stringify(prefill.assets));
  if (prefill.purpose) query.set("purpose", prefill.purpose);
  return `${base}?${query}`;
}

export const settingsChangeHref = (path: TreasuryPath) =>
  `/o/${path.organizationId}/treasury/${path.accountId}/settings/change`;
