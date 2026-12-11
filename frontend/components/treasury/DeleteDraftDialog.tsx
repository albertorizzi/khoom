"use client";

import type { TreasuryAccount } from "@khoom/model";
import { Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useDeleteAccountDraft } from "@/hooks/api/use-accounts-api";
import { errorMessage } from "@/lib/errors";

export function DeleteDraftDialog({
  account,
  disabled = false,
}: {
  account: TreasuryAccount;
  disabled?: boolean;
}) {
  const router = useRouter();
  const remove = useDeleteAccountDraft(account.id);
  const [open, setOpen] = useState(false);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (remove.isPending) return;
        remove.reset();
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="ghost" disabled={disabled}>
          <Trash2 data-icon="inline-start" aria-hidden="true" />
          Delete draft
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete {account.name}?</DialogTitle>
          <DialogDescription>
            This removes the unsigned treasury draft. Nothing is paid or sent to Cardano. You can
            start again whenever you are ready.
          </DialogDescription>
        </DialogHeader>
        {remove.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(remove.error)}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" disabled={remove.isPending} onClick={() => setOpen(false)}>
            Keep draft
          </Button>
          <Button
            variant="destructive"
            disabled={remove.isPending}
            aria-busy={remove.isPending}
            onClick={() =>
              remove.mutate(undefined, {
                onSuccess: () => router.replace(`/o/${account.organizationId}/treasury`),
              })
            }
          >
            {remove.isPending ? "Deleting…" : "Delete draft"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
