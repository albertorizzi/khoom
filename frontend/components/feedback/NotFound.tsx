import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";

export function NotFound({ area = "public" }: { area?: "public" | "private" }) {
  const isPrivate = area === "private";

  return (
    <Empty className="py-16">
      <EmptyHeader>
        <EmptyMedia>
          <p className="text-8xl font-semibold tracking-tighter text-primary/30">404</p>
        </EmptyMedia>
        <EmptyTitle>
          <h1>Page not found</h1>
        </EmptyTitle>
        <EmptyDescription>
          {isPrivate
            ? "This page does not exist in your workspace. Head back to your dashboard to find your organizations and activity."
            : "We couldn't find the page you're looking for. The link may be incorrect, or the page may have moved."}
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button size="lg" asChild>
          <Link href={isPrivate ? "/dashboard" : "/"}>
            <ArrowLeft data-icon="inline-start" aria-hidden="true" />
            {isPrivate ? "Back to dashboard" : "Back to home"}
          </Link>
        </Button>
      </EmptyContent>
    </Empty>
  );
}
