import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Every test opens its own in-memory PGlite and applies the migrations, about a second on
    // a laptop and the first one of a file nearer three: the 5 s default leaves too little
    // room on a busy CI runner.
    testTimeout: 15_000,
    hookTimeout: 15_000,
  },
});
