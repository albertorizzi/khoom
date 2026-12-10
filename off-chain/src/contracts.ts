// Scripts and addresses of khoom, from the CIP-57 blueprint bundled at
// build time (../blueprint/plutus.json, see scripts/bundle-blueprint.mjs).
// No Node-only imports: safe in a browser.

import {
  applyParamsToScript,
  deserializeAddress,
  pubKeyAddress,
  resolveScriptHash,
  scriptAddress,
  serializeAddressObj,
  serializeRewardAddress,
} from "@meshsdk/core";
import { bundledBlueprint } from "./blueprint.generated.js";
import { LANGUAGE_VERSION, findValidator, type Blueprint } from "./contract.js";
import { serialiseHex } from "./plutus/data.js";
import { outRefData, type Address, type OutRef } from "./plutus/ledger.js";

export { LANGUAGE_VERSION, findValidator, type Blueprint } from "./contract.js";

export function requireBlueprint(blueprint: Blueprint | null = bundledBlueprint): Blueprint {
  if (!blueprint) {
    throw new Error("No blueprint bundled: run the on-chain build first (just build).");
  }
  return blueprint;
}

// ------------------------------------------------------------- addresses

/** Our Address type -> bech32. networkId: 0 testnets, 1 mainnet. */
export function toBech32(a: Address, networkId: 0 | 1): string {
  const stake = a.stake?.hash;
  const stakeIsScript = a.stake?.type === "script";
  const obj =
    a.payment.type === "key"
      ? pubKeyAddress(a.payment.hash, stake, stakeIsScript)
      : scriptAddress(a.payment.hash, stake, stakeIsScript);
  return serializeAddressObj(obj, networkId);
}

/** bech32 -> our Address type (base or enterprise addresses). */
export function fromBech32(bech32: string): Address {
  const d = deserializeAddress(bech32);
  const payment = d.pubKeyHash
    ? { type: "key" as const, hash: d.pubKeyHash }
    : { type: "script" as const, hash: d.scriptHash };
  const stake = d.stakeCredentialHash
    ? { type: "key" as const, hash: d.stakeCredentialHash }
    : d.stakeScriptCredentialHash
      ? { type: "script" as const, hash: d.stakeScriptCredentialHash }
      : null;
  return { payment, stake };
}

// --------------------------------------------------------- smart account

export type SmartAccountScript = {
  code: string; // CBOR, ready for a transaction
  hash: string;
  /** Reward address of Script(hash): the withdraw-zero target. */
  rewardAddress: string;
};

/**
 * The account's script. Its only parameter is the seed: a UTxO that the
 * creation transaction spends, so the settings NFT (policy = this script's
 * hash) can be minted once. Signers, threshold and spend rules are in the
 * settings datum, not in the script: they can change without moving funds.
 */
export function smartAccountScript(
  seed: OutRef,
  networkId: 0 | 1,
  blueprint?: Blueprint | null,
): SmartAccountScript {
  const raw = findValidator(requireBlueprint(blueprint), "smart_account.spend");
  const code = applyParamsToScript(raw, [serialiseHex(outRefData(seed))], "CBOR");
  const hash = resolveScriptHash(code, LANGUAGE_VERSION);
  return { code, hash, rewardAddress: serializeRewardAddress(hash, true, networkId) };
}

export type RuleName = "unlock_after" | "spend_limit";

/** An example spend rule (validators/rules/): unparameterised, shared by every account. */
export function ruleScript(name: RuleName, networkId: 0 | 1, blueprint?: Blueprint | null): SmartAccountScript {
  const raw = findValidator(requireBlueprint(blueprint), `${name}.withdraw`);
  const code = applyParamsToScript(raw, [], "CBOR");
  const hash = resolveScriptHash(code, LANGUAGE_VERSION);
  return { code, hash, rewardAddress: serializeRewardAddress(hash, true, networkId) };
}

/**
 * Account address. `stake`:
 * - "self": the script stakes (delegation needs the threshold);
 * - a key hash: the creator's stake key gets the staking rewards.
 */
export function smartAccountAddress(hash: string, stake: "self" | { keyHash: string }): Address {
  return {
    payment: { type: "script", hash },
    stake: stake === "self" ? { type: "script", hash } : { type: "key", hash: stake.keyHash },
  };
}

// ---------------------------------------------------------------- payroll

export type PayrollScript = { code: string; hash: string };

export function payrollScript(blueprint?: Blueprint | null): PayrollScript {
  const raw = findValidator(requireBlueprint(blueprint), "payroll.spend");
  const code = applyParamsToScript(raw, [], "CBOR");
  return { code, hash: resolveScriptHash(code, LANGUAGE_VERSION) };
}

/** Payroll address: payroll script + the creator's stake credential. */
export function payrollAddress(hash: string, creatorStake: Address["stake"]): Address {
  return { payment: { type: "script", hash }, stake: creatorStake };
}
