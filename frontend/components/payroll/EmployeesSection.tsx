"use client";

// The Payroll page's Employees (docs/PAYROLL-PLAN.md §7.1): who is paid, where, and how much
// per month, with "Edit salary". Invitations stay on the Members page: an employee is invited
// by the Cardano address they are paid at, and proves it by accepting.

import type { Member } from "@khoom/model";
import { Pencil, UserPlus, Users } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { EditSalaryDialog } from "@/components/payroll/EditSalaryDialog";
import { CopyButton } from "@/components/treasury/TreasuryAddress";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Section, SectionHeader, SectionPanel } from "@/components/ui/section";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAssetFormat } from "@/hooks/api/use-assets-api";
import { salaryOptions } from "@/lib/assets";
import { errorMessage } from "@/lib/errors";
import { shortAddress } from "@/lib/format";
import { employeesOf, salaryAssets } from "@/lib/payroll";

export function EmployeesSection({
  organizationId,
  members,
  isPending,
  error,
}: {
  organizationId: string;
  members: readonly Member[] | undefined;
  isPending: boolean;
  error: unknown;
}) {
  const [editing, setEditing] = useState<Member | null>(null);
  const employees = employeesOf(members ?? []);
  const assetAmount = useAssetFormat(employees.map((one) => one.salary?.unit)).amount;
  const membersHref = `/o/${organizationId}/members`;

  return (
    <Section>
      <SectionHeader
        icon={Users}
        title="Employees"
        count={isPending || error ? undefined : `${employees.length}`}
        description="Each is paid at the address they proved when they accepted. A new salary applies from the next run."
        action={
          employees.length > 0 ? (
            <Button variant="ghost" size="sm" asChild>
              <Link href={membersHref}>
                <UserPlus data-icon="inline-start" aria-hidden="true" />
                Invite
              </Link>
            </Button>
          ) : null
        }
      />
      <SectionPanel divided={false}>
        {isPending ? (
          <div className="space-y-3 p-4">
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-4/5" />
          </div>
        ) : error ? (
          <p role="alert" className="px-3.5 py-6 text-center text-sm text-pretty text-destructive">
            Could not read the members. {errorMessage(error)}
          </p>
        ) : employees.length === 0 ? (
          <Empty className="p-6">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Users aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>No employees yet</EmptyTitle>
              <EmptyDescription>
                Invite them from the Members page, with the Cardano address they are paid at and
                their salary. They show here once they accept.
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button asChild>
                <Link href={membersHref}>
                  <UserPlus data-icon="inline-start" aria-hidden="true" />
                  Invite an employee
                </Link>
              </Button>
            </EmptyContent>
          </Empty>
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="border-border/60 hover:bg-transparent">
                <TableHead>Employee</TableHead>
                <TableHead>Payout address</TableHead>
                <TableHead className="text-right">Salary</TableHead>
                <TableHead className="w-0">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {employees.map((employee) => (
                <TableRow key={employee.id} className="border-border/60">
                  <TableCell className="py-2.5 font-medium">{employee.displayName}</TableCell>
                  <TableCell>
                    {employee.payoutAddress ? (
                      <span className="flex items-center gap-1.5">
                        <span
                          className="font-mono text-xs text-muted-foreground"
                          title={employee.payoutAddress}
                        >
                          {shortAddress(employee.payoutAddress, 12, 6)}
                        </span>
                        <CopyButton
                          value={employee.payoutAddress}
                          label={`${employee.displayName}'s payout address`}
                          className="size-7"
                        />
                      </span>
                    ) : (
                      <span className="text-xs text-muted-foreground">Not set yet</span>
                    )}
                  </TableCell>
                  <TableCell className="text-right text-sm tabular-nums">
                    {employee.salary ? (
                      <>
                        {assetAmount(employee.salary)}
                        <span className="text-xs text-muted-foreground"> / month</span>
                      </>
                    ) : (
                      <span className="text-xs text-muted-foreground">No salary</span>
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button variant="ghost" size="sm" onClick={() => setEditing(employee)}>
                      <Pencil data-icon="inline-start" aria-hidden="true" />
                      Edit salary
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </SectionPanel>

      <EditSalaryDialog
        organizationId={organizationId}
        member={editing}
        units={[...new Set([...salaryOptions(), ...salaryAssets(members ?? [])])]}
        onClose={() => setEditing(null)}
      />
    </Section>
  );
}
