"use client";

import type { TreasuryAccount } from "@khoom/model";
import { Pencil } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useRenameAccount } from "@/hooks/api/use-accounts-api";

/** The name is off-chain, so renaming needs no approval: one admin, one field. */
export function RenameTreasury({ account }: { account: TreasuryAccount }) {
  const rename = useRenameAccount(account.id);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(account.name);
  const valid = name.trim().length > 0 && name.trim().length <= 80 && name.trim() !== account.name;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!valid) return;
    rename.mutate({ name: name.trim() }, { onSuccess: () => setOpen(false) });
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        // Opening starts from the current name, not from an abandoned edit.
        if (next) setName(account.name);
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <Button variant="outline" size="icon" aria-label="Rename the treasury" title="Rename">
          <Pencil aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80">
        <form onSubmit={submit} className="space-y-3">
          <label htmlFor="rename-treasury" className="text-xs font-medium text-muted-foreground">
            Name, for people only: the chain never sees it
          </label>
          <Input
            id="rename-treasury"
            value={name}
            maxLength={80}
            autoFocus
            onChange={(event) => setName(event.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={!valid || rename.isPending}
              aria-busy={rename.isPending}
            >
              {rename.isPending ? "Saving…" : "Save"}
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}
