"use client";

import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { HeaderBar } from "@/components/headers/HeaderBar";
import { KhoomLogo } from "@/components/logo/KhoomLogo";
import { Button } from "@/components/ui/button";

export function PublicHeader() {
  return (
    <HeaderBar align="center" className="justify-between gap-5 md:w-full md:max-w-6xl md:px-3">
      <a
        href="#main-content"
        className="sr-only rounded-full bg-card px-4 py-2 focus:not-sr-only focus:absolute focus:top-16 focus:left-4"
      >
        Skip to content
      </a>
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

      <nav aria-label="Main navigation" className="hidden items-center gap-7 text-sm md:flex">
        <Link href="/#platform" className="transition-colors hover:text-primary">
          Platform
        </Link>
        <Link href="/#how-it-works" className="transition-colors hover:text-primary">
          How it works
        </Link>
        <Link href="/#questions" className="transition-colors hover:text-primary">
          FAQs
        </Link>
      </nav>

      <Button size="lg" asChild>
        <Link href="/login">
          Launch app
          <ArrowRight data-icon="inline-end" aria-hidden="true" />
        </Link>
      </Button>
    </HeaderBar>
  );
}
