"use client";

// A treasury's address, and the three things a person does with it: copy it, scan it, check it
// on the chain.
//
// It is shown in full, never shortened, wherever it is the point of the screen — the wizard's
// last step and the deposit dialog — because funds go to whatever is pasted, and a person can
// only compare what they can read. The QR code encodes the bare bech32 address: every Cardano
// wallet reads it.

import type { Network } from "@khoom/model";
import { Check, Copy, ExternalLink, QrCode } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { explorerAddress } from "@/lib/explorer";
import { cn } from "@/lib/utils";

export function CopyButton({
  value,
  label,
  className,
}: {
  value: string;
  /** What is copied, for the screen reader: "the address". */
  label: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);

  return (
    <Button
      variant="outline"
      size="icon"
      aria-label={copied ? "Copied" : `Copy ${label}`}
      className={className}
      onClick={() => {
        void navigator.clipboard.writeText(value).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1400);
        });
      }}
    >
      {copied ? <Check aria-hidden="true" className="text-primary" /> : <Copy aria-hidden="true" />}
    </Button>
  );
}

/** The QR code on a white tile, which every scanner reads in light and dark mode alike. */
export function AddressQr({
  address,
  size = 168,
  className,
}: {
  address: string;
  size?: number;
  className?: string;
}) {
  return (
    <div
      className={cn("w-fit rounded-2xl border border-border/60 bg-white p-3", className)}
      role="img"
      aria-label="QR code of the treasury's address"
    >
      <QRCodeSVG value={address} size={size} level="M" bgColor="#ffffff" fgColor="#102d27" />
    </div>
  );
}

export function TreasuryAddress({
  address,
  network,
  /** Show the QR code beside the address instead of behind a button. */
  qrInline = false,
  className,
}: {
  address: string;
  network: Network;
  qrInline?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-3 sm:flex-row sm:items-start", className)}>
      {qrInline ? <AddressQr address={address} className="shrink-0 self-center" /> : null}

      <div className="min-w-0 flex-1 space-y-2">
        <code className="block rounded-2xl border border-border bg-input px-3 py-2.5 font-mono text-xs leading-relaxed break-all">
          {address}
        </code>
        <div className="flex flex-wrap items-center gap-1.5">
          <CopyButton value={address} label="the address" />
          {qrInline ? null : (
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="outline" size="icon" aria-label="Show the QR code">
                  <QrCode aria-hidden="true" />
                </Button>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-auto items-center">
                <AddressQr address={address} />
                <p className="max-w-[12rem] text-center text-xs text-pretty text-muted-foreground">
                  Scan it from any Cardano wallet to pay into the treasury.
                </p>
              </PopoverContent>
            </Popover>
          )}
          <Button variant="ghost" size="sm" asChild>
            <a href={explorerAddress(address, network)} target="_blank" rel="noreferrer">
              <ExternalLink data-icon="inline-start" aria-hidden="true" />
              See it on Cardanoscan
            </a>
          </Button>
        </div>
      </div>
    </div>
  );
}
