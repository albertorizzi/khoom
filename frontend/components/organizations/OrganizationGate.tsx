"use client";

// One organization, resolved once for everything under it. Two layouts use it: the shell's
// (`app/(private)/(shell)/o/[orgId]/layout.tsx`, with the sidebar) and the full-page flows'
// (`app/(private)/(focus)/o/[orgId]/layout.tsx`, without), so the rules below are written once.
//
// The id is in the URL on purpose: every API route is `/api/organizations/:id/…`, so the dApp
// mirrors it, two tabs can sit in two organizations, and "open this and sign" is a link you
// can send a co-signer — which is how the three of us co-sign one treasury.
//
// It is also where a stranger's id arrives. The API answers 403 `NOT_A_MEMBER` whether or not
// the organization exists, so an id tells an outsider nothing; this layout turns that into a
// sentence and forgets the remembered organization, rather than letting every child page fail
// on its own.

import { Building2 } from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import { type ReactNode, Suspense, useEffect } from "react";
import { SessionGate } from "@/components/auth/SessionGate";
import { ActiveOrganizationProvider } from "@/components/organizations/ActiveOrganization";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { useOrganization } from "@/hooks/api/use-organizations-api";
import { forgetOrganization, rememberOrganization } from "@/lib/active-org";
import { errorMessage } from "@/lib/errors";
import { ApiRequestError } from "@/network/errors";

export function OrganizationGate({
  children,
  fallback = <Opening />,
}: {
  children: ReactNode;
  /** What shows while the URL and the organization are not known yet: the same shape as the page. */
  fallback?: ReactNode;
}) {
  // `Resolve` reads the organization id from the URL (`useParams`), which has no value while
  // Next prerenders the static shell (`blocking-prerender-client-hook.md`). The fallback is
  // the same skeleton `Resolve` shows while the API answers, so the two are one wait to the
  // user rather than two.
  return (
    <SessionGate needs="in" redirectTo="/login">
      <Suspense fallback={fallback}>
        <Resolve fallback={fallback}>{children}</Resolve>
      </Suspense>
    </SessionGate>
  );
}

function Opening() {
  return (
    <div className="flex flex-1 flex-col gap-4 py-6" aria-busy="true" aria-live="polite">
      <Skeleton className="h-10 w-56" />
      <Skeleton className="h-32 w-full" />
      <span className="sr-only">Opening the organization…</span>
    </div>
  );
}

function Resolve({ children, fallback }: { children: ReactNode; fallback: ReactNode }) {
  const { orgId } = useParams<{ orgId: string }>();
  const { data: organization, isPending, error } = useOrganization(orgId);

  // Remembered only once it resolved: a dead id must not become the place we land next time.
  useEffect(() => {
    if (organization) rememberOrganization(organization.id);
  }, [organization]);

  if (isPending) return fallback;

  if (error || !organization) {
    const forbidden = error instanceof ApiRequestError && error.statusCode === 403;
    return <Unreachable forbidden={forbidden} message={errorMessage(error)} />;
  }

  return (
    <ActiveOrganizationProvider organization={organization}>{children}</ActiveOrganizationProvider>
  );
}

function Unreachable({ forbidden, message }: { forbidden: boolean; message: string }) {
  const router = useRouter();

  useEffect(() => {
    // A remembered organization the user can no longer open would bounce them here on every
    // sign-in: forget it, and let them pick again.
    if (forbidden) forgetOrganization();
  }, [forbidden]);

  return (
    <div className="flex flex-1 items-center justify-center py-10">
      <Empty className="max-w-md">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Building2 aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle>{forbidden ? "Not your organization" : "Could not open it"}</EmptyTitle>
          <EmptyDescription>
            {forbidden
              ? "This link is for an organization you are not a member of. If someone meant to add you, they send an invitation link instead — an invitation belongs to a wallet, not to an account."
              : message}
          </EmptyDescription>
        </EmptyHeader>
        <Button variant="outline" size="sm" onClick={() => router.replace("/dashboard")}>
          Back to your Khoom
        </Button>
      </Empty>
    </div>
  );
}
