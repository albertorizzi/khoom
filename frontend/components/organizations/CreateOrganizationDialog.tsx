"use client";

// Creating an organization: two fields, one screen, no steps.
//
// There is nothing else to decide at this point, and that is a property of the product, not
// a shortcut. The treasury needs signers who have *accepted* (PRD R3), which takes other
// people and other days, so a three-step wizard would have nothing to put in steps two and
// three. What follows the creation is the checklist on the organization's home, which can
// honestly span days.
//
// The organization itself is off-chain: a row whose creator becomes its first admin (R2).
// No wallet is touched here — the first signature comes when the treasury is created.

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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useCreateOrganization } from "@/hooks/api/use-organizations-api";
import { errorMessage } from "@/lib/errors";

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
  const [name, setName] = useState("");
  const [displayName, setDisplayName] = useState("");

  /** A dialog that closes and reopens starts clean, including after a failure. */
  function change(next: boolean) {
    if (!next) {
      setName("");
      setDisplayName("");
      reset();
    }
    onOpenChange(next);
  }

  const ready = name.trim().length > 0 && displayName.trim().length > 0;

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!ready || create.isPending) return;
            create.mutate(
              { name: name.trim(), displayName: displayName.trim() },
              {
                onSuccess: (organization) => {
                  change(false);
                  router.push(`/o/${organization.id}`);
                },
              },
            );
          }}
          className="space-y-5"
        >
          <DialogHeader>
            <DialogTitle>Create an organization</DialogTitle>
            <DialogDescription>
              The company, DAO or team whose money you manage. You become its first admin; the
              treasury comes later, once your co-signers have accepted.
            </DialogDescription>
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
