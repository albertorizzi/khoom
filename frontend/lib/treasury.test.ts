import type { Member } from "@khoom/model";
import { describe, expect, it } from "vitest";
import {
  assetAmount,
  assetLabel,
  createBlocker,
  creationHref,
  eligibleSigners,
  fundAssets,
  majority,
  proposeBlocker,
  thresholdSentence,
} from "./treasury";

function member(
  id: string,
  name: string,
  signer: Member["signer"],
  roles: Partial<Member["roles"]> = {},
): Member {
  return {
    id,
    organizationId: "org",
    userId: `user-${id}`,
    displayName: name,
    roles: { isAdmin: false, isSigner: signer !== null, isEmployee: false, ...roles },
    signer,
    payoutAddress: null,
    salary: null,
    twitter: null,
    discord: null,
    createdAt: "2026-12-01T00:00:00.000Z",
  };
}

const ada = member("a", "Ada", { chain: "cardano", key: "aa".repeat(28) }, { isAdmin: true });
const bob = member("b", "Bob", { chain: "ethereum", key: "02".repeat(33) });
const cid = member("c", "Cid", { chain: "cardano", key: "cc".repeat(28) });
const eve = member("e", "Eve", null, { isEmployee: true });

describe("eligibleSigners", () => {
  it("keeps signers with a key, the user first, then Cardano, then by name", () => {
    const list = eligibleSigners([bob, eve, cid, ada], "user-b");
    expect(list.map((one) => one.displayName)).toEqual(["Bob", "Ada", "Cid"]);
    expect(list[0]?.isMe).toBe(true);
  });
});

describe("createBlocker", () => {
  it("says why the button is disabled, in order of what to fix first", () => {
    expect(createBlocker({ isAdmin: false, signers: [] })).toBe("not-admin");
    expect(createBlocker({ isAdmin: true, signers: [] })).toBe("no-signer");
    expect(createBlocker({ isAdmin: true, signers: eligibleSigners([bob], "user-b") })).toBe(
      "no-cardano-signer",
    );
    expect(createBlocker({ isAdmin: true, signers: eligibleSigners([bob, cid], "user-b") })).toBe(
      "creator-not-cardano",
    );
    expect(createBlocker({ isAdmin: true, signers: eligibleSigners([ada, bob], "user-a") })).toBe(
      null,
    );
  });
});

describe("threshold", () => {
  it("reads as a sentence", () => {
    expect(thresholdSentence(2, 3)).toBe("2 of the 3 signers must approve every outflow.");
    expect(thresholdSentence(3, 3)).toBe("All 3 signers must approve every outflow.");
    expect(thresholdSentence(1, 1)).toMatch(/only signer/);
  });

  it("majority is more than half", () => {
    expect([1, 2, 3, 4, 5].map(majority)).toEqual([1, 2, 2, 3, 3]);
  });
});

describe("assets", () => {
  it("names ADA and printable token names", () => {
    expect(assetLabel("lovelace")).toBe("ADA");
    expect(assetLabel(`${"ab".repeat(28)}${Buffer.from("USDM").toString("hex")}`)).toBe("USDM");
    expect(assetLabel(`${"ab".repeat(28)}00ff`)).toBe("abababab…abab");
  });

  it("reads a token's name past its CIP-67 label", () => {
    // tUSDM on preprod, as the Moneta faucet sends it: label 333 (fungible token), then "tUSDM".
    expect(
      assetLabel("e675b46e4d2242c991a8932a99db3044e80515ae14b4c4ccf6b3f4c90014df10745553444d"),
    ).toBe("tUSDM");
    // USDM on mainnet.
    expect(
      assetLabel("c48cbb3d5e57ed56e276bc45f99ab39abe94e6cd7ac39fb402da47ad0014df105553444d"),
    ).toBe("USDM");
    // A reference NFT (label 100) and a user NFT (label 222).
    expect(assetLabel(`${"ab".repeat(28)}000643b04b686f6f6d`)).toBe("Khoom");
    expect(assetLabel(`${"ab".repeat(28)}000de1404b686f6f6d`)).toBe("Khoom");
  });

  it("keeps four bytes that only look like a label when the checksum is wrong", () => {
    expect(assetLabel(`${"ab".repeat(28)}0014df004b686f6f6d`)).toBe("abababab…abab");
    expect(assetAmount({ unit: "lovelace", quantity: "12500000" })).toMatch(/12[.,]50 ADA/);
  });
});

describe("creationHref", () => {
  const account = { id: "a1", organizationId: "o1" };

  it("follows the creation transaction the server names", () => {
    expect(creationHref({ ...account, creationTransactionId: "t1" })).toBe(
      "/o/o1/treasury/new?account=a1&tx=t1",
    );
  });

  it("still opens the progress page before a transaction exists", () => {
    expect(creationHref({ ...account, creationTransactionId: null })).toBe(
      "/o/o1/treasury/new?account=a1",
    );
  });
});

describe("fundAssets", () => {
  const script = "ab".repeat(28);
  const settings = { unit: `${script}${"73657474696e6773"}`, quantity: "1" };
  const usdm = { unit: `${"cd".repeat(28)}5553444d`, quantity: "250" };
  const ada = { unit: "lovelace", quantity: "12000000" };

  it("leaves out the settings NFT, minted under the treasury's own policy", () => {
    expect(fundAssets([ada, settings, usdm], script)).toEqual([ada, usdm]);
  });

  it("matches the policy whatever the case of the hex", () => {
    expect(fundAssets([settings], script.toUpperCase())).toEqual([]);
  });

  it("keeps every other asset", () => {
    expect(fundAssets([ada, usdm], script)).toEqual([ada, usdm]);
  });
});

describe("proposeBlocker", () => {
  const account = {
    status: "active" as const,
    settings: {
      threshold: 1,
      spendRules: [],
      signers: [
        { memberId: "a", displayName: "A", chain: "cardano" as const, key: "aa", index: 0 },
        { memberId: "b", displayName: "B", chain: "ethereum" as const, key: "02bb", index: 1 },
      ],
    },
  };

  it("lets an admin with a Cardano signer key of this treasury propose", () => {
    expect(
      proposeBlocker({ isAdmin: true, account, wallets: [{ chain: "cardano", key: "AA" }] }),
    ).toBeNull();
  });

  it("explains every other case", () => {
    expect(
      proposeBlocker({
        isAdmin: true,
        account: { ...account, status: "creating" },
        wallets: [{ chain: "cardano", key: "aa" }],
      }),
    ).toBe("not-active");
    expect(
      proposeBlocker({ isAdmin: false, account, wallets: [{ chain: "cardano", key: "aa" }] }),
    ).toBe("not-admin");
    // A signer of the treasury, but through Ethereum: it cannot prepare the transaction.
    expect(
      proposeBlocker({ isAdmin: true, account, wallets: [{ chain: "ethereum", key: "02bb" }] }),
    ).toBe("not-cardano-signer");
  });
});
