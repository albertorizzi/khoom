import { KhoomLogo } from "@/components/logo/KhoomLogo";

export function AppLoading({ label = "Opening Khoom…" }: { label?: string }) {
  return (
    <div role="status" aria-busy="true" className="grid min-h-64 flex-1 place-items-center py-12">
      <KhoomLogo
        direction="symbol"
        color="forest"
        height={32}
        alt=""
        className="motion-safe:animate-pulse dark:brightness-0 dark:invert"
      />
      <span className="sr-only">{label}</span>
    </div>
  );
}
