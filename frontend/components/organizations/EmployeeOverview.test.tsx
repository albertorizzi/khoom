import type { MyClaim } from "@khoom/model";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EmployeeOverview } from "./EmployeeOverview";

const mocks = vi.hoisted(() => ({ claims: [] as MyClaim[] }));
vi.mock("@/hooks/api/use-claims-api", () => ({
  useMyClaims: () => ({ data: mocks.claims, isPending: false, isError: false }),
}));
vi.mock("@/hooks/api/use-assets-api", () => ({
  useAssetFormat: () => ({ amount: ({ quantity }: { quantity: string }) => `${quantity} ADA` }),
}));

const salary: MyClaim = {
  payrollId: "payroll#0",
  source: "salary",
  dropId: null,
  organization: { id: "org", name: "Team" },
  label: null,
  payday: "2026-12-15",
  claimAfter: "2026-12-15T00:00:00.000Z",
  unit: "lovelace",
  amount: "100",
  address: "addr_test1employee",
  state: "claimable",
  claimTransactionId: null,
  txHash: null,
};

beforeEach(() => {
  mocks.claims = [];
});

describe("employee organization overview", () => {
  it("shows a useful empty state and salary link before the first payroll", () => {
    const html = renderToStaticMarkup(createElement(EmployeeOverview, { organizationId: "org" }));
    expect(html).toContain("Your payroll starts here");
    expect(html).toContain('href="/o/org/salary"');
    expect(html).toContain("Meet your team");
  });

  it("counts only this organization’s salaries, excluding rewards and other teams", () => {
    mocks.claims = [
      salary,
      { ...salary, source: "reward" },
      { ...salary, organization: { id: "other", name: "Other" } },
    ];
    const html = renderToStaticMarkup(createElement(EmployeeOverview, { organizationId: "org" }));
    expect(html).toContain("1 payment ready to claim");
    expect(html).not.toContain("3 payments ready to claim");
  });

  it("shows funded upcoming paydays and keeps in-flight claims out of ready payments", () => {
    mocks.claims = [
      { ...salary, state: "in_flight" },
      { ...salary, payrollId: "next#0", state: "upcoming" },
    ];
    const html = renderToStaticMarkup(createElement(EmployeeOverview, { organizationId: "org" }));
    expect(html).toContain("Salary claim in progress");
    expect(html).toContain("Upcoming paydays");
    expect(html).toContain("100 ADA");
    expect(html).not.toContain("payment ready to claim");
  });
});
