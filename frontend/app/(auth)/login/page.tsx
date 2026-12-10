"use client";

import { ArrowLeft } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { KhoomLogo } from "@/components/logo/KhoomLogo";
import { Button } from "@/components/ui/button";
import { WalletPicker } from "@/components/wallets/WalletPicker";
import { useSignIn } from "@/hooks/api/use-auth-api";
import { useWallets } from "@/hooks/use-wallets";

export default function LoginPage() {
  // Sign-in is one mutation: connect, ask for the challenge, sign it, send the proof.
  // A refused wallet or a refused proof raises a toast and leaves the page as it was.
  const wallets = useWallets();
  const signIn = useSignIn();

  return (
    <div className="grid min-h-svh flex-1 lg:grid-cols-[1.15fr_1fr]">
      <aside className="relative hidden overflow-hidden bg-evergreen p-10 text-parchment lg:flex lg:flex-col lg:justify-between xl:p-16">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-10 -bottom-10 opacity-25"
        >
          <KhoomLogo direction="symbol" color="lime" height={260} alt="" />
        </div>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(90%_70%_at_100%_0%,color-mix(in_srgb,var(--mint)_22%,transparent),transparent_65%)]"
        />

        <Link href="/" aria-label="Khoom home" className="relative flex w-fit items-center">
          <KhoomLogo direction="horizontal" color="mint" height={26} alt="Khoom" />
        </Link>

        <div className="relative max-w-xl space-y-6">
          <h2 className="font-heading text-5xl font-semibold tracking-tight text-balance xl:text-6xl">
            Team money.
            <br />
            <span className="text-mint">Shared control.</span>
          </h2>
          <p className="max-w-md text-pretty text-lg text-parchment/70">
            The on-chain back office for teams on Cardano. Treasury, payroll and rewards, approved
            by the people who hold the keys.
          </p>
        </div>

        <p className="relative text-sm text-parchment/60">
          Khoom never holds your keys. Every transaction is signed in your own wallet.
        </p>
      </aside>

      <motion.main
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ type: "spring", stiffness: 260, damping: 30 }}
        className="container flex flex-col justify-center py-12 lg:px-14"
      >
        <div className="flex w-full flex-col gap-10 lg:mx-auto lg:max-w-sm">
          <Link href="/" aria-label="Khoom home" className="flex w-fit items-center lg:hidden">
            <KhoomLogo
              direction="horizontal"
              color="forest"
              height={24}
              alt="Khoom"
              className="dark:hidden"
            />
            <KhoomLogo
              direction="horizontal"
              color="parchment"
              height={24}
              alt=""
              className="hidden dark:block"
            />
          </Link>

          <header className="space-y-3">
            <h1 className="font-heading text-3xl font-semibold tracking-tight">Sign in to Khoom</h1>
            <p className="text-pretty text-muted-foreground">
              Connect your wallet to open your team&apos;s treasury.
            </p>
          </header>

          <WalletPicker
            entries={wallets ?? undefined}
            onSelect={(entry) => signIn.mutate(entry)}
            busy={signIn.isPending}
          />

          <footer className="space-y-6">
            <p className="text-pretty text-xs text-muted-foreground lg:hidden">
              Khoom never holds your keys. Every transaction is signed in your own wallet.
            </p>
            <Button variant="ghost" size="sm" className="-ml-3" asChild>
              <Link href="/">
                <ArrowLeft data-icon="inline-start" aria-hidden="true" />
                Back to home
              </Link>
            </Button>
          </footer>
        </div>
      </motion.main>
    </div>
  );
}
