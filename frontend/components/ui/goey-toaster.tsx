"use client";

import type { GooeyToasterProps } from "goey-toast";
import { GooeyToaster as GooeyToasterPrimitive, gooeyToast } from "goey-toast";
import "goey-toast/styles.css";

export type {
  GooeyPromiseData,
  GooeyToastAction,
  GooeyToastClassNames,
  GooeyToastOptions,
  GooeyToastTimings,
} from "goey-toast";
export type { GooeyToasterProps };
export { gooeyToast };

/**
 * Maps goey-toast's public CSS variables onto your shadcn tokens, so the toast
 * follows your theme (the `.dark` class, next-themes, ...) with no `theme` prop.
 * The variables are resolved on the toast itself, so they track whichever
 * ancestor carries `.dark`. Edit freely: anything you remove falls back to the
 * library's built-in colors.
 *
 * Edited for Khoom: the library's generic green/red/amber/blue are replaced by the app's own
 * tokens (`app/globals.css`), so a toast is the same green as a primary button.
 */
const GOOEY_SHADCN_CSS = `
.gooey-wrapper {
  --gooey-fill: color-mix(in srgb, var(--popover) 92%, transparent);
  --gooey-border: color-mix(in srgb, var(--border) 60%, transparent);
  --gooey-border-width: 1px;
  --gooey-title-default: var(--popover-foreground);
  --gooey-title-loading: var(--popover-foreground);
  --gooey-description: var(--muted-foreground);
  --gooey-timestamp: var(--muted-foreground);
  --gooey-close-fg: var(--muted-foreground);
  --gooey-action-default-bg: var(--secondary);
  --gooey-action-default-fg: var(--secondary-foreground);
  --gooey-action-default-bg-hover: var(--accent);
  --gooey-action-default-bg-active: var(--accent);
  --gooey-progress-track: var(--muted);
  --gooey-progress-default: var(--muted-foreground);

  /* Khoom speaks in two colours: Evergreen for what worked, red for what did not. */
  --gooey-title-success: var(--primary);
  --gooey-action-success-fg: var(--primary-foreground);
  --gooey-action-success-bg: var(--primary);
  --gooey-action-success-bg-hover: color-mix(in srgb, var(--primary) 85%, var(--foreground));
  --gooey-action-success-bg-active: color-mix(in srgb, var(--primary) 75%, var(--foreground));
  --gooey-progress-success: var(--primary);

  --gooey-title-error: var(--destructive);
  --gooey-action-error-fg: var(--destructive);
  --gooey-action-error-bg: color-mix(in srgb, var(--destructive) 12%, var(--popover));
  --gooey-action-error-bg-hover: color-mix(in srgb, var(--destructive) 20%, var(--popover));
  --gooey-action-error-bg-active: color-mix(in srgb, var(--destructive) 26%, var(--popover));
  --gooey-progress-error: var(--destructive);

  --gooey-title-warning: var(--foreground);
  --gooey-action-warning-fg: var(--evergreen);
  --gooey-action-warning-bg: var(--lime);
  --gooey-action-warning-bg-hover: color-mix(in srgb, var(--lime) 85%, var(--evergreen));
  --gooey-action-warning-bg-active: color-mix(in srgb, var(--lime) 75%, var(--evergreen));
  --gooey-progress-warning: var(--lime);

  --gooey-title-info: var(--primary);
  --gooey-action-info-fg: var(--secondary-foreground);
  --gooey-action-info-bg: var(--secondary);
  --gooey-action-info-bg-hover: var(--accent);
  --gooey-action-info-bg-active: var(--accent);
  --gooey-progress-info: var(--primary);
}
`;

function GooeyToaster(props: GooeyToasterProps) {
  return (
    <>
      <style>{GOOEY_SHADCN_CSS}</style>
      <GooeyToasterPrimitive position="bottom-right" theme="system" {...props} />
    </>
  );
}

export { GooeyToaster };
