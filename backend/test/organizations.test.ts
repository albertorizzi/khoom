// Organizations, members and invitations (PRD R2): who sees what, which wallets can be
// invited, and that an invitation is accepted once, by the invited key only.
import type { Invitation, InvitationPreview, Member, OrganizationSummary } from "@khoom/model";
import {
  bitcoinWalletSign,
  cardanoTestWallet,
  ethereumWalletSign,
  publicKeyFor,
} from "@khoom/off-chain";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { beforeAll, describe, expect, it } from "vitest";
import { accounts, invitations, transactions } from "../src/db/schema.ts";
import { testApp } from "./helpers/app.ts";
import {
  BTC_ADDRESS,
  BTC_KEY,
  type CardanoTestWallet,
  ethAddressOf,
  ethKey,
  ethPublicKeyOf,
  MNEMONIC_A,
  MNEMONIC_B,
  signInBitcoin,
  signInCardano,
  signInEthereum,
} from "./helpers/auth.ts";

const ADMIN = ethKey("11");
const SIGNER = ethKey("22");
const STRANGER = ethKey("33");
const SALARY = { unit: "lovelace", quantity: "2500000000" };
const SCRIPT_ADDRESS = "addr_test1wz097h06r5kqfndaq8qprtcpy22cpjmm5gz2k5cdqvm07mq4jm64h";

let alice: CardanoTestWallet;
let bob: CardanoTestWallet;
beforeAll(async () => {
  alice = await cardanoTestWallet(MNEMONIC_A);
  bob = await cardanoTestWallet(MNEMONIC_B);
});

const send = (
  app: FastifyInstance,
  method: "GET" | "POST" | "PATCH",
  url: string,
  cookie?: string,
  payload?: object,
) => app.inject({ method, url, payload, headers: cookie ? { cookie } : undefined });

async function createOrganization(app: FastifyInstance, cookie: string, name = "Acme") {
  const res = await send(app, "POST", "/api/organizations", cookie, {
    name,
    displayName: "Ada",
    signerWallet: { chain: "ethereum", key: ethPublicKeyOf(ADMIN) },
  });
  expect(res.statusCode).toBe(200);
  return res.json() as OrganizationSummary;
}

async function invite(app: FastifyInstance, cookie: string, orgId: string, body: object) {
  return send(app, "POST", `/api/organizations/${orgId}/invitations`, cookie, {
    displayName: "Invitee",
    ...body,
  });
}

async function invited(app: FastifyInstance, cookie: string, orgId: string, body: object) {
  const res = await invite(app, cookie, orgId, body);
  expect(res.statusCode).toBe(200);
  return res.json() as Invitation;
}

const signerOnly = { isSigner: true, isEmployee: false };
const employeeOnly = { isSigner: false, isEmployee: true };

/** An admin, their organization, and the app. */
async function withOrganization() {
  const harness = await testApp();
  const admin = await signInEthereum(harness.app, ADMIN);
  const org = await createOrganization(harness.app, admin);
  return { harness, app: harness.app, admin, org };
}

describe("organizations", () => {
  it.each(["cardano", "ethereum", "bitcoin"] as const)(
    "makes the creator a signer with their verified %s wallet",
    async (chain) => {
      await using harness = await testApp();
      const { app } = harness;
      const cookie =
        chain === "cardano"
          ? await signInCardano(app, alice)
          : chain === "bitcoin"
            ? await signInBitcoin(app)
            : await signInEthereum(app, ADMIN);
      const key =
        chain === "cardano"
          ? alice.keyHash
          : chain === "bitcoin"
            ? publicKeyFor("bitcoin", BTC_KEY)
            : ethPublicKeyOf(ADMIN);
      const signerWallet = { chain, key };
      const res = await send(app, "POST", "/api/organizations", cookie, {
        name: "Acme",
        displayName: "Ada",
        signerWallet,
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().roles).toEqual({ isAdmin: true, isSigner: true, isEmployee: false });
      const members = await send(app, "GET", `/api/organizations/${res.json().id}/members`, cookie);
      expect(members.json()).toHaveLength(1);
      expect(members.json()[0].signer).toEqual(signerWallet);
    },
  );

  it("refuses to create an organization without a signing wallet", async () => {
    await using harness = await testApp();
    const { app } = harness;
    const admin = await signInEthereum(app, ADMIN);
    const res = await send(app, "POST", "/api/organizations", admin, {
      name: "Acme",
      displayName: "Ada",
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().message).toContain("signerWallet");
    expect((await send(app, "GET", "/api/organizations", admin)).json()).toEqual([]);
  });

  it("refuses another user's signing wallet before creating the organization", async () => {
    await using harness = await testApp();
    const { app } = harness;
    const admin = await signInEthereum(app, ADMIN);
    await signInEthereum(app, SIGNER);
    const res = await send(app, "POST", "/api/organizations", admin, {
      name: "Acme",
      displayName: "Ada",
      signerWallet: { chain: "ethereum", key: ethPublicKeyOf(SIGNER) },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe("WALLET_NOT_LINKED");
    expect((await send(app, "GET", "/api/organizations", admin)).json()).toEqual([]);
  });

  it("counts only the active treasuries of an organization", async () => {
    const { harness, app, admin, org } = await withOrganization();
    await using _ = harness;
    expect(org.treasuryCount).toBe(0);
    const row = (n: number, status: "creating" | "active" | "failed") => ({
      organizationId: org.id,
      name: `Treasury ${n}`,
      parameters: {},
      settings: {},
      scriptHash: n.toString(16).padStart(56, "0"),
      address: `${SCRIPT_ADDRESS}-${n}`,
      network: "preprod",
      status,
    });
    await harness.db
      .insert(accounts)
      .values([row(1, "active"), row(2, "active"), row(3, "creating"), row(4, "failed")]);
    const one = await send(app, "GET", `/api/organizations/${org.id}`, admin);
    expect((one.json() as OrganizationSummary).treasuryCount).toBe(2);
    const list = await send(app, "GET", "/api/organizations", admin);
    expect((list.json() as OrganizationSummary[])[0]?.treasuryCount).toBe(2);
  });

  it("refuses a transaction of an account kind without an account", async () => {
    const { harness, org } = await withOrganization();
    await using _ = harness;
    const base = { organizationId: org.id, intent: {}, unsignedCbor: "00" };
    await expect(
      harness.db.insert(transactions).values({ ...base, kind: "spend" }),
    ).rejects.toThrow();
    await harness.db.insert(transactions).values({ ...base, kind: "claim" });
  });

  it("makes their creator an admin, and lists them for their members only", async () => {
    const { harness, app, admin, org } = await withOrganization();
    await using _ = harness;
    expect(org.roles).toEqual({ isAdmin: true, isSigner: true, isEmployee: false });

    const mine = await send(app, "GET", "/api/organizations", admin);
    expect((mine.json() as OrganizationSummary[]).map((o) => o.id)).toEqual([org.id]);

    const stranger = await signInEthereum(app, STRANGER);
    expect((await send(app, "GET", "/api/organizations", stranger)).json()).toEqual([]);
    const peek = await send(app, "GET", `/api/organizations/${org.id}`, stranger);
    expect(peek.statusCode).toBe(403);
    expect(peek.json().code).toBe("NOT_A_MEMBER");
    expect(
      (await send(app, "GET", `/api/organizations/${org.id}/members`, stranger)).statusCode,
    ).toBe(403);
  });

  it("answers 403, not 404, for an organization that does not exist", async () => {
    const { harness, app, admin } = await withOrganization();
    await using _ = harness;
    const res = await send(app, "GET", `/api/organizations/${crypto.randomUUID()}`, admin);
    expect(res.statusCode).toBe(403);
  });

  it("needs a session", async () => {
    await using harness = await testApp();
    expect((await send(harness.app, "GET", "/api/organizations")).statusCode).toBe(401);
    const res = await send(harness.app, "POST", "/api/organizations", undefined, {
      name: "Acme",
      displayName: "Ada",
      signerWallet: { chain: "ethereum", key: ethPublicKeyOf(ADMIN) },
    });
    expect(res.statusCode).toBe(401);
  });
});

describe("inviting", () => {
  it.each([
    [
      "an invalid Cardano address",
      { chain: "cardano", address: "addr_test1qqqqqq", roles: signerOnly },
      "INVALID_ADDRESS",
    ],
    [
      "a mainnet address on preprod",
      { chain: "cardano", address: `addr1${"q".repeat(50)}`, roles: signerOnly },
      "WRONG_NETWORK",
    ],
    [
      "a script address",
      { chain: "cardano", address: SCRIPT_ADDRESS, roles: signerOnly },
      "SCRIPT_ADDRESS",
    ],
    [
      "an invalid Ethereum address",
      { chain: "ethereum", address: "0x1234567890", roles: signerOnly },
      "INVALID_ADDRESS",
    ],
    [
      "an employee on Ethereum",
      { chain: "ethereum", address: ethAddressOf(SIGNER), roles: employeeOnly, salary: SALARY },
      "EMPLOYEE_NEEDS_CARDANO",
    ],
    [
      "a Bitcoin employee",
      { chain: "bitcoin", address: BTC_ADDRESS, roles: employeeOnly, salary: SALARY },
      "EMPLOYEE_NEEDS_CARDANO",
    ],
    [
      "no role",
      {
        chain: "ethereum",
        address: ethAddressOf(SIGNER),
        roles: { isSigner: false, isEmployee: false },
      },
      "NO_ROLE",
    ],
    [
      "an employee without a salary",
      { chain: "cardano", address: "", roles: employeeOnly },
      "SALARY_REQUIRED",
    ],
    [
      "a salary for a signer",
      { chain: "ethereum", address: ethAddressOf(SIGNER), roles: signerOnly, salary: SALARY },
      "SALARY_NOT_EMPLOYEE",
    ],
    [
      "a salary of zero",
      {
        chain: "cardano",
        address: "",
        roles: employeeOnly,
        salary: { unit: "lovelace", quantity: "0" },
      },
      "SALARY_ZERO",
    ],
  ])("refuses %s", async (_, body, code) => {
    const { harness, app, admin, org } = await withOrganization();
    await using _h = harness;
    const payload = { ...body, address: body.address || alice.address };
    const res = await invite(app, admin, org.id, payload);
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe(code);
  });

  it("keeps one pending invitation per wallet, and another after a revoke", async () => {
    const { harness, app, admin, org } = await withOrganization();
    await using _ = harness;
    const body = { chain: "cardano", address: alice.address, roles: signerOnly };
    const first = await invited(app, admin, org.id, body);
    // Another address of the same key is the same wallet.
    const again = await invite(app, admin, org.id, { ...body, address: alice.enterpriseAddress });
    expect(again.statusCode).toBe(409);
    expect(again.json().code).toBe("ALREADY_INVITED");

    const revoked = await send(
      app,
      "POST",
      `/api/organizations/${org.id}/invitations/${first.id}/revoke`,
      admin,
    );
    expect((revoked.json() as Invitation).status).toBe("revoked");
    expect((await invite(app, admin, org.id, body)).statusCode).toBe(200);
  });

  it("is for admins only", async () => {
    const { harness, app, admin, org } = await withOrganization();
    await using _ = harness;
    // A signer is a member, not an admin.
    const inv = await invited(app, admin, org.id, {
      chain: "ethereum",
      address: ethAddressOf(SIGNER),
      roles: signerOnly,
    });
    const signer = await signInEthereum(app, SIGNER);
    await send(app, "POST", `/api/invitations/${inv.id}/accept`, signer, {
      proof: { chain: "ethereum", signature: ethereumWalletSign(SIGNER, inv.acceptMessage) },
    });

    const res = await invite(app, signer, org.id, {
      chain: "cardano",
      address: alice.address,
      roles: signerOnly,
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe("NOT_AN_ADMIN");
    expect(
      (await send(app, "GET", `/api/organizations/${org.id}/invitations`, signer)).statusCode,
    ).toBe(403);
  });
});

describe("accepting", () => {
  it("refuses an admin invitation that is not also a signer invitation", async () => {
    const { harness, app, admin, org } = await withOrganization();
    await using _ = harness;
    const res = await invite(app, admin, org.id, {
      chain: "bitcoin",
      address: BTC_ADDRESS,
      roles: { isAdmin: true, isSigner: false, isEmployee: false },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe("ADMIN_MUST_SIGN");
    expect(
      (await send(app, "GET", `/api/organizations/${org.id}/invitations`, admin)).json(),
    ).toEqual([]);
  });

  it("asks a stored admin-only invitation for the signature too", async () => {
    const { harness, app, admin, org } = await withOrganization();
    await using _ = harness;
    const inv = await invited(app, admin, org.id, {
      chain: "ethereum",
      address: ethAddressOf(SIGNER),
      roles: { isAdmin: true, isSigner: true, isEmployee: false },
    });
    // An invitation made before the rule: admin without the signer flag.
    await harness.db.update(invitations).set({ isSigner: false }).where(eq(invitations.id, inv.id));
    const cookie = await signInEthereum(app, SIGNER);
    const accept = (payload: object) =>
      send(app, "POST", `/api/invitations/${inv.id}/accept`, cookie, payload);
    expect((await accept({})).json().code).toBe("PROOF_REQUIRED");
    // The text to sign follows the stored roles, so read it again.
    const listed = (
      await send(app, "GET", `/api/organizations/${org.id}/invitations`, admin)
    ).json();
    const { acceptMessage } = listed.find((i: Invitation) => i.id === inv.id);
    const res = await accept({
      proof: { chain: "ethereum", signature: ethereumWalletSign(SIGNER, acceptMessage) },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().roles).toEqual({ isAdmin: true, isSigner: true, isEmployee: false });
  });

  it("requires a valid signature for an Admin and Signer invitation", async () => {
    const { harness, app, admin, org } = await withOrganization();
    await using _ = harness;
    const inv = await invited(app, admin, org.id, {
      chain: "ethereum",
      address: ethAddressOf(SIGNER),
      roles: { isAdmin: true, isSigner: true, isEmployee: false },
    });
    const cookie = await signInEthereum(app, SIGNER);
    const accept = (payload: object) =>
      send(app, "POST", `/api/invitations/${inv.id}/accept`, cookie, payload);
    expect((await accept({})).json().code).toBe("PROOF_REQUIRED");
    const res = await accept({
      proof: { chain: "ethereum", signature: ethereumWalletSign(SIGNER, inv.acceptMessage) },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().roles).toEqual({ isAdmin: true, isSigner: true, isEmployee: false });
    expect(res.json().signer).toEqual({ chain: "ethereum", key: ethPublicKeyOf(SIGNER) });
    expect(
      (await send(app, "GET", `/api/organizations/${org.id}/invitations`, cookie)).statusCode,
    ).toBe(200);
  });

  it("makes an existing signer an admin, with the same signing key", async () => {
    const { harness, app, admin, org } = await withOrganization();
    await using _ = harness;
    const cookie = await signInEthereum(app, SIGNER);
    const signerInv = await invited(app, admin, org.id, {
      chain: "ethereum",
      address: ethAddressOf(SIGNER),
      roles: signerOnly,
    });
    await send(app, "POST", `/api/invitations/${signerInv.id}/accept`, cookie, {
      proof: { chain: "ethereum", signature: ethereumWalletSign(SIGNER, signerInv.acceptMessage) },
    });
    const inv = await invited(app, admin, org.id, {
      chain: "ethereum",
      address: ethAddressOf(SIGNER),
      roles: { isAdmin: true, isSigner: true, isEmployee: false },
    });
    const res = await send(app, "POST", `/api/invitations/${inv.id}/accept`, cookie, {
      proof: { chain: "ethereum", signature: ethereumWalletSign(SIGNER, inv.acceptMessage) },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().roles).toEqual({ isAdmin: true, isSigner: true, isEmployee: false });
    expect(res.json().signer).toEqual({ chain: "ethereum", key: ethPublicKeyOf(SIGNER) });
    expect(
      (await send(app, "GET", `/api/organizations/${org.id}/members`, admin)).json(),
    ).toHaveLength(2);
  });

  it("accepts a Bitcoin signer only with the invited address and its own signature", async () => {
    const { harness, app, admin, org } = await withOrganization();
    await using _ = harness;
    const inv = await invited(app, admin, org.id, {
      chain: "bitcoin",
      address: BTC_ADDRESS.toUpperCase(),
      roles: signerOnly,
    });
    const signer = await signInBitcoin(app);
    const pending = (await send(app, "GET", "/api/invitations", signer)).json() as Invitation[];
    expect(pending.map((i) => i.id)).toEqual([inv.id]);
    const stranger = await signInEthereum(app, STRANGER);
    const proof = { chain: "bitcoin", signature: bitcoinWalletSign(BTC_KEY, inv.acceptMessage) };
    const notInvited = await send(app, "POST", `/api/invitations/${inv.id}/accept`, stranger, {
      proof,
    });
    expect(notInvited.json().code).toBe("NOT_INVITEE");
    const wrongKey = await send(app, "POST", `/api/invitations/${inv.id}/accept`, signer, {
      proof: { chain: "bitcoin", signature: bitcoinWalletSign(STRANGER, inv.acceptMessage) },
    });
    expect(wrongKey.json().code).toBe("ADDRESS_MISMATCH");
    const accepted = await send(app, "POST", `/api/invitations/${inv.id}/accept`, signer, {
      proof,
    });
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json().signer).toEqual({
      chain: "bitcoin",
      key: publicKeyFor("bitcoin", BTC_KEY),
    });
    expect((await send(app, "GET", "/api/invitations", signer)).json()).toEqual([]);
    const replay = await send(app, "POST", `/api/invitations/${inv.id}/accept`, signer, { proof });
    expect(replay.json().code).toBe("INVITATION_CLOSED");
  });

  it("makes an Ethereum signer of the key that signed, recovered from the signature", async () => {
    const { harness, app, admin, org } = await withOrganization();
    await using _ = harness;
    const inv = await invited(app, admin, org.id, {
      chain: "ethereum",
      address: ethAddressOf(SIGNER),
      roles: signerOnly,
    });
    expect(inv.acceptMessage).toContain(inv.id);
    expect(inv.acceptMessage).toContain("Acme");

    const signer = await signInEthereum(app, SIGNER);
    const pending = (await send(app, "GET", "/api/invitations", signer)).json() as Invitation[];
    expect(pending.map((i) => i.id)).toEqual([inv.id]);

    const unsigned = await send(app, "POST", `/api/invitations/${inv.id}/accept`, signer, {});
    expect(unsigned.statusCode).toBe(400);
    expect(unsigned.json().code).toBe("PROOF_REQUIRED");

    const res = await send(app, "POST", `/api/invitations/${inv.id}/accept`, signer, {
      proof: { chain: "ethereum", signature: ethereumWalletSign(SIGNER, inv.acceptMessage) },
    });
    expect(res.statusCode).toBe(200);
    const member = res.json() as Member;
    expect(member.roles).toEqual({ isAdmin: false, isSigner: true, isEmployee: false });
    expect(member.signer).toEqual({ chain: "ethereum", key: ethPublicKeyOf(SIGNER) });

    expect((await send(app, "GET", "/api/invitations", signer)).json()).toEqual([]);
    const orgs = (await send(app, "GET", "/api/organizations", signer)).json();
    expect(orgs).toHaveLength(1);
  });

  it("makes a Cardano signer of the payment key hash, from any address of the key", async () => {
    const { harness, app, admin, org } = await withOrganization();
    await using _ = harness;
    const inv = await invited(app, admin, org.id, {
      chain: "cardano",
      address: alice.address,
      roles: signerOnly,
    });
    // Signed in with the enterprise address of the same key.
    const cookie = await signInCardano(app, alice, alice.enterpriseAddress);
    const res = await send(app, "POST", `/api/invitations/${inv.id}/accept`, cookie, {
      proof: { chain: "cardano", ...(await alice.signData(inv.acceptMessage)) },
    });
    expect(res.statusCode).toBe(200);
    expect((res.json() as Member).signer).toEqual({ chain: "cardano", key: alice.keyHash });
  });

  it("makes an employee without a signature, paid at the invited address", async () => {
    const { harness, app, admin, org } = await withOrganization();
    await using _ = harness;
    const inv = await invited(app, admin, org.id, {
      chain: "cardano",
      address: alice.address,
      roles: employeeOnly,
      salary: SALARY,
    });
    const cookie = await signInCardano(app, alice);
    const res = await send(app, "POST", `/api/invitations/${inv.id}/accept`, cookie, {});
    expect(res.statusCode).toBe(200);
    const member = res.json() as Member;
    expect(member).toMatchObject({
      roles: { isAdmin: false, isSigner: false, isEmployee: true },
      signer: null,
      payoutAddress: alice.address,
      salary: SALARY,
    });
  });

  it("refuses an invitation for key A accepted by key B", async () => {
    const { harness, app, admin, org } = await withOrganization();
    await using _ = harness;
    const inv = await invited(app, admin, org.id, {
      chain: "cardano",
      address: alice.address,
      roles: signerOnly,
    });
    const intruder = await signInCardano(app, bob);
    const res = await send(app, "POST", `/api/invitations/${inv.id}/accept`, intruder, {
      proof: { chain: "cardano", ...(await bob.signData(inv.acceptMessage)) },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe("NOT_INVITEE");
  });

  it("refuses a signature by another key than the invited wallet", async () => {
    const { harness, app, admin, org } = await withOrganization();
    await using _ = harness;
    const inv = await invited(app, admin, org.id, {
      chain: "ethereum",
      address: ethAddressOf(SIGNER),
      roles: signerOnly,
    });
    const signer = await signInEthereum(app, SIGNER);
    const res = await send(app, "POST", `/api/invitations/${inv.id}/accept`, signer, {
      proof: { chain: "ethereum", signature: ethereumWalletSign(STRANGER, inv.acceptMessage) },
    });
    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe("ADDRESS_MISMATCH");
  });

  it("refuses an invitation already accepted, declined or revoked", async () => {
    const { harness, app, admin, org } = await withOrganization();
    await using _ = harness;
    const employee = {
      chain: "cardano",
      address: alice.address,
      roles: employeeOnly,
      salary: SALARY,
    };
    const cookie = await signInCardano(app, alice);
    const accept = (id: string) => send(app, "POST", `/api/invitations/${id}/accept`, cookie, {});

    const accepted = await invited(app, admin, org.id, employee);
    expect((await accept(accepted.id)).statusCode).toBe(200);
    expect((await accept(accepted.id)).json().code).toBe("INVITATION_CLOSED");

    const declined = await invited(app, admin, org.id, employee);
    const no = await send(app, "POST", `/api/invitations/${declined.id}/decline`, cookie);
    expect((no.json() as Invitation).status).toBe("declined");
    expect((await accept(declined.id)).json().code).toBe("INVITATION_CLOSED");

    const revoked = await invited(app, admin, org.id, employee);
    await send(app, "POST", `/api/organizations/${org.id}/invitations/${revoked.id}/revoke`, admin);
    const res = await accept(revoked.id);
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe("INVITATION_CLOSED");
  });

  it("adds the signer role to an admin who accepts for their own wallet", async () => {
    const { harness, app, admin, org } = await withOrganization();
    await using _ = harness;
    const inv = await invited(app, admin, org.id, {
      chain: "ethereum",
      address: ethAddressOf(ADMIN),
      roles: signerOnly,
    });
    const res = await send(app, "POST", `/api/invitations/${inv.id}/accept`, admin, {
      proof: { chain: "ethereum", signature: ethereumWalletSign(ADMIN, inv.acceptMessage) },
    });
    expect((res.json() as Member).roles).toEqual({
      isAdmin: true,
      isSigner: true,
      isEmployee: false,
    });
    const members = (await send(app, "GET", `/api/organizations/${org.id}/members`, admin)).json();
    expect(members).toHaveLength(1);
  });
});

describe("editing pending invitations", () => {
  it("replaces the link and only accepts the updated roles", async () => {
    const { harness, app, admin, org } = await withOrganization();
    await using _ = harness;
    const original = await invited(app, admin, org.id, {
      chain: "ethereum",
      address: ethAddressOf(SIGNER),
      roles: signerOnly,
    });
    const url = `/api/organizations/${org.id}/invitations/${original.id}`;
    const body = {
      chain: "ethereum",
      address: original.address,
      displayName: "New admin",
      roles: { ...signerOnly, isAdmin: true },
    };
    const edited = await send(app, "PATCH", url, admin, body);
    expect(edited.statusCode, edited.body).toBe(200);
    const replacement = edited.json() as Invitation;
    expect(replacement.id).not.toBe(original.id);
    expect(replacement.acceptMessage).not.toBe(original.acceptMessage);
    expect(replacement.roles.isAdmin).toBe(true);
    expect((await send(app, "GET", `/api/invitations/${original.id}`)).json().status).toBe(
      "revoked",
    );
    const cookie = await signInEthereum(app, SIGNER);
    expect(
      (await send(app, "POST", `/api/invitations/${original.id}/accept`, cookie, {})).json().code,
    ).toBe("INVITATION_CLOSED");
    const accepted = await send(app, "POST", `/api/invitations/${replacement.id}/accept`, cookie, {
      proof: {
        chain: "ethereum",
        signature: ethereumWalletSign(SIGNER, replacement.acceptMessage),
      },
    });
    expect(accepted.statusCode, accepted.body).toBe(200);
    expect(accepted.json()).toMatchObject({
      roles: { isAdmin: true, isSigner: true },
      displayName: "New admin",
    });
    expect(
      (
        await send(
          app,
          "PATCH",
          `/api/organizations/${org.id}/invitations/${replacement.id}`,
          admin,
          body,
        )
      ).json().code,
    ).toBe("INVITATION_CLOSED");
  });

  it("keeps the original pending if a replacement conflicts, and enforces admin access", async () => {
    const { harness, app, admin, org } = await withOrganization();
    await using _ = harness;
    const original = await invited(app, admin, org.id, {
      chain: "ethereum",
      address: ethAddressOf(SIGNER),
      roles: signerOnly,
    });
    const other = await invited(app, admin, org.id, {
      chain: "ethereum",
      address: ethAddressOf(STRANGER),
      roles: signerOnly,
    });
    const url = `/api/organizations/${org.id}/invitations/${original.id}`;
    const body = {
      chain: "ethereum",
      address: other.address,
      displayName: "Conflict",
      roles: signerOnly,
    };
    expect((await send(app, "PATCH", url, admin, body)).json().code).toBe("ALREADY_INVITED");
    expect((await send(app, "GET", `/api/invitations/${original.id}`)).json().status).toBe(
      "pending",
    );
    const cookie = await signInEthereum(app, SIGNER);
    await send(app, "POST", `/api/invitations/${original.id}/accept`, cookie, {
      proof: { chain: "ethereum", signature: ethereumWalletSign(SIGNER, original.acceptMessage) },
    });
    expect((await send(app, "PATCH", url, cookie, body)).json().code).toBe("NOT_AN_ADMIN");
    const otherOrg = await createOrganization(app, admin, "Other");
    expect(
      (
        await send(
          app,
          "PATCH",
          `/api/organizations/${otherOrg.id}/invitations/${other.id}`,
          admin,
          body,
        )
      ).json().code,
    ).toBe("INVITATION_CLOSED");
  });

  it("cannot both accept and replace the same invitation", async () => {
    const { harness, app, admin, org } = await withOrganization();
    await using _ = harness;
    const original = await invited(app, admin, org.id, {
      chain: "ethereum",
      address: ethAddressOf(SIGNER),
      roles: signerOnly,
    });
    const cookie = await signInEthereum(app, SIGNER);
    const results = await Promise.all([
      send(app, "PATCH", `/api/organizations/${org.id}/invitations/${original.id}`, admin, {
        chain: original.chain,
        address: original.address,
        roles: { ...signerOnly, isAdmin: true },
        displayName: "Admin",
      }),
      send(app, "POST", `/api/invitations/${original.id}/accept`, cookie, {
        proof: { chain: "ethereum", signature: ethereumWalletSign(SIGNER, original.acceptMessage) },
      }),
    ]);
    expect(results.map((result) => result.statusCode).sort()).toEqual([200, 409]);
    expect(results.find((result) => result.statusCode === 409)?.json().code).toBe(
      "INVITATION_CLOSED",
    );
  });
});

describe("the share link", () => {
  it("shows the invitation without a session, and nothing about pay", async () => {
    const { harness, app, admin, org } = await withOrganization();
    await using _ = harness;
    const inv = await invited(app, admin, org.id, {
      chain: "cardano",
      address: alice.address,
      roles: employeeOnly,
      salary: SALARY,
    });
    const res = await send(app, "GET", `/api/invitations/${inv.id}`);
    expect(res.statusCode).toBe(200);
    const preview = res.json() as InvitationPreview;
    expect(preview).toMatchObject({
      organizationName: "Acme",
      status: "pending",
      roles: employeeOnly,
    });
    expect(preview).not.toHaveProperty("salary");

    const unknown = await send(app, "GET", `/api/invitations/${crypto.randomUUID()}`);
    expect(unknown.statusCode).toBe(404);
  });
});

describe("members", () => {
  it("adds and edits a Cardano admin's salary without another invitation", async () => {
    await using harness = await testApp();
    const { app } = harness;
    const admin = await signInCardano(app, alice);
    const created = await send(app, "POST", "/api/organizations", admin, {
      name: "Cardano team",
      displayName: "Alice",
      signerWallet: { chain: "cardano", key: alice.keyHash },
    });
    expect(created.statusCode, created.body).toBe(200);
    const org = created.json() as OrganizationSummary;
    const [member] = (
      await send(app, "GET", `/api/organizations/${org.id}/members`, admin)
    ).json() as Member[];
    if (!member) throw new Error("missing admin");
    expect(member.roles.isEmployee).toBe(false);
    expect(member.payoutAddress).toBeNull();
    const url = `/api/organizations/${org.id}/members/${member.id}`;
    const res = await send(app, "PATCH", url, admin, {
      roles: { ...member.roles, isEmployee: true },
      salary: SALARY,
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({
      roles: { isAdmin: true, isSigner: true, isEmployee: true },
      payoutAddress: alice.address,
      salary: SALARY,
    });
    const nextSalary = { unit: "lovelace", quantity: "3500000000" };
    const edited = await send(app, "PATCH", url, admin, { salary: nextSalary });
    expect(edited.statusCode, edited.body).toBe(200);
    expect(edited.json()).toMatchObject({
      roles: { isAdmin: true, isSigner: true, isEmployee: true },
      payoutAddress: alice.address,
      salary: nextSalary,
    });
    expect(
      (await send(app, "GET", `/api/organizations/${org.id}/invitations`, admin)).json(),
    ).toEqual([]);
  });

  it("edits a member's profile and roles while retaining verified wallets", async () => {
    const { harness, app, admin, org } = await withOrganization();
    await using _ = harness;
    const invitation = await invited(app, admin, org.id, {
      chain: "cardano",
      address: alice.address,
      roles: { isSigner: true, isEmployee: true },
      salary: SALARY,
    });
    const employee = await signInCardano(app, alice);
    const accepted = await send(app, "POST", `/api/invitations/${invitation.id}/accept`, employee, {
      proof: { chain: "cardano", ...(await alice.signData(invitation.acceptMessage)) },
    });
    expect(accepted.statusCode, accepted.body).toBe(200);
    const member = accepted.json() as Member;
    const url = `/api/organizations/${org.id}/members/${member.id}`;
    const profile = await send(app, "PATCH", url, admin, {
      displayName: " Alice ",
      twitter: "alice",
      discord: null,
    });
    expect(profile.statusCode, profile.body).toBe(200);
    expect(profile.json()).toMatchObject({
      displayName: "Alice",
      twitter: "alice",
      salary: SALARY,
      roles: member.roles,
    });

    const promoted = await send(app, "PATCH", url, admin, {
      roles: { isAdmin: true, isSigner: true, isEmployee: false },
    });
    expect(promoted.statusCode, promoted.body).toBe(200);
    expect(promoted.json()).toMatchObject({
      roles: { isAdmin: true, isSigner: true, isEmployee: false },
      salary: null,
      signer: member.signer,
      payoutAddress: alice.address,
    });
    const summary = await send(app, "GET", `/api/organizations/${org.id}`, employee);
    expect(summary.json().roles.isAdmin).toBe(true);

    const restored = await send(app, "PATCH", url, admin, {
      roles: { isAdmin: false, isSigner: false, isEmployee: true },
      salary: SALARY,
    });
    expect(restored.statusCode, restored.body).toBe(200);
    expect(restored.json()).toMatchObject({
      roles: { isAdmin: false, isSigner: false, isEmployee: true },
      salary: SALARY,
      signer: member.signer,
    });
    expect(
      (await send(app, "PATCH", url, employee, { displayName: "Forbidden" })).json().code,
    ).toBe("NOT_AN_ADMIN");
    expect((await send(app, "PATCH", url, admin, { payoutAddress: bob.address })).statusCode).toBe(
      400,
    );
    expect(
      (
        await send(app, "PATCH", url, admin, {
          roles: { ...member.roles, payoutAddress: bob.address },
        })
      ).statusCode,
    ).toBe(400);
    const otherOrg = await createOrganization(app, admin, "Other");
    expect(
      (
        await send(app, "PATCH", `/api/organizations/${otherOrg.id}/members/${member.id}`, admin, {
          displayName: "Forbidden",
        })
      ).json().code,
    ).toBe("MEMBER_NOT_FOUND");
  });

  it("requires invitation acceptance for new signing and payroll wallets", async () => {
    const { harness, app, admin, org } = await withOrganization();
    await using _ = harness;
    const invitation = await invited(app, admin, org.id, {
      chain: "cardano",
      address: alice.address,
      roles: employeeOnly,
      salary: SALARY,
    });
    const employee = await signInCardano(app, alice);
    const member = (
      await send(app, "POST", `/api/invitations/${invitation.id}/accept`, employee, {})
    ).json() as Member;
    const patch = (roles: object) =>
      send(app, "PATCH", `/api/organizations/${org.id}/members/${member.id}`, admin, { roles });
    expect((await patch({ isAdmin: false, isSigner: true, isEmployee: true })).json().code).toBe(
      "SIGNER_INVITATION_REQUIRED",
    );
    expect((await patch({ isAdmin: true, isSigner: false, isEmployee: true })).json().code).toBe(
      "ADMIN_MUST_SIGN",
    );
    expect((await patch({ isAdmin: false, isSigner: false, isEmployee: false })).json().code).toBe(
      "ROLE_REQUIRED",
    );
    const team = (
      await send(app, "GET", `/api/organizations/${org.id}/members`, admin)
    ).json() as Member[];
    const owner = team.find((one) => one.roles.isAdmin);
    if (!owner) throw new Error("missing admin");
    const url = `/api/organizations/${org.id}/members/${owner.id}`;
    expect(
      (await send(app, "PATCH", url, admin, { roles: { ...owner.roles, isEmployee: true } })).json()
        .code,
    ).toBe("EMPLOYEE_INVITATION_REQUIRED");
    expect(
      (await send(app, "PATCH", url, admin, { roles: { ...owner.roles, isAdmin: false } })).json()
        .code,
    ).toBe("LAST_ADMIN");
    expect((await send(app, "PATCH", url, admin, {})).statusCode).toBe(400);
  });

  it("keeps an admin when two admins demote themselves concurrently", async () => {
    const { harness, app, admin, org } = await withOrganization();
    await using _ = harness;
    const invitation = await invited(app, admin, org.id, {
      chain: "ethereum",
      address: ethAddressOf(SIGNER),
      roles: { ...signerOnly, isAdmin: true },
    });
    const signer = await signInEthereum(app, SIGNER);
    const accepted = await send(app, "POST", `/api/invitations/${invitation.id}/accept`, signer, {
      proof: { chain: "ethereum", signature: ethereumWalletSign(SIGNER, invitation.acceptMessage) },
    });
    expect(accepted.statusCode, accepted.body).toBe(200);
    const second = accepted.json() as Member;
    const team = (
      await send(app, "GET", `/api/organizations/${org.id}/members`, admin)
    ).json() as Member[];
    const first = team.find((one) => one.id !== second.id);
    if (!first) throw new Error("missing first admin");
    const results = await Promise.all(
      [
        [first.id, admin],
        [second.id, signer],
      ].map(([id, cookie]) =>
        send(app, "PATCH", `/api/organizations/${org.id}/members/${id}`, cookie, {
          roles: { isAdmin: false, isSigner: true, isEmployee: false },
        }),
      ),
    );
    expect(results.map((result) => result.statusCode).sort()).toEqual([200, 409]);
    expect(results.find((result) => result.statusCode === 409)?.json().code).toBe("LAST_ADMIN");
    const updated = (
      await send(app, "GET", `/api/organizations/${org.id}/members`, admin)
    ).json() as Member[];
    expect(updated.filter((one) => one.roles.isAdmin)).toHaveLength(1);
  });

  it("show a salary to the admins and to the member it concerns only", async () => {
    const { harness, app, admin, org } = await withOrganization();
    await using _ = harness;
    const employeeInv = await invited(app, admin, org.id, {
      chain: "cardano",
      address: alice.address,
      roles: employeeOnly,
      salary: SALARY,
    });
    const employee = await signInCardano(app, alice);
    await send(app, "POST", `/api/invitations/${employeeInv.id}/accept`, employee, {});

    const signerInv = await invited(app, admin, org.id, {
      chain: "ethereum",
      address: ethAddressOf(SIGNER),
      roles: signerOnly,
    });
    const signer = await signInEthereum(app, SIGNER);
    await send(app, "POST", `/api/invitations/${signerInv.id}/accept`, signer, {
      proof: { chain: "ethereum", signature: ethereumWalletSign(SIGNER, signerInv.acceptMessage) },
    });

    const salaryAsSeenBy = async (cookie: string) => {
      const members = (
        await send(app, "GET", `/api/organizations/${org.id}/members`, cookie)
      ).json() as Member[];
      return members.find((m) => m.roles.isEmployee)?.salary;
    };
    expect(await salaryAsSeenBy(admin)).toEqual(SALARY);
    expect(await salaryAsSeenBy(employee)).toEqual(SALARY);
    expect(await salaryAsSeenBy(signer)).toBeNull();
  });
});
