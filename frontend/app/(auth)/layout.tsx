import type { ReactNode } from "react";
import { SessionGate } from "@/components/auth/SessionGate";

export default function AuthLayout({ children }: { children: ReactNode }) {
  // Someone already signed in has nothing to do here.
  return (
    <SessionGate needs="out" redirectTo="/dashboard">
      <div className="flex flex-1 flex-col">{children}</div>
    </SessionGate>
  );
}
