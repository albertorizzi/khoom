import { SessionGate } from "@/components/auth/SessionGate";
import { NotFound } from "@/components/feedback/NotFound";

export function PrivateNotFound() {
  return (
    <SessionGate needs="in" redirectTo="/login">
      <NotFound area="private" />
    </SessionGate>
  );
}
