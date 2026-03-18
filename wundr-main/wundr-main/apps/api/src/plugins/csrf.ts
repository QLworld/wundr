import fp from "fastify-plugin";
import crypto from "crypto";
import { loadEnv } from "../lib/env.js";

const env = loadEnv();

export const csrfPlugin = fp(async (app) => {
  app.addHook("onRequest", async (req, reply) => {
    const method = req.method.toUpperCase();
    if (method === "GET" || method === "HEAD" || method === "OPTIONS") return;

    const path = req.url.split("?")[0];
    if (path.startsWith("/health") || path.startsWith("/metrics")) return;

    const cookie = (req as any).cookies?.wundr_csrf as string | undefined;
    if (!cookie) return reply.code(403).send({ error: "csrf_missing_cookie" });

    const header = req.headers["x-csrf-token"] as string | undefined;
    if (!header) return reply.code(403).send({ error: "csrf_failed" });

    if (cookie.length !== header.length) return reply.code(403).send({ error: "csrf_failed" });

    try {
      const equal = crypto.timingSafeEqual(Buffer.from(cookie), Buffer.from(header));
      if (!equal) return reply.code(403).send({ error: "csrf_failed" });
    } catch {
      return reply.code(403).send({ error: "csrf_failed" });
    }
  });

  app.get("/auth/csrf-token", async (_req, reply) => {
    const token = crypto.randomBytes(32).toString("hex");
    const cookieParts = [
      `wundr_csrf=${token}`,
      "Path=/",
      "SameSite=Strict",
      ...(env.COOKIE_SECURE ? ["Secure"] : []),
    ];
    reply.header("Set-Cookie", cookieParts.join("; "));
    return { token };
  });
});
