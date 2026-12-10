"use client";

import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { HeaderBar } from "@/components/headers/HeaderBar";
import { KhoomLogo } from "@/components/logo/KhoomLogo";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

export function PublicHeader() {
  return (
    <HeaderBar align="center" className="justify-between md:min-w-md">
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
    </HeaderBar>
  );
}
