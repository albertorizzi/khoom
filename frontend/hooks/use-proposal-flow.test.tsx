import type { PreviewTransaction } from "@khoom/model";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { type ProposalFlow, useProposalFlow } from "./use-proposal-flow";

const mocks = vi.hoisted(() => ({ mutate: vi.fn(), reset: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@/hooks/api/use-transactions-api", () => ({
  useTransactionPreview: () => ({ mutate: mocks.mutate }),
  useCreateTransaction: () => ({ reset: mocks.reset }),
}));

function Harness({ onReady }: { onReady: (flow: ProposalFlow) => void }) {
  onReady(useProposalFlow({ organizationId: "org", accountId: "account" }));
  return null;
}

function mountFlow() {
  const flows: ProposalFlow[] = [];
  renderToString(createElement(Harness, { onReady: (flow) => flows.push(flow) }));
  const flow = flows[0];
  if (!flow) throw new Error("Proposal flow did not render");
  return flow;
}

const payment: PreviewTransaction = {
  kind: "spend",
  approvalMode: "selected",
  approverMemberIds: ["proposer", "chosen-signer"],
  request: {
    recipient: "addr_test1recipient",
    assets: [{ unit: "lovelace", quantity: "1000000" }],
  },
};

beforeEach(() => vi.clearAllMocks());

describe("reviewing a payment", () => {
  it("sends the approvers chosen in the payment form to the preview", () => {
    mountFlow().review(payment);
    expect(mocks.mutate).toHaveBeenCalledWith(payment, expect.any(Object));
    expect(mocks.mutate.mock.calls[0]?.[0].approverMemberIds).toEqual([
      "proposer",
      "chosen-signer",
    ]);
  });

  it("keeps open approval without an explicit group", () => {
    const open = { ...payment, approvalMode: "open", approverMemberIds: undefined } as const;
    mountFlow().review(open);
    expect(mocks.mutate).toHaveBeenCalledWith(open, expect.any(Object));
  });
});
