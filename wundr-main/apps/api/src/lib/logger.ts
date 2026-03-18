import pino from "pino";
import { loadEnv } from "./env.js";

const env = loadEnv();

export const logger = pino({
  level: env.NODE_ENV === "production" ? "info" : "debug",
  transport: env.NODE_ENV !== "production"
    ? { target: "pino-pretty" }
    : undefined,
  redact: [
    "req.headers.authorization",
    "req.headers.cookie",
    "body.password",
    "body.password_hash",
  ],
});
