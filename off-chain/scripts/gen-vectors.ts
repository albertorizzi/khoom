// Writes ../on-chain/lib/khoom/test_vectors.ak. Run: npm run vectors
import { writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { renderVectors } from "../src/vectors.js";

const here = dirname(fileURLToPath(import.meta.url));
export const vectorsPath = resolve(here, "..", "..", "on-chain", "lib", "khoom", "test_vectors.ak");
writeFileSync(vectorsPath, await renderVectors());
console.log(`wrote ${vectorsPath}`);
