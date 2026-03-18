import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { qReq } from "../lib/qreq.js";

export async function marketplaceRoutes(app: FastifyInstance) {
  app.get("/items", { preHandler: [(app as any).requireTenantDb] }, async (req: any, reply: any) => {
    const r = await qReq(req,
      `SELECT id, title, status, kind, price_cents, currency, created_at
       FROM marketplace_items
       WHERE status = 'PUBLISHED'
       ORDER BY created_at DESC
       LIMIT 100`,
      []
    );
    return r.rows;
  });

  const Create = z.object({
    title: z.string().min(2),
    description: z.string().optional(),
    kind: z.enum(["DIGITAL", "PHYSICAL", "SERVICE"]),
    priceCents: z.number().int().min(0).default(0),
    currency: z.string().default("USD"),
    quantityAvailable: z.number().int().positive().optional()
  });

  app.post("/items", { preHandler: [(app as any).requireTenantDb] }, async (req: any, reply: any) => {
    if (!["FOUNDER", "TENANT_ADMIN", "VENDOR"].some(r => req.auth?.roles?.includes(r))) {
      return reply.code(403).send({ error: "insufficient_role" });
    }

    const body = Create.parse(req.body);
    const r = await qReq(req,
      `INSERT INTO marketplace_items (tenant_id, vendor_user_id, kind, title, description, price_cents, currency, quantity_available)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       RETURNING id, title, status`,
      [req.tenant.id, req.auth.uid, body.kind, body.title, body.description ?? null, body.priceCents, body.currency, body.quantityAvailable ?? null]
    );
    return reply.code(201).send(r.rows[0]);
  });

  app.post("/items/:id/publish", { preHandler: [(app as any).requireTenantDb] }, async (req: any, reply: any) => {
    if (!["FOUNDER", "TENANT_ADMIN", "VENDOR"].some(r => req.auth?.roles?.includes(r))) {
      return reply.code(403).send({ error: "insufficient_role" });
    }

    const id = String(req.params.id);
    const r = await qReq(req,
      `UPDATE marketplace_items SET status = 'PUBLISHED', updated_at = now()
       WHERE id = $1
       RETURNING id, status`,
      [id]
    );
    if ((r.rowCount ?? 0) === 0) return reply.code(404).send({ error: "not_found" });
    return r.rows[0];
  });
}
