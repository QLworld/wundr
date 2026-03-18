import { loadEnv } from "./lib/env.js";
import { buildApp } from "./app.js";

const env = loadEnv();

const app = await buildApp();

try {
  await app.listen({ port: env.PORT, host: "0.0.0.0" });
  app.log.info(
    { NODE_ENV: env.NODE_ENV, PORT: env.PORT, CORS_ORIGIN: env.CORS_ORIGIN },
    "server_started"
  );
} catch (err: any) {
  app.log.error({ err }, "server_start_failed");
  process.exit(1);
}
