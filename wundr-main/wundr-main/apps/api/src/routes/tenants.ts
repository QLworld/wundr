import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { qPublic } from "../lib/db.js";

// ── Schemas ──────────────────────────────────────────────────────────────────

const UUIDParam = z.string().uuid();

const SlugSchema = z.string().min(2).max(60).regex(/^[a-z0-9-]+$/);

const CreateTenantBody = z.object({
  name: z.string().min(2).max(100),
  slug: SlugSchema,
});

const TenantRoleEnum = z.enum([
  "FOUNDER",
  "TENANT_ADMIN",
  "TEACHER",
  "MEMBER",
  "SPONSOR",
  "VENDOR",
]);

const AddMemberBody = z.object({
  userId: UUIDParam,
  role: TenantRoleEnum.default("MEMBER"),
});

const ChangeRoleBody = z.object({
  role: TenantRoleEnum,
});

// ── Private helpers ───────────────────────────────────────────────────────────

async function getCallerRole(tenantId: string, userId: string): Promise<string | null> {
  const r = await qPublic<{ role: string }>(
    `SELECT role FROM tenant_memberships
     WHERE tenant_id = $1 AND user_id = $2 AND is_active = true`,
    [tenantId, userId]
  );
  return r.rows[0]?.role ?? null;
}

async function countActiveFounders(tenantId: string): Promise<number> {
  const r = await qPublic<{ cnt: string }>(
    `SELECT COUNT(*) AS cnt FROM tenant_memberships
     WHERE tenant_id = $1 AND role = 'FOUNDER' AND is_active = true`,
    [tenantId]
  );
  return parseInt(r.rows[0]?.cnt ?? "0", 10);
}

// ── Routes ────────────────────────────────────────────────────────────────────

export async function tenantRoutes(app: FastifyInstance) {
  /**
   * POST /tenants
   * Create a new tenant. Caller becomes FOUNDER.
   */
  app.post(
    "/",
    { preHandler: [(app as any).requireAuth] },
    async (req: any, reply) => {
      const uid = req.auth?.uid;
      if (!uid) return reply.code(403).send({ error: "user_required" });

      let body: z.infer<typeof CreateTenantBody>;
      try {
        body = CreateTenantBody.parse(req.body);
      } catch (e: any) {
        return reply.code(400).send({ error: "validation_error", details: e.errors });
      }

      const slug = body.slug.toLowerCase();

      try {
        const t = await qPublic<{ id: string; slug: string; name: string; status: string; created_at: string }>(
          `INSERT INTO tenants (slug, name) VALUES ($1, $2)
           RETURNING id, slug, name, status, created_at`,
          [slug, body.name]
        );

        const tenant = t.rows[0];
        if (!tenant) throw new Error("tenant_insert_failed");

        await qPublic(
          `INSERT INTO tenant_memberships (tenant_id, user_id, role) VALUES ($1, $2, 'FOUNDER')`,
          [tenant.id, uid]
        );

        return reply.code(201).send({ ok: true, tenant });
      } catch (e: any) {
        if (e?.code === "23505") return reply.code(409).send({ error: "slug_taken" });
        throw e;
      }
    }
  );

  /**
   * GET /tenants/:tenantId
   * Get tenant details. Caller must be an active member.
   */
  app.get(
    "/:tenantId",
    { preHandler: [(app as any).requireAuth] },
    async (req: any, reply) => {
      const uid = req.auth?.uid;
      if (!uid) return reply.code(403).send({ error: "user_required" });

      let tenantId: string;
      try {
        tenantId = UUIDParam.parse((req.params as any).tenantId);
      } catch {
        return reply.code(400).send({ error: "tenant_id_invalid" });
      }

      const t = await qPublic<{ id: string; slug: string; name: string; status: string; created_at: string }>(
        `SELECT id, slug, name, status, created_at FROM tenants WHERE id = $1 AND status = 'active'`,
        [tenantId]
      );
      if (!t.rows[0]) return reply.code(404).send({ error: "tenant_not_found" });

      const mem = await qPublic(
        `SELECT 1 FROM tenant_memberships WHERE tenant_id = $1 AND user_id = $2 AND is_active = true`,
        [tenantId, uid]
      );
      if ((mem.rowCount ?? 0) === 0) return reply.code(403).send({ error: "tenant_forbidden" });

      return reply.send(t.rows[0]);
    }
  );

  /**
   * GET /tenants/:tenantId/members
   * List active members. Requires FOUNDER or TENANT_ADMIN.
   */
  app.get(
    "/:tenantId/members",
    { preHandler: [(app as any).requireAuth] },
    async (req: any, reply) => {
      const uid = req.auth?.uid;
      if (!uid) return reply.code(403).send({ error: "user_required" });

      let tenantId: string;
      try {
        tenantId = UUIDParam.parse((req.params as any).tenantId);
      } catch {
        return reply.code(400).send({ error: "tenant_id_invalid" });
      }

      const callerRole = await getCallerRole(tenantId, uid);
      if (callerRole !== "FOUNDER" && callerRole !== "TENANT_ADMIN") {
        return reply.code(403).send({ error: "forbidden" });
      }

      const r = await qPublic<{
        user_id: string;
        role: string;
        is_active: boolean;
        joined_at: string;
        email: string;
        display_name: string;
      }>(
        `SELECT tm.user_id, tm.role, tm.is_active, tm.joined_at, u.email, p.display_name
         FROM tenant_memberships tm
         JOIN users u ON u.id = tm.user_id
         JOIN user_profiles p ON p.user_id = tm.user_id
         WHERE tm.tenant_id = $1 AND tm.is_active = true
         ORDER BY tm.joined_at ASC`,
        [tenantId]
      );

      return reply.send({ members: r.rows });
    }
  );

  /**
   * POST /tenants/:tenantId/members
   * Add a member. Requires FOUNDER or TENANT_ADMIN.
   * Only FOUNDER can grant FOUNDER role.
   */
  app.post(
    "/:tenantId/members",
    { preHandler: [(app as any).requireAuth] },
    async (req: any, reply) => {
      const uid = req.auth?.uid;
      if (!uid) return reply.code(403).send({ error: "user_required" });

      let tenantId: string;
      try {
        tenantId = UUIDParam.parse((req.params as any).tenantId);
      } catch {
        return reply.code(400).send({ error: "tenant_id_invalid" });
      }

      let body: z.infer<typeof AddMemberBody>;
      try {
        body = AddMemberBody.parse(req.body);
      } catch (e: any) {
        return reply.code(400).send({ error: "validation_error", details: e.errors });
      }

      const callerRole = await getCallerRole(tenantId, uid);
      if (callerRole !== "FOUNDER" && callerRole !== "TENANT_ADMIN") {
        return reply.code(403).send({ error: "forbidden" });
      }

      if (body.role === "FOUNDER" && callerRole !== "FOUNDER") {
        return reply.code(403).send({ error: "forbidden" });
      }

      const userCheck = await qPublic(
        `SELECT id FROM users WHERE id = $1 AND status = 'active'`,
        [body.userId]
      );
      if ((userCheck.rowCount ?? 0) === 0) return reply.code(404).send({ error: "user_not_found" });

      try {
        const ins = await qPublic<{ joined_at: string }>(
          `INSERT INTO tenant_memberships (tenant_id, user_id, role) VALUES ($1, $2, $3)
           RETURNING joined_at`,
          [tenantId, body.userId, body.role]
        );

        return reply.code(201).send({
          ok: true,
          member: { userId: body.userId, role: body.role, joinedAt: ins.rows[0]?.joined_at },
        });
      } catch (e: any) {
        if (e?.code === "23505") return reply.code(409).send({ error: "already_member" });
        throw e;
      }
    }
  );

  /**
   * PUT /tenants/:tenantId/members/:userId/role
   * Change a member's role. Requires FOUNDER or TENANT_ADMIN.
   * Only FOUNDER can grant FOUNDER. Cannot change own role. Last FOUNDER protected.
   */
  app.put(
    "/:tenantId/members/:userId/role",
    { preHandler: [(app as any).requireAuth] },
    async (req: any, reply) => {
      const uid = req.auth?.uid;
      if (!uid) return reply.code(403).send({ error: "user_required" });

      let tenantId: string;
      let targetUserId: string;
      try {
        tenantId = UUIDParam.parse((req.params as any).tenantId);
        targetUserId = UUIDParam.parse((req.params as any).userId);
      } catch {
        return reply.code(400).send({ error: "tenant_id_invalid" });
      }

      let body: z.infer<typeof ChangeRoleBody>;
      try {
        body = ChangeRoleBody.parse(req.body);
      } catch (e: any) {
        return reply.code(400).send({ error: "validation_error", details: e.errors });
      }

      const callerRole = await getCallerRole(tenantId, uid);
      if (callerRole !== "FOUNDER" && callerRole !== "TENANT_ADMIN") {
        return reply.code(403).send({ error: "forbidden" });
      }

      if (body.role === "FOUNDER" && callerRole !== "FOUNDER") {
        return reply.code(403).send({ error: "forbidden" });
      }

      if (targetUserId === uid) {
        return reply.code(403).send({ error: "cannot_change_own_role" });
      }

      // Get target's current role
      const targetMem = await qPublic<{ role: string }>(
        `SELECT role FROM tenant_memberships WHERE tenant_id = $1 AND user_id = $2 AND is_active = true`,
        [tenantId, targetUserId]
      );
      const targetRole = targetMem.rows[0]?.role;

      // Last-FOUNDER guard: block demotion of last FOUNDER
      if (targetRole === "FOUNDER" && body.role !== "FOUNDER") {
        const founderCount = await countActiveFounders(tenantId);
        if (founderCount <= 1) return reply.code(409).send({ error: "last_founder" });
      }

      const upd = await qPublic(
        `UPDATE tenant_memberships SET role = $1, updated_at = now()
         WHERE tenant_id = $2 AND user_id = $3 AND is_active = true`,
        [body.role, tenantId, targetUserId]
      );
      if ((upd.rowCount ?? 0) === 0) return reply.code(404).send({ error: "member_not_found" });

      return reply.send({ ok: true });
    }
  );

  /**
   * DELETE /tenants/:tenantId/members/:userId
   * Remove a member (soft delete). Requires FOUNDER or TENANT_ADMIN.
   * Cannot remove self. Last FOUNDER protected.
   */
  app.delete(
    "/:tenantId/members/:userId",
    { preHandler: [(app as any).requireAuth] },
    async (req: any, reply) => {
      const uid = req.auth?.uid;
      if (!uid) return reply.code(403).send({ error: "user_required" });

      let tenantId: string;
      let targetUserId: string;
      try {
        tenantId = UUIDParam.parse((req.params as any).tenantId);
        targetUserId = UUIDParam.parse((req.params as any).userId);
      } catch {
        return reply.code(400).send({ error: "tenant_id_invalid" });
      }

      const callerRole = await getCallerRole(tenantId, uid);
      if (callerRole !== "FOUNDER" && callerRole !== "TENANT_ADMIN") {
        return reply.code(403).send({ error: "forbidden" });
      }

      if (targetUserId === uid) {
        return reply.code(403).send({ error: "cannot_remove_self" });
      }

      // Get target's current role
      const targetMem = await qPublic<{ role: string }>(
        `SELECT role FROM tenant_memberships WHERE tenant_id = $1 AND user_id = $2 AND is_active = true`,
        [tenantId, targetUserId]
      );
      const targetRole = targetMem.rows[0]?.role;

      // Last-FOUNDER guard
      if (targetRole === "FOUNDER") {
        const founderCount = await countActiveFounders(tenantId);
        if (founderCount <= 1) return reply.code(409).send({ error: "last_founder" });
      }

      const del = await qPublic(
        `UPDATE tenant_memberships SET is_active = false, updated_at = now()
         WHERE tenant_id = $1 AND user_id = $2 AND is_active = true`,
        [tenantId, targetUserId]
      );
      if ((del.rowCount ?? 0) === 0) return reply.code(404).send({ error: "member_not_found" });

      return reply.send({ ok: true });
    }
  );
}
