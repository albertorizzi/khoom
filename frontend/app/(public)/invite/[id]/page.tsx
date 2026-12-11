"use client";

// The share link. Public, because an admin pastes it into a chat and the person who opens it
// may never have seen Khoom.
//
// It is not a capability: anyone may open it, only the invited wallet can take it. That makes
// four states, and the fourth is the one that decides whether this flow is usable at all —
// signed in with the *wrong* wallet. An invitation belongs to a wallet, and on Cardano it
// matches any address of the same payment key hash, which the browser cannot derive. So the
// authority on "is this mine?" is whether the API lists it in `GET /api/invitations`, never a
// comparison here; when it does not, the page offers the two real ways out: link that wallet,
// or sign in with it.

import type { Chain, InvitedRoles } from "@khoom/model";
import { ArrowLeft, Link2, MailQuestion, Wallet } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Suspense } from "react";
import { InvitationCard } from "@/components/invitations/InvitationCard";
import { KhoomLogo } from "@/components/logo/KhoomLogo";
import { RoleChips } from "@/components/organizations/RoleChips";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Surface } from "@/components/ui/surface";
import { ChainGlyph } from "@/components/wallets/ChainGlyph";
import { WalletPicker } from "@/components/wallets/WalletPicker";
import { SIGN_IN_MESSAGE, useLinkWallet, useSession, useSignIn } from "@/hooks/api/use-auth-api";
import { useInvitationPreview, useMyInvitation } from "@/hooks/api/use-invitations-api";
import { useWallets } from "@/hooks/use-wallets";
import { rememberOrganization } from "@/lib/active-org";
import { shortAddress } from "@/lib/format";
import { CHAIN_NAME, toWalletChain } from "@/network/api/chains";

const CLOSED_REASON: Record<string, string> = {
  accepted: "This invitation has already been accepted.",
  declined: "This invitation was declined.",
  revoked: "The organization withdrew this invitation.",
};

/**
 * The frame, which prerenders: the id comes from the URL (`useParams`), and a navigation hook
 * has no value while Next builds the static shell (`blocking-prerender-client-hook.md`), so
 * everything that needs it streams in behind a `<Suspense>`.
 */
export default function InvitePage() {
  return (
    <div className="container flex flex-1 flex-col items-center justify-center py-12">
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ type: "spring", stiffness: 260, damping: 30 }}
        className="w-full max-w-xl space-y-6"
      >
        <Link href="/" aria-label="Khoom home" className="mx-auto flex w-fit items-center">
          <KhoomLogo direction="horizontal" color="forest" height={24} alt="Khoom" />
        </Link>

        <Suspense fallback={<Reading />}>
          <Invitation />
        </Suspense>
      </motion.div>
    </div>
  );
}

function Reading() {
  return (
    <Surface className="space-y-3" aria-busy="true">
      <Skeleton className="h-5 w-40" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-24 w-full" />
    </Surface>
  );
}

function Invitation() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { data: session, isPending: loadingSession } = useSession();
  const { data: preview, isPending: loadingPreview } = useInvitationPreview(id);
  const { invitation, isPending: loadingMine } = useMyInvitation(id);

  const loading = loadingPreview || loadingSession || (session != null && loadingMine);

  return (
    <>
      {loading ? (
        <Reading />
      ) : !preview ? (
        <Closed
          title="No such invitation"
          description="This link does not match any invitation. Ask whoever sent it for a new one: a link is good for one invitation only."
        />
      ) : preview.status !== "pending" ? (
        <Closed
          title="Nothing to do here"
          description={CLOSED_REASON[preview.status] ?? "This invitation is closed."}
        />
      ) : !session ? (
        <SignInToAccept
          organizationName={preview.organizationName}
          chain={preview.chain}
          address={preview.address}
          roles={preview.roles}
        />
      ) : invitation ? (
        <InvitationCard
          invitation={invitation}
          onAccepted={(organizationId) => {
            rememberOrganization(organizationId);
            router.push(`/o/${organizationId}`);
          }}
        />
      ) : (
        <WrongWallet chain={preview.chain} address={preview.address} />
      )}

      <div className="flex justify-center">
        <Button variant="ghost" size="sm" asChild>
          <Link href={session ? "/dashboard" : "/"}>
            <ArrowLeft data-icon="inline-start" aria-hidden="true" />
            {session ? "Your Khoom" : "What is Khoom?"}
          </Link>
        </Button>
      </div>
    </>
  );
}

function Closed({ title, description }: { title: string; description: string }) {
  return (
    <Surface>
      <Empty className="p-6">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <MailQuestion aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle>{title}</EmptyTitle>
          <EmptyDescription>{description}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    </Surface>
  );
}

/** What the invitation is, before anyone has signed in: enough to recognise it, nothing more. */
function SignInToAccept({
  organizationName,
  chain,
  address,
  roles,
}: {
  organizationName: string;
  chain: Chain;
  address: string;
  roles: InvitedRoles;
}) {
  const wallets = useWallets();
  const signIn = useSignIn();

  return (
    <Surface className="space-y-5">
      <header className="space-y-2">
        <p className="text-xs font-medium text-muted-foreground">You are invited to join</p>
        <h1 className="font-heading text-2xl font-semibold tracking-tight">{organizationName}</h1>
        <RoleChips roles={roles} />
      </header>

      <div className="flex items-center gap-2 rounded-xl border border-border/60 bg-secondary/40 px-3 py-2.5">
        <ChainGlyph chain={toWalletChain(chain)} className="size-4 shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="block text-xs font-medium text-muted-foreground">
            Invited {CHAIN_NAME[chain]} wallet
          </span>
          <span className="block truncate font-mono text-xs">{shortAddress(address, 14, 8)}</span>
        </span>
      </div>

      <p className="text-sm text-pretty text-muted-foreground">
        Connect that wallet to go on. The invitation belongs to the wallet, not to an account:
        signing in proves you hold it, and{" "}
        {roles.isSigner
          ? "a second signature puts your key into the treasury's M-of-N"
          : roles.isEmployee
            ? "payroll will pay you at this address"
            : "you can manage the organization and invite members"}
        . Nothing here authorises a transaction or costs a fee.
      </p>

      {/* The same picker as the login screen, so the two flows cannot drift apart. */}
      <WalletPicker
        entries={wallets ?? undefined}
        discovering={wallets === null}
        onSelect={(entry) => signIn.mutate(entry)}
        pending={
          signIn.phase && signIn.entry
            ? { entryId: signIn.entry.id, note: SIGN_IN_MESSAGE[signIn.phase](signIn.entry.name) }
            : null
        }
      />
    </Surface>
  );
}

/**
 * Signed in, but the API lists this invitation for none of the wallets this user has proved.
 * Linking is the likeliest fix: one Khoom account can hold several wallets, and an invitation
 * is matched against all of them.
 */
function WrongWallet({ chain, address }: { chain: Chain; address: string }) {
  const { data: session } = useSession();
  const wallets = useWallets();
  const link = useLinkWallet();
  const proved = session?.wallets.filter((wallet) => wallet.chain === chain) ?? [];

  return (
    <Surface className="space-y-5">
      <header className="space-y-2">
        <h1 className="font-heading text-xl font-semibold tracking-tight">
          This invitation is for another wallet
        </h1>
        <p className="text-sm text-pretty text-muted-foreground">
          It was sent to a {CHAIN_NAME[chain]} wallet, and Khoom matches it against the wallets you
          have proved —{" "}
          {proved.length === 0
            ? `you have none on ${CHAIN_NAME[chain]}`
            : "none of yours matches it"}
          . Link that wallet to this account and the invitation appears, or sign out and sign in
          with it.
        </p>
      </header>

      <div className="flex items-center gap-2 rounded-xl border border-border/60 bg-secondary/40 px-3 py-2.5">
        <ChainGlyph chain={toWalletChain(chain)} className="size-4 shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="block text-xs font-medium text-muted-foreground">Invited wallet</span>
          <span className="block truncate font-mono text-xs">{shortAddress(address, 14, 8)}</span>
        </span>
      </div>

      <div className="space-y-3">
        <p className="flex items-center gap-1.5 text-xs font-medium">
          <Link2 aria-hidden="true" className="size-3.5" />
          Link the invited wallet
        </p>
        <WalletPicker
          entries={wallets ?? undefined}
          discovering={wallets === null}
          onSelect={(entry) => link.mutate(entry)}
          pending={
            link.phase && link.entry
              ? { entryId: link.entry.id, note: SIGN_IN_MESSAGE[link.phase](link.entry.name) }
              : null
          }
        />
        <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
          <Wallet aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
          One Khoom account can hold several wallets — MetaMask to approve, a Cardano wallet to be
          paid. Linking one signs a message and nothing else.
        </p>
      </div>
    </Surface>
  );
}
