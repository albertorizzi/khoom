import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "cn";
import type * as React from "react";

/**
 * The floating surface: the one card-on-glass treatment for anything that
 * sits above the page — the headers, the login's chain switcher, the hero's
 * logo plate.
 *
 * `bar` deliberately sets no height. Its padding (1.5) plus one 40px control
 * (`size="icon-lg"` on a Button, `h-10` on anything else) makes every bar
 * 54px tall, so changing the control size moves all of them together instead
 * of one at a time.
 */
const surfaceVariants = cva(
  "border border-border/60 bg-card/85 shadow-lg shadow-foreground/5 backdrop-blur-xl",
  {
    variants: {
      shape: {
        plate: "rounded-3xl p-4",
        bar: "flex items-center gap-1 rounded-full p-1.5",
      },
    },
    defaultVariants: {
      shape: "plate",
    },
  },
);

function Surface({
  className,
  shape,
  ...props
}: React.ComponentProps<"div"> & VariantProps<typeof surfaceVariants>) {
  return (
    <div
      data-slot="surface"
      data-shape={shape}
      className={cn(surfaceVariants({ shape }), className)}
      {...props}
    />
  );
}

export { Surface, surfaceVariants };
