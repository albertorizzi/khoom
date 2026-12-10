"use client";

import { ArrowRight } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { KhoomLogo } from "@/components/logo/KhoomLogo";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

export function PublicHeader() {
  return (
    <header className="pointer-events-none sticky top-0 z-20 flex shrink-0 justify-center p-3 md:p-4">
      <motion.div
        initial={{ opacity: 0, y: -8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ type: "spring", stiffness: 320, damping: 28 }}
        className="pointer-events-auto flex w-full items-center justify-between gap-1 rounded-full border border-border/60 bg-card/85 p-1.5 shadow-lg shadow-foreground/5 backdrop-blur-xl md:w-auto md:min-w-md"
      >
        <Link href="/" aria-label="Khoom home" className="flex min-w-0 shrink-0 items-center px-2">
          <KhoomLogo
            direction="horizontal"
            color="forest"
            height={20}
            alt="Khoom"
            className="dark:hidden"
          />
          <KhoomLogo
            direction="horizontal"
            color="parchment"
            height={20}
            alt=""
            className="hidden dark:block"
          />
        </Link>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button size="icon-lg" className="md:w-auto md:gap-2 md:px-3" asChild>
              <Link href="/login" aria-label="Launch app">
                <span className="hidden md:inline">Launch app</span>
                <ArrowRight data-icon="inline-end" aria-hidden="true" />
              </Link>
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={12}>
            Launch app
          </TooltipContent>
        </Tooltip>
      </motion.div>
    </header>
  );
}
