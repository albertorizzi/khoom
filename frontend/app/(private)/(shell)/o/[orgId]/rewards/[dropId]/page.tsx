"use client";

// `/o/:orgId/rewards/:dropId`: one reward drop, with its unlock dates and "Take back unclaimed".
//
// The id comes from the URL, which has no value while the static shell prerenders: the part
// that reads it streams in behind a `<Suspense>` (`blocking-prerender-client-hook.md`).

import { useParams } from "next/navigation";
import { Suspense } from "react";
import { DropDetail, DropLoading } from "@/components/rewards/DropDetail";

export default function DropPage() {
  return (
    <Suspense fallback={<DropLoading />}>
      <Drop />
    </Suspense>
  );
}

function Drop() {
  const { dropId } = useParams<{ dropId: string }>();
  return <DropDetail key={dropId} dropId={dropId} />;
}
