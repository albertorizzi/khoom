"use client";

import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { gooeyToast } from "@/components/ui/goey-toaster";
import { errorMessage } from "@/lib/errors";

/**
 * The cache and everything that happens to every call: how a failure is shown, what is retried,
 * how long data stays fresh. A single endpoint never sets these; it only opts out with
 * `meta: { silent: true }` when it shows its own error.
 */
export function QueryProvider({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => {
    const report = (error: unknown, silent: boolean | undefined) => {
      if (!silent) gooeyToast.error(errorMessage(error));
    };

    return new QueryClient({
      queryCache: new QueryCache({
        // Only a failed background refetch toasts: on first load the page shows the error in place.
        onError: (error, query) =>
          report(error, query.meta?.silent || query.state.data === undefined),
      }),
      mutationCache: new MutationCache({
        onError: (error, _variables, _context, mutation) => report(error, mutation.meta?.silent),
      }),
      defaultOptions: {
        queries: {
          staleTime: 30_000,
          refetchOnWindowFocus: false,
          // One more try only when nothing answered or the API is temporarily down.
          retry: (failureCount, error) => failureCount < 1 && error.transient,
        },
        mutations: {
          // Never on their own: a treasury spend or a signature sent twice is not harmless.
          retry: false,
        },
      },
    });
  });

  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}
