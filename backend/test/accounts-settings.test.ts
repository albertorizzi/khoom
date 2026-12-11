// The treasury's settings from the members chosen: the on-chain order, and one refusal code
// per rule the validator would otherwise fail the transaction on.
import { describe, expect, it } from "vitest";
import {
  orderSigners,
  resolveSettings,
  type SignerCandidate,
  type StoredSettings,
  toAccountSettings,
  toSettingsView,
} from "../src/accounts/settings.ts";

const id = (n: number) => `00000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const cardano = (n: number, key: string): SignerCandidate => ({
  memberId: id(n),
  displayName: `C${n}`,
  isSigner: true,
  chain: "cardano",
  key,
});
const ethereum = (n: number, key: string): SignerCandidate => ({
  memberId: id(n),
  displayName: `E${n}`,
  isSigner: true,
  chain: "ethereum",
  key,
});

const KEY_A = "aa".repeat(28);
const KEY_B = "0b".repeat(28);
const ETH_1 = `02${"11".repeat(32)}`;
const ETH_2 = `03${"01".repeat(32)}`;

const ALICE = cardano(1, KEY_A);
const BOB = cardano(2, KEY_B);
const EVE = ethereum(3, ETH_1);
const DAN = ethereum(4, ETH_2);
const PAYEE: SignerCandidate = {
  memberId: id(5),
  displayName: "P",
  isSigner: false,
  chain: null,
  key: null,
};
const CANDIDATES = [ALICE, BOB, EVE, DAN, PAYEE];

const resolve = (
  ids: string[],
  threshold: number,
  creator: { memberId: string; cardanoKey: string | null } = {
    memberId: ALICE.memberId,
    cardanoKey: null,
  },
  candidates: SignerCandidate[] = CANDIDATES,
) => resolveSettings({ signerMemberIds: ids, threshold, candidates, creator });

const codeOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    return (error as { code?: string }).code;
  }
  return "no error";
};

describe("signer order", () => {
  it("puts Cardano keys first, then every other key, each by key hex", () => {
    const ordered = orderSigners([
      { chain: "ethereum", key: ETH_1 },
      { chain: "cardano", key: KEY_A },
      { chain: "bitcoin", key: ETH_2 },
      { chain: "cardano", key: KEY_B },
    ] as const);
    expect(ordered.map((s) => s.key)).toEqual([KEY_B, KEY_A, ETH_1, ETH_2]);
  });

  it("does not depend on the order the members were picked in", () => {
    const one = resolve([EVE.memberId, ALICE.memberId, DAN.memberId, BOB.memberId], 2);
    const two = resolve([BOB.memberId, DAN.memberId, ALICE.memberId, EVE.memberId], 2);
    expect(one.stored).toEqual(two.stored);
    expect(one.stored.signers.map((s) => s.memberId)).toEqual([
      BOB.memberId,
      ALICE.memberId,
      EVE.memberId,
      DAN.memberId,
    ]);
    expect(one.settings.signers).toEqual([
      { type: "cardano", keyHash: KEY_B },
      { type: "cardano", keyHash: KEY_A },
      { type: "ethereum", publicKey: ETH_1 },
      { type: "ethereum", publicKey: ETH_2 },
    ]);
  });
});

describe("settings checks", () => {
  it("refuses an empty choice", () => {
    expect(codeOf(() => resolve([], 1))).toBe("NO_SIGNERS");
  });

  it("refuses a member picked twice, or two members with one key", () => {
    expect(codeOf(() => resolve([ALICE.memberId, ALICE.memberId], 1))).toBe("DUPLICATE_SIGNER_KEY");
    const twin = { ...BOB, memberId: id(9), chain: "cardano" as const, key: KEY_A.toUpperCase() };
    expect(
      codeOf(() => resolve([ALICE.memberId, twin.memberId], 1, undefined, [...CANDIDATES, twin])),
    ).toBe("DUPLICATE_SIGNER_KEY");
  });

  it("refuses a member who does not sign, or who is not in the organization", () => {
    expect(codeOf(() => resolve([ALICE.memberId, PAYEE.memberId], 1))).toBe("UNKNOWN_SIGNER");
    expect(codeOf(() => resolve([ALICE.memberId, id(99)], 1))).toBe("UNKNOWN_SIGNER");
  });

  it("needs a Cardano signer", () => {
    expect(
      codeOf(() =>
        resolve([EVE.memberId, DAN.memberId], 1, { memberId: EVE.memberId, cardanoKey: null }),
      ),
    ).toBe("NO_CARDANO_SIGNER");
  });

  it("keeps the threshold between 1 and the number of signers", () => {
    expect(codeOf(() => resolve([ALICE.memberId, BOB.memberId], 0))).toBe("THRESHOLD_OUT_OF_RANGE");
    expect(codeOf(() => resolve([ALICE.memberId, BOB.memberId], 3))).toBe("THRESHOLD_OUT_OF_RANGE");
    expect(resolve([ALICE.memberId, BOB.memberId], 2).stored.threshold).toBe(2);
  });

  it("needs the creator among the signers, with the Cardano key of their wallet", () => {
    expect(codeOf(() => resolve([BOB.memberId, EVE.memberId], 1))).toBe("CREATOR_NOT_A_SIGNER");
    expect(
      codeOf(() =>
        resolve([BOB.memberId, EVE.memberId], 1, { memberId: EVE.memberId, cardanoKey: null }),
      ),
    ).toBe("CREATOR_NOT_A_SIGNER");
    expect(
      codeOf(() => resolve([ALICE.memberId], 1, { memberId: ALICE.memberId, cardanoKey: KEY_B })),
    ).toBe("CREATOR_NOT_A_SIGNER");
    expect(
      resolve([ALICE.memberId], 1, { memberId: ALICE.memberId, cardanoKey: KEY_A.toUpperCase() })
        .stored.signers,
    ).toEqual([{ memberId: ALICE.memberId, chain: "cardano", key: KEY_A }]);
  });

  it("refuses what the validator would, such as a key of the wrong length", () => {
    const short = cardano(7, "cc".repeat(20));
    expect(
      codeOf(() =>
        resolve([short.memberId], 1, { memberId: short.memberId, cardanoKey: null }, [short]),
      ),
    ).toBe("INVALID_SETTINGS");
  });
});

describe("settings view", () => {
  it("gives each signer its index and name, and keeps a signer whose member left", () => {
    const stored: StoredSettings = {
      signers: [
        { memberId: ALICE.memberId, chain: "cardano", key: KEY_A },
        { memberId: id(42), chain: "ethereum", key: ETH_1 },
      ],
      threshold: 1,
      spendRules: [],
    };
    const view = toSettingsView(stored, new Map([[ALICE.memberId, "Alice"]]));
    expect(view.signers).toEqual([
      { memberId: ALICE.memberId, displayName: "Alice", chain: "cardano", key: KEY_A, index: 0 },
      { memberId: id(42), displayName: "Former member", chain: "ethereum", key: ETH_1, index: 1 },
    ]);
    expect(toAccountSettings(stored).signers[1]).toEqual({ type: "ethereum", publicKey: ETH_1 });
  });
});
