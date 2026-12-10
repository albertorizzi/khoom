import type { Network } from "@khoom/model";

const network = (process.env.NEXT_PUBLIC_CARDANO_NETWORK ?? "preprod") as Network;

export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center gap-4 px-8">
      <h1 className="text-4xl font-semibold tracking-tight">Khoom</h1>
      <p className="text-lg text-zinc-600 dark:text-zinc-400">
        Treasury, payroll and rewards for teams on Cardano.
      </p>
      <p className="font-mono text-sm text-zinc-500">network: {network}</p>
    </main>
  );
}
