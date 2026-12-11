"use client";

// The time, for a countdown on screen. Ticks only while `active`, so a page that shows a date
// once does not re-render every second. The first tick comes right away: a countdown started
// minutes after the component mounted must not show those minutes for a second.

import { useEffect, useState } from "react";

export function useClock(active: boolean, everyMs = 1_000): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!active) return;
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const id = setInterval(tick, everyMs);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [active, everyMs]);

  return now;
}
