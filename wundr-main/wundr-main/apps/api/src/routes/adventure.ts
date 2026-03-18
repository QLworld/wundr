import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { qReq } from "../lib/qreq.js";

export async function adventureRoutes(app: FastifyInstance) {
  app.get("/logs", { preHandler: [(app as any).requireTenantDb] }, async (req: any) => {
    const r = await qReq(
      req,
      `SELECT id, title, location_text, started_on, ended_on, tags, created_at
       FROM adventure_logs
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT 100`,
      [req.auth.uid],
    );
    return r.rows;
  });

  const Create = z.object({
    title: z.string().min(2),
    body: z.string().optional(),
    locationText: z.string().optional(),
    startedOn: z.string().optional(),
    endedOn: z.string().optional(),
    tags: z.array(z.string()).optional(),
  });

  app.post("/logs", { preHandler: [(app as any).requireTenantDb] }, async (req: any, reply: any) => {
    const body = Create.parse(req.body);
    const r = await qReq(
      req,
      `INSERT INTO adventure_logs (tenant_id, user_id, title, body, location_text, started_on, ended_on, tags)
       VALUES (
         NULLIF(current_setting('app.tenant_id', true), '')::uuid,
         NULLIF(current_setting('app.user_id', true), '')::uuid,
         $1,$2,$3,$4,$5,$6
       )
       RETURNING id, created_at`,
      [
        body.title,
        body.body ?? null,
        body.locationText ?? null,
        body.startedOn ?? null,
        body.endedOn ?? null,
        body.tags ?? [],
      ],
    );
    return reply.code(201).send(r.rows[0]);
  });
}
