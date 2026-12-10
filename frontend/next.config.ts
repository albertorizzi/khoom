import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // @khoom/model ships TypeScript sources, so Next compiles it like app code.
  transpilePackages: ["@khoom/model"],
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
