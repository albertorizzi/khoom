"use client";

// Paying into a treasury. There is nothing to build and nobody to ask: the address and one
// sentence are the whole feature, and the sentence is the part of `smart_account`'s design
// that explains itself.

import type { TreasuryAccount } from "@khoom/model";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { NETWORK_LABEL } from "@/lib/network";
import { TreasuryAddress } from "./TreasuryAddress";

export function DepositDialog({
  account,
  open,
  onOpenChange,
}: {
  account: TreasuryAccount;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Deposit into {account.name}</DialogTitle>
          <DialogDescription>
            A deposit is an ordinary payment: no script runs and no signature is needed. Send ADA or
            Cardano tokens to this address from any wallet.
          </DialogDescription>
        </DialogHeader>
        <TreasuryAddress address={account.address} network={account.network} qrInline />
        <p className="text-xs text-pretty text-muted-foreground">
          Each payment becomes a UTxO of the treasury and carries at least about 1 ADA, as every
          Cardano output does. This is a {NETWORK_LABEL[account.network]} address: pay it from a
          wallet on {NETWORK_LABEL[account.network]}.
        </p>
      </DialogContent>
    </Dialog>
  );
}
