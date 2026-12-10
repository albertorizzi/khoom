import { buildApp } from "./app.ts";
import { loadEnv } from "./env.ts";

const env = loadEnv();
const app = await buildApp(env);
await app.listen({ port: Number(env.PORT), host: "0.0.0.0" });
