import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { qReq } from "../lib/qreq.js";

export async function messagingRoutes(app: FastifyInstance) {
  app.get("/inbox", { preHandler: [(app as any).requireTenantDb] }, async (req: any) => {
    const r = await qReq(req,
      `SELECT conv.id, conv.kind, conv.title, conv.last_message_at
       FROM conversations conv
       JOIN conversation_members cm ON cm.conversation_id = conv.id
       WHERE cm.user_id = $1
       ORDER BY conv.last_message_at DESC NULLS LAST, conv.created_at DESC
       LIMIT 100`,
      [req.auth.uid]
    );
    return r.rows;
  });

  const Create = z.object({
    kind: z.string().default("dm"),
    title: z.string().optional(),
    memberUserIds: z.array(z.string().uuid()).min(1)
  });

  app.post("/conversations", { preHandler: [(app as any).requireTenantDb] }, async (req: any) => {
    const body = Create.parse(req.body);
    const userId = req.auth.uid;
    const tenantId = req.tenant.id;

    const memberIds = Array.from(new Set([userId, ...body.memberUserIds]));

    const conv = await qReq(req,
      `INSERT INTO conversations (tenant_id, kind, title, created_by_user_id)
       VALUES ($1,$2,$3,$4)
       RETURNING id`,
      [tenantId, body.kind, body.title ?? null, userId]
    );

    for (const uid of memberIds) {
      await qReq(req,
        `INSERT INTO conversation_members (tenant_id, conversation_id, user_id)
         VALUES ($1,$2,$3)
         ON CONFLICT DO NOTHING`,
        [tenantId, conv.rows[0].id, uid]
      );
    }

    return { id: conv.rows[0].id };
  });

  const Send = z.object({ body: z.string().min(1).max(8000) });

  app.post("/conversations/:id/messages", { preHandler: [(app as any).requireTenantDb] }, async (req: any, reply: any) => {
    const body = Send.parse(req.body);
    const conversationId = String(req.params.id);
    const userId = req.auth.uid;
    const tenantId = req.tenant.id;

    // Ensure membership
    const mem = await qReq(req,
      `SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2`,
      [conversationId, userId]
    );
    if (mem.rowCount === 0) return reply.code(403).send({ error: "not_in_conversation" });

    const msg = await qReq(req,
      `INSERT INTO messages (tenant_id, conversation_id, sender_user_id, body)
       VALUES ($1,$2,$3,$4)
       RETURNING id, created_at`,
      [tenantId, conversationId, userId, body.body]
    );

    await qReq(req,
      `UPDATE conversations SET last_message_at = now() WHERE id = $1`,
      [conversationId]
    );

    return msg.rows[0];
  });
}
