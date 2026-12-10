import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useWalletStore, type WalletEntry } from "@/lib/wallets";
import { client } from "@/network/client";
import { queries } from "@/network/queries";

/**
 * The whole sign-in sequence, in the order the backend expects it: connect the wallet, ask
 * for the challenge, sign that exact text, send the proof. Phases that cannot be reordered
 * are one mutation, so a half-done sign-in leaves nothing behind.
 */
async function proveWallet(entry: WalletEntry) {
  const wallet = await useWalletStore.getState().connect(entry);
  const { challengeId, message } = await client.auth.challenge({
    chain: wallet.entry.chain,
    address: wallet.address,
  });
  const proof = await wallet.signMessage(message);
  return { challengeId, proof };
}

/**
 * The session, read from the API at every mount: the cookie is the source of truth, so a
 * reload needs nothing persisted. `null` means signed out — not an error.
 */
export const useSession = () => useQuery(queries.auth.me());

export function useSignIn() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (entry: WalletEntry) => {
      const { challengeId, proof } = await proveWallet(entry);
      return client.auth.verify(challengeId, proof);
    },
    onSuccess: (user) => {
      queryClient.setQueryData(queries.auth.me().queryKey, user);
      return queryClient.invalidateQueries({ queryKey: queries.auth.all });
    },
  });
}

/** A second wallet for the user already signed in (MetaMask to approve, Eternl to be paid). */
export function useLinkWallet() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (entry: WalletEntry) => {
      const { challengeId, proof } = await proveWallet(entry);
      return client.auth.link(challengeId, proof);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queries.auth.all }),
  });
}

export function useSignOut() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => client.auth.logout(),
    onSuccess: () => {
      // Nothing of the signed-in user stays behind, the remembered wallet included.
      useWalletStore.getState().disconnect();
      queryClient.clear();
    },
  });
}
