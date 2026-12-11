import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Against a devnet (INDEXER_URL set) the integration test files share one chain and one
    // faucet, which pays every top-up from its own UTxO: run them one at a time. Without a
    // devnet they skip, and the unit tests keep running in parallel.
    fileParallelism: !process.env.INDEXER_URL,
  },
});
