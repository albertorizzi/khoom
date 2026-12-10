"use client";

import { ArrowRight } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { KhoomLogo } from "@/components/logo/KhoomLogo";
import { Button } from "@/components/ui/button";

const rise = {
  hidden: { opacity: 0, y: 16 },
  visible: { opacity: 1, y: 0 },
};

const transition = { type: "spring", stiffness: 260, damping: 30 } as const;

export function HomeHero() {
  return (
    <section className="flex flex-col items-center gap-8 py-20 text-center md:py-28">
      <motion.div
        variants={rise}
        initial="hidden"
        animate="visible"
        transition={transition}
        className="rounded-3xl border border-border/60 bg-card/85 p-4 shadow-lg shadow-foreground/5 backdrop-blur-xl"
      >
        <KhoomLogo
          direction="symbol"
          color="forest"
          height={56}
          alt="Khoom"
          className="dark:hidden"
        />
        <KhoomLogo
          direction="symbol"
          color="parchment"
          height={56}
          alt=""
          className="hidden dark:block"
        />
      </motion.div>

      <motion.h1
        variants={rise}
        initial="hidden"
        animate="visible"
        transition={{ ...transition, delay: 0.06 }}
        className="max-w-3xl text-balance font-heading text-5xl font-semibold tracking-tight md:text-7xl"
      >
        Team money.
        <br />
        Shared control.
      </motion.h1>

      <motion.p
        variants={rise}
        initial="hidden"
        animate="visible"
        transition={{ ...transition, delay: 0.12 }}
        className="max-w-xl text-pretty text-lg text-muted-foreground md:text-xl"
      >
        The on-chain back office for teams on Cardano.
      </motion.p>

      <motion.div
        variants={rise}
        initial="hidden"
        animate="visible"
        transition={{ ...transition, delay: 0.18 }}
        className="flex flex-col items-center gap-3 sm:flex-row"
      >
        <Button size="lg" asChild>
          <Link href="/login">
            Launch app
            <ArrowRight data-icon="inline-end" aria-hidden="true" />
          </Link>
        </Button>
        <Button size="lg" variant="secondary" asChild>
          <Link href="/login">Connect wallet</Link>
        </Button>
      </motion.div>
    </section>
  );
}
