"use client";

// Who may see a route. The backend is the only authority: this reads the session once
// (`/api/auth/me`) and waits for the answer instead of guessing from the cookie, so a
// signed-in user who reloads a private page is never bounced to the login screen.
//
// While the answer is on its way the page shows a skeleton, not a redirect: a redirect would
// lose the page the user asked for. A signed-out visitor sent to the login page takes that page
// along (`?next=`), and the login page sends a signed-in user back to it.

import { useRouter } from "next/navigation";
import { type ReactNode, useEffect } from "react";
import { SessionWalletNotice } from "@/components/auth/SessionWalletNotice";
import { Skeleton } from "@/components/ui/skeleton";
import { useSession } from "@/hooks/api/use-auth-api";
import { errorMessage } from "@/lib/errors";
import { loginHref, returnPathFrom } from "@/lib/return-to";

function Loading() {
  return (
    <div className="flex flex-1 flex-col gap-4 p-6" aria-busy="true" aria-live="polite">
      <Skeleton className="h-10 w-48" />
      <Skeleton className="h-32 w-full" />
      <span className="sr-only">Checking your session…</span>
    </div>
  );
}

export function SessionGate({
  children,
  /** `in`: only for a signed-in user. `out`: only for a signed-out one (the login screen). */
  needs,
  redirectTo,
}: {
  children: ReactNode;
  needs: "in" | "out";
  redirectTo: string;
}) {
  const router = useRouter();
  const { data: session, isPending, isError, error } = useSession();
  const allowed = needs === "in" ? session != null : session == null;

  useEffect(() => {
    if (isPending || isError || allowed) return;
    const { pathname, search, hash } = window.location;
    if (needs === "in" && redirectTo === "/login")
      router.replace(loginHref(`${pathname}${search}${hash}`));
    else if (needs === "out") router.replace(returnPathFrom(search) ?? redirectTo);
    else router.replace(redirectTo);
  }, [allowed, isError, isPending, needs, redirectTo, router]);

  // The API could not be reached: say so, rather than treating it as "signed out".
  if (isError) {
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        <p className="max-w-sm text-pretty text-center text-sm text-muted-foreground">
          {errorMessage(error)}
        </p>
      </div>
    );
  }
  if (isPending || !allowed) return <Loading />;
  return (
    <>
      {needs === "in" && session ? <SessionWalletNotice session={session} /> : null}
      {children}
    </>
  );
}
