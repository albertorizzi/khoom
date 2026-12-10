// A wallet's icon. Installed wallets hand us their own (CIP-30 and EIP-6963
// both carry a data URI), so nothing has to ship with the app. When we have
// none — the wallet is absent and its catalog entry has no file — we draw a
// monogram on the chain's colour instead of a broken image.

import { cn } from "@/lib/utils";
import type { WalletEntry } from "@/lib/wallets";
import { CHAIN_STYLE } from "./ChainGlyph";

function monogram(name: string): string {
  const words = name.trim().split(/\s+/).slice(0, 2);
  return words
    .map((w) => w.charAt(0))
    .join("")
    .toUpperCase();
}

export function WalletIcon({ entry, className }: { entry: WalletEntry; className?: string }) {
  const shape = cn(
    "grid size-10 shrink-0 place-items-center overflow-hidden rounded-xl",
    className,
  );

  if (entry.icon) {
    return (
      <span className={cn(shape, "bg-secondary")}>
        {/* biome-ignore lint/performance/noImgElement: wallets give a data URI, which next/image cannot optimize. */}
        <img src={entry.icon} alt="" className="size-full object-contain" />
      </span>
    );
  }

  return (
    <span className={cn(shape, CHAIN_STYLE[entry.chain].tile, "text-sm font-semibold")}>
      {monogram(entry.name)}
    </span>
  );
}
