// A chain's visual identity: its own mark, plus the brand colour we use when
// a wallet has no icon of its own. Kept in one place so a chain reads the
// same in the picker, in the header and next to a pending signature.
//
// The marks are the chains' real logos, in `public/chains/` (see the README's
// third-party section). Nothing here is drawn by us.

import { cn } from "@/lib/utils";
import type { Chain } from "@/lib/wallets";

export const CHAIN_STYLE: Record<
  Chain,
  {
    label: string;
    /** The chain's logo. */
    mark: string;
    /** Background for a wallet with no icon: the chain's brand colour. */
    tile: string;
    /** The small dot in a chain badge. */
    dot: string;
  }
> = {
  cardano: {
    label: "Cardano",
    mark: "/chains/cardano.svg",
    tile: "bg-primary text-primary-foreground",
    dot: "bg-primary",
  },
  evm: {
    label: "Ethereum",
    mark: "/chains/ethereum.svg",
    tile: "bg-mint text-evergreen",
    dot: "bg-mint",
  },
  btc: {
    label: "Bitcoin",
    mark: "/chains/bitcoin.svg",
    tile: "bg-lime text-evergreen",
    dot: "bg-lime",
  },
};

/** The chain's logo, on its own. */
export function ChainGlyph({ chain, className }: { chain: Chain; className?: string }) {
  return (
    // biome-ignore lint/performance/noImgElement: a static SVG, which next/image does not optimize.
    <img
      src={CHAIN_STYLE[chain].mark}
      alt=""
      className={cn("size-4 shrink-0 object-contain", className)}
    />
  );
}

/** The pill that marks which chain a wallet signs for. */
export function ChainBadge({ chain, className }: { chain: Chain; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full bg-secondary px-2 py-0.5",
        "text-xs font-medium text-secondary-foreground",
        className,
      )}
    >
      <ChainGlyph chain={chain} className="size-3" />
      {CHAIN_STYLE[chain].label}
    </span>
  );
}
