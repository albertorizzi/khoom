import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { recallOrganization } from "@/lib/active-org";
import { returnPathFrom } from "@/lib/return-to";
import { type SignedProof, useWalletStore, type WalletEntry } from "@/lib/wallets";
import { client } from "@/network/client";
import { queries } from "@/network/queries";

/**
 * Where a sign-in is: the three steps wait on something outside the page (the extension, the
 * user, the API), so the screen says which one, rather than showing one long spinner.
 */
export type SignInPhase = "connecting" | "signing" | "verifying";

export const SIGN_IN_MESSAGE: Record<SignInPhase, (wallet: string) => string> = {
  connecting: (wallet) => `Open ${wallet} and allow Khoom to see your address.`,
  signing: (wallet) => `Sign the message in ${wallet}. It authorises nothing and costs no fee.`,
  verifying: () => "Checking your signature…",
};

/**
 * The session, read from the API at every mount: the cookie is the source of truth, so a
 * reload needs nothing persisted. `null` means signed out — not an error.
 */
export const useSession = () => useQuery(queries.auth.me());

/** The sign-in sequence, in the only order the backend accepts, as one mutation. */
function useProveWallet(prove: (challengeId: string, proof: SignedProof) => Promise<unknown>) {
  const [phase, setPhase] = useState<SignInPhase | null>(null);
  const [entry, setEntry] = useState<WalletEntry | null>(null);

  const mutation = useMutation({
    mutationFn: async (chosen: WalletEntry) => {
      setEntry(chosen);
      setPhase("connecting");
      const wallet = await useWalletStore.getState().connect(chosen);

      const { challengeId, message } = await client.auth.challenge({
        chain: wallet.entry.chain,
        address: wallet.address,
      });

      setPhase("signing");
      const proof = await wallet.signMessage(message);

      setPhase("verifying");
      return prove(challengeId, proof);
    },
    onSettled: () => setPhase(null),
  });

  return { ...mutation, phase, entry };
}

/**
 * Signs in and goes back to the page that sent the user here, if any; else where they left
 * off: the organization they were last in, or the
 * personal home. `/dashboard` is a real destination and not a fallback — someone with no
 * organization, a reward recipient for instance, lives there (PRD R7).
 */
export function useSignIn() {
  const queryClient = useQueryClient();
  const router = useRouter();

  return useProveWallet(async (challengeId, proof) => {
    const user = await client.auth.verify(challengeId, proof);
    queryClient.setQueryData(queries.auth.me().queryKey, user);
    await queryClient.invalidateQueries({ queryKey: queries.auth.all });
    // A link opened while signed out (`/login?next=…`) comes first.
    const back = returnPathFrom(window.location.search);
    const remembered = recallOrganization();
    router.replace(back ?? (remembered ? `/o/${remembered}` : "/dashboard"));
    return user;
  });
}

/** A second wallet for the user already signed in (MetaMask to approve, Eternl to be paid). */
export function useLinkWallet() {
  const queryClient = useQueryClient();
  return useProveWallet(async (challengeId, proof) => {
    const user = await client.auth.link(challengeId, proof);
    await queryClient.invalidateQueries({ queryKey: queries.auth.all });
    return user;
  });
}

export function useSignOut() {
  const queryClient = useQueryClient();
  const router = useRouter();

  return useMutation({
    mutationFn: () => client.auth.logout(),
    onSuccess: () => {
      // The session is set to "signed out" rather than cleared: an active query whose cache
      // entry is removed keeps the data it already had, and the guard would not react.
      queryClient.setQueryData(queries.auth.me().queryKey, null);
      queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== "auth" });
      // Nothing of the signed-in user stays behind, the remembered wallet included.
      useWalletStore.getState().disconnect();
      router.replace("/login");
    },
  });
}
