import type { FastifyInstance } from "fastify";
import {
  Registry,
  collectDefaultMetrics,
  Histogram,
  Counter,
  Gauge,
} from "prom-client";
import { loadEnv } from "../lib/env.js";

const env = loadEnv();

export const register = new Registry();

collectDefaultMetrics({ register });

export const httpRequestDuration = new Histogram({
  name: "http_request_duration_seconds",
  help: "Duration of HTTP requests in seconds",
  labelNames: ["method", "route", "status_code"],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  registers: [register],
});

export const httpRequestsTotal = new Counter({
  name: "http_requests_total",
  help: "Total number of HTTP requests",
  labelNames: ["method", "route", "status_code"],
  registers: [register],
});

export const paymentVerificationsTotal = new Counter({
  name: "payment_verifications_total",
  help: "Total payment verification attempts",
  labelNames: ["rail", "outcome"],
  registers: [register],
});

export const blocklistSize = new Gauge({
  name: "blocklist_size",
  help: "Approximate number of entries in the JWT blocklist",
  registers: [register],
});

export async function metricsRoutes(app: FastifyInstance) {
  // Record request duration and count on every response
  app.addHook("onResponse", async (req, reply) => {
    const route = req.routeOptions?.url ?? req.url ?? "unknown";
    const labels = {
      method: req.method,
      route,
      status_code: String(reply.statusCode),
    };
    httpRequestsTotal.inc(labels);
    httpRequestDuration.observe(labels, reply.elapsedTime / 1000);
  });

  app.get("/", async (req, reply) => {
    if (env.NODE_ENV === "production") {
      const authHeader = req.headers.authorization;
      const expected = env.METRICS_TOKEN ? `Bearer ${env.METRICS_TOKEN}` : null;
      if (!expected || authHeader !== expected) {
        return reply.code(401).send({ error: "unauthorized" });
      }
    }

    const metrics = await register.metrics();
    return reply
      .header("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
      .send(metrics);
  });
}
