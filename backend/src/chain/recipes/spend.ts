// The final transaction of a proposal (R4 phase 3), payment or settings change: the stored intent
// and the external approvals become an `Execute` (or `UpdateSettings`) transaction, built for the
// proposer's wallet, which pays the fee and puts up the collateral. The approved inputs and
// outputs come from the intent, never recomputed; the body is then checked against them
// (`checkFinalBody`) before anything is stored.
import type { WalletContext } from "@khoom/model";
import {
  type AccountSettings,
  checkFinalBody,
  type FinalBody,
  FinalBodyError,
  loadOutputs,
  refKey,
  ruleScript,
  type SmartAccountScript,
  smartAccountExecute,
  smartAccountScript,
  smartAccountUpdateSettings,
  type Witness,
} from "@khoom/off-chain";
import { type TxPart, toMeshUtxo, type UTxO, validity } from "@meshsdk/core";
import { toAccountSettings } from "../../accounts/settings.ts";
import type { AccountRow } from "../../accounts/views.ts";
import { apiError } from "../../errors.ts";
import type { ProposalIntent } from "../../transactions/intents.ts";
import { ruleScriptsOf } from "../../transactions/proposals.ts";
import { type BuiltTransaction, build } from "../builder.ts";
import { chainGuard } from "../errors.ts";
import type { Chain } from "../provider.ts";

/** How long the final body may collect its Cardano witnesses. */
export const SIGNING_WINDOW_MS = 60 * 60_000;

/**
 * How far past the tip a validity bound may reach on a local devnet. The ledger refuses a
 * script transaction whose bound it cannot turn into a time (`TimeTranslationPastHorizon`):
 * that horizon is the stability window, 3k/f slots, about 36 h on preprod but only a few
 * hundred slots on Yaci (k = 100, f = 1). Public networks need no cap for a 60-minute window.
 */
export const DEVNET_HORIZON_SLOTS = 200;

/** The account's script, from the seed it was created from. */
export function accountScript(account: AccountRow, networkId: 0 | 1): SmartAccountScript {
  const seed = (account.parameters as { seed: { txHash: string; outputIndex: number } }).seed;
  return smartAccountScript({ txHash: seed.txHash, index: seed.outputIndex }, networkId);
}

/** The wallet's UTxOs as sent, read; refused when one cannot be. */
export function walletUtxos(cbors: readonly string[]): UTxO[] {
  return cbors.map((cbor) => {
    try {
      return toMeshUtxo(cbor);
    } catch {
      throw apiError(400, "INVALID_WALLET", "The wallet sent a UTxO that cannot be read.");
    }
  });
}

/** The time from which a treasury with an `unlock_after` rule may spend, if it has one. */
function unlockTime(settings: AccountSettings, unlockHash: string): bigint | null {
  const rule = settings.spendRules.find((r) => r.script.toLowerCase() === unlockHash);
  return rule && typeof rule.config === "bigint" ? rule.config : null;
}

export type ProposalBuild = BuiltTransaction & { body: FinalBody; accountKeys: string[] };

/**
 * Builds and checks the final transaction of a proposal for the wallet in `ctx`.
 * - `utxos`: the treasury's UTxOs, read now (the approved inputs and the settings among them);
 * - `approvals`: the external approvals, by signer index.
 */
export async function buildProposal(
  chain: Chain,
  input: {
    account: AccountRow;
    intent: ProposalIntent;
    utxos: readonly UTxO[];
    approvals: readonly Witness[];
    wallet: WalletContext;
    now?: number;
  },
): Promise<ProposalBuild> {
  const { account, intent } = input;
  const script = accountScript(account, chain.networkId);
  const settings = toAccountSettings(intent.settingsSnapshot);
  const byRef = new Map(input.utxos.map((u) => [refKey(u.input), u]));
  const settingsUtxo = byRef.get(refKey(intent.settingsRef));
  const spent = intent.inputs.map((i) => byRef.get(refKey(i)));
  if (!settingsUtxo || spent.some((u) => !u))
    throw new Error("the approved inputs are not all on chain");
  const cardanoSigners = intent.participants
    .map((i) => intent.settingsSnapshot.signers[i]!)
    .filter((s) => s.chain === "cardano")
    .map((s) => s.key);
  const outputs = loadOutputs(intent.outputs);
  const now = input.now ?? Date.now();
  let until = now + SIGNING_WINDOW_MS;
  if (typeof chain.network !== "string") {
    const tip = await chain.tipSlot();
    until = Math.min(until, chain.builder.timeAt(tip + DEVNET_HORIZON_SLOTS));
  }

  let parts: TxPart[];
  let rules: SmartAccountScript[] = [];
  let from: number | undefined;
  if (intent.kind === "spend") {
    rules = ruleScriptsOf(intent.settingsSnapshot, chain.networkId);
    const time = unlockTime(settings, ruleScript("unlock_after", chain.networkId).hash);
    if (time !== null) {
      if (time > BigInt(now)) {
        throw apiError(
          422,
          "UNSUPPORTED_SPEND_RULE",
          `This treasury's funds are locked until ${new Date(Number(time)).toISOString()}.`,
        );
      }
      from = Number(time);
    }
    parts = smartAccountExecute({
      script,
      settingsUtxo,
      signers: settings.signers,
      rules,
      utxos: spent as UTxO[],
      outputs,
      witnesses: [...input.approvals],
      cardanoSigners,
      networkId: chain.networkId,
    });
  } else {
    const next = toAccountSettings(intent.nextSettings);
    parts = smartAccountUpdateSettings({
      script,
      settingsUtxo,
      signers: settings.signers,
      settings: next,
      witnesses: [...input.approvals],
      cardanoSigners,
      networkId: chain.networkId,
    });
  }
  parts = [...parts, validity(from === undefined ? { until } : { from, until })];

  const built = await build(chain, parts, input.wallet);
  try {
    const body = checkFinalBody(built.unsignedCbor, {
      approvedRefs: intent.inputs.map((i) => ({ txHash: i.txHash, index: i.outputIndex })),
      settingsRef:
        intent.kind === "spend"
          ? { txHash: intent.settingsRef.txHash, index: intent.settingsRef.outputIndex }
          : undefined,
      outputs,
      networkId: chain.networkId,
      accountKeys: cardanoSigners,
      payerRefs: new Set(walletUtxos(input.wallet.utxos).map((u) => refKey(u.input))),
      withdrawals: [script.rewardAddress, ...rules.map((r) => r.rewardAddress)],
    });
    return { ...built, body, accountKeys: cardanoSigners };
  } catch (error) {
    if (error instanceof FinalBodyError) {
      throw apiError(500, "FINAL_BODY_MISMATCH", error.message);
    }
    throw error;
  }
}

/** The slot a POSIX time falls in, on the chain's network. */
export async function slotTime(chain: Chain, slot: number): Promise<Date> {
  return chainGuard(async () => new Date(chain.builder.timeAt(slot)));
}
