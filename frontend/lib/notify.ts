"use client";

// Every toast in the dApp goes through here, so they all read the same way: a title that
// names what happened and a description that says what it means, with the countdown bar
// (goey-toast shows it on toasts that have a description — which, here, is all of them).
//
// Components do not call `gooeyToast` directly: a one-word toast is how a notification stops
// being worth reading.

import { gooeyToast } from "@/components/ui/goey-toaster";
import { errorNotice } from "@/lib/errors";

/** Long enough to read two lines without rushing; hovering pauses it anyway. */
const DURATION = 6000;

const base = { duration: DURATION, showProgress: true } as const;

export const notify = {
  /** Anything thrown: the title and the sentence come from `errorNotice`. */
  error(error: unknown) {
    const { title, description } = errorNotice(error);
    return gooeyToast.error(title, { ...base, description });
  },

  success(title: string, description: string) {
    return gooeyToast.success(title, { ...base, description });
  },

  info(title: string, description: string) {
    return gooeyToast.info(title, { ...base, description });
  },

  warning(title: string, description: string) {
    return gooeyToast.warning(title, { ...base, description });
  },
};
