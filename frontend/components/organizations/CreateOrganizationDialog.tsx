"use client";

// Creating an organization: identity and roles, in one screen.
//
// The treasury follows once the team has accepted its invitations (PRD R3).
//
// The organization itself is off-chain: a row whose creator becomes its first admin (R2).
// The creator can also sign with a wallet already verified at sign-in.

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useSession } from "@/hooks/api/use-auth-api";
import { useCreateOrganization } from "@/hooks/api/use-organizations-api";
import { errorMessage } from "@/lib/errors";
import { shortAddress } from "@/lib/format";
import { sameWalletAddress, useConnectedWallet } from "@/lib/wallets";
import { CHAIN_NAME, toApiChain } from "@/network/api/chains";

export function CreateOrganizationDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const create = useCreateOrganization();
  const { reset } = create;
  const nameId = useId();
  const displayNameId = useId();
  const signerId = useId();
  const adminId = useId();
  const walletId = useId();
  const { data: session } = useSession();
  const connected = useConnectedWallet();
  const [isSigner, setIsSigner] = useState(true);
  const [selectedWalletKey, setSelectedWalletKey] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [displayName, setDisplayName] = useState("");
  const wallets = session?.wallets ?? [];
  const connectedWallet =
    connected &&
    wallets.find(
      (wallet) =>
        wallet.chain === toApiChain(connected.entry.chain) &&
        sameWalletAddress(connected.entry.chain, wallet.address, connected.address),
    );
  const signerWallet =
    wallets.find((wallet) => `${wallet.chain}:${wallet.key}` === selectedWalletKey) ??
    connectedWallet ??
    wallets[0];

  /** A dialog that closes and reopens starts clean, including after a failure. */
  function change(next: boolean) {
    if (!next) {
      setName("");
      setDisplayName("");
      setIsSigner(true);
      setSelectedWalletKey(null);
      reset();
    }
    onOpenChange(next);
  }

  const ready =
    name.trim().length > 0 && displayName.trim().length > 0 && (!isSigner || !!signerWallet);

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent className="max-h-[calc(100svh-4rem)] overflow-y-auto scroll-slim">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!ready || create.isPending) return;
            create.mutate(
              {
                name: name.trim(),
                displayName: displayName.trim(),
                ...(isSigner && signerWallet
                  ? { signerWallet: { chain: signerWallet.chain, key: signerWallet.key } }
                  : {}),
              },
              {
                onSuccess: (organization) => {
                  change(false);
                  router.push(`/o/${organization.id}`);
                },
              },
            );
          }}
          className="flex min-w-0 flex-col gap-5"
        >
          <DialogHeader>
            <DialogTitle>Create an organization</DialogTitle>
            <DialogDescription>Your team, with shared control of its treasury.</DialogDescription>
          </DialogHeader>

          <div className="space-y-2">
            <Label htmlFor={nameId}>Organization name</Label>
            <Input
              id={nameId}
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Acme Labs"
              maxLength={120}
              autoComplete="off"
              required
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor={displayNameId}>Your name here</Label>
            <Input
              id={displayNameId}
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              placeholder="Ada"
              maxLength={80}
              autoComplete="off"
              required
            />
            <p className="text-xs text-muted-foreground">
              How the others see you in the members list. Khoom asks for no email: people join
              through a link you send them.
            </p>
          </div>

          <FieldSet className="min-w-0 gap-3">
            <FieldLegend variant="label">Your roles</FieldLegend>
            <FieldGroup className="gap-0 divide-y divide-border">
              <Field orientation="horizontal" className="py-3" data-disabled>
                <FieldContent>
                  <FieldLabel htmlFor={adminId}>Admin</FieldLabel>
                  <FieldDescription>Manages the team and prepares payments.</FieldDescription>
                </FieldContent>
                <Switch id={adminId} checked disabled />
              </Field>
              <Field orientation="horizontal" className="py-3">
                <FieldContent>
                  <FieldLabel htmlFor={signerId}>Signer</FieldLabel>
                  <FieldDescription>
                    Approves treasury operations with your wallet.
                  </FieldDescription>
                </FieldContent>
                <Switch id={signerId} checked={isSigner} onCheckedChange={setIsSigner} />
              </Field>
            </FieldGroup>
            {isSigner ? (
              <div className="flex min-w-0 flex-col gap-2">
                <Label htmlFor={walletId}>Signing wallet</Label>
                <Select
                  value={signerWallet ? `${signerWallet.chain}:${signerWallet.key}` : ""}
                  onValueChange={setSelectedWalletKey}
                >
                  <SelectTrigger id={walletId} className="w-full min-w-0">
                    <SelectValue placeholder="Choose a verified wallet" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {wallets.map((wallet) => (
                        <SelectItem
                          key={`${wallet.chain}:${wallet.key}`}
                          value={`${wallet.chain}:${wallet.key}`}
                        >
                          {CHAIN_NAME[wallet.chain]} · {shortAddress(wallet.address, 8, 5)}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  A verified wallet. No transaction or fee.
                </p>
              </div>
            ) : null}
          </FieldSet>

          {create.isError ? (
            <p role="alert" className="text-sm text-destructive">
              {errorMessage(create.error)}
            </p>
          ) : null}

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => change(false)}
              disabled={create.isPending}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={!ready || create.isPending}
              aria-busy={create.isPending}
            >
              {create.isPending ? "Creating…" : "Create organization"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
