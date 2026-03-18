import type { FastifyInstance } from "fastify";
import { pool } from "../lib/db.internal.js";
import { redis } from "../lib/redis.js";

export async function healthRoutes(app: FastifyInstance) {
  app.get("/", async (_req, reply) => {
    let dbStatus: "ok" | "error" = "ok";
    let redisStatus: "ok" | "error" = "ok";

    try {
      await pool.query("SELECT 1");
    } catch {
      dbStatus = "error";
    }

    try {
      await redis().ping();
    } catch {
      redisStatus = "error";
    }

    const allOk = dbStatus === "ok" && redisStatus === "ok";

    return reply.code(allOk ? 200 : 503).send({
      ok: allOk,
      db: dbStatus,
      redis: redisStatus,
      uptime: process.uptime(),
    });
  });
}
