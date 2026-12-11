import path from "node:path";
import type { NextConfig } from "next";

// The npm workspaces root: dependencies are hoisted there and @khoom/model lives beside us.
const workspaceRoot = path.join(__dirname, "..");

const nextConfig: NextConfig = {
  // `next build` also writes a self-contained server to .next/standalone (frontend/Dockerfile).
  // `next dev` is unaffected.
  output: "standalone",
  outputFileTracingRoot: workspaceRoot,
  // @khoom/model ships TypeScript sources, so Next compiles it like app code.
  transpilePackages: ["@khoom/model"],
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    root: workspaceRoot,
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
