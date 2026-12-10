"use client";

// The chrome both headers share: a sticky track that lets the page scroll
// under it, and the floating pill that holds the controls. Only the alignment
// and the controls differ between them, so only those are props.

import { motion } from "motion/react";
import type { ReactNode } from "react";
import { surfaceVariants } from "@/components/ui/surface";
import { cn } from "@/lib/utils";

const ALIGN = {
  center: "justify-center",
  end: "justify-end",
} as const;

export function HeaderBar({
  align = "end",
  className,
  children,
}: {
  align?: keyof typeof ALIGN;
  className?: string;
  children: ReactNode;
}) {
  return (
    <header
      className={cn("pointer-events-none sticky top-0 z-20 flex shrink-0 p-3 md:p-4", ALIGN[align])}
    >
      <motion.div
        initial={{ opacity: 0, y: -8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ type: "spring", stiffness: 320, damping: 28 }}
        className={cn(
          surfaceVariants({ shape: "bar" }),
          "pointer-events-auto w-full md:w-auto",
          className,
        )}
      >
        {children}
      </motion.div>
    </header>
  );
}
