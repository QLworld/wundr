import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { qReq } from "../lib/qreq.js";

const Create = z.object({
  title: z.string().min(2),
  description: z.string().optional(),
  priceCents: z.number().int().min(0).default(0),
  currency: z.string().default("USD"),
});

export async function academyRoutes(app: FastifyInstance) {
  const tenant = (app as any).requireTenantDb;

  app.get("/courses", { preHandler: [tenant] }, async (req: any) => {
    const r = await qReq(
      req,
      `SELECT id, title, status, price_cents, currency, created_at
       FROM courses
       ORDER BY created_at DESC
       LIMIT 100`,
      [],
    );
    return r.rows;
  });

  app.post("/courses", { preHandler: [tenant] }, async (req: any, reply: any) => {
    if (!req.auth?.roles?.includes("FOUNDER") &&
        !req.auth?.roles?.includes("TENANT_ADMIN") &&
        !req.auth?.roles?.includes("TEACHER")) {
      return reply.code(403).send({ error: "insufficient_role" });
    }

    const body = Create.parse(req.body);
    const r = await qReq(
      req,
      `INSERT INTO courses (tenant_id, created_by_user_id, teacher_user_id, title, description, price_cents, currency)
       VALUES ($1,$2,$2,$3,$4,$5,$6)
       RETURNING id, title, status`,
      [req.tenant.id, req.auth.uid, body.title, body.description ?? null, body.priceCents, body.currency],
    );
    return reply.code(201).send(r.rows[0]);
  });
}
