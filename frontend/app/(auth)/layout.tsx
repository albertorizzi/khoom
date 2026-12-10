import type { ReactNode } from "react";

/** The guard is in the page, so this layout always renders `{children}` (see PrivateLayout). */
export default function AuthLayout({ children }: { children: ReactNode }) {
  return <div className="flex flex-1 flex-col">{children}</div>;
}
