import type { FastifyInstance } from "fastify";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import { RegisterSchema, LoginSchema } from "./schema.js";
import { issueSession } from "./service.js";
import { findActiveUserByEmail } from "./repo.js";
import { qPublic } from "../../lib/db.js";
import { redis } from "../../lib/redis.js";
import { sendVerificationEmail } from "../../lib/email.js";

export async function authWeb2Routes(app: FastifyInstance) {
  app.post("/register", async (req, reply) => {
    const body = RegisterSchema.parse((req as any).body);

    const hash = await bcrypt.hash(body.password, 12);

    try {
      const u = await qPublic<{ id: string }>(
        `INSERT INTO users (email, password_hash)
         VALUES ($1, $2)
         RETURNING id`,
        [body.email, hash]
      );

      const userId = u.rows[0]?.id;
      if (!userId) throw new Error("user_insert_failed");

      await qPublic(
        `INSERT INTO user_profiles (user_id, display_name)
         VALUES ($1, $2)`,
        [userId, body.displayName]
      );

      const token = crypto.randomBytes(32).toString("hex");
      await redis().set(`email_verify:${token}`, userId, "EX", 86400);
      await redis().set(`email_verify_user:${userId}`, token, "EX", 86400);

      try {
        await sendVerificationEmail(body.email, token);
      } catch {
        return reply.code(201).send({ ok: true, message: "verification_email_sent", warning: "verification_email_failed" });
      }

      return reply.code(201).send({ ok: true, message: "verification_email_sent" });
    } catch (e: any) {
      if (e?.code === "23505") return reply.code(409).send({ error: "email_taken" });
      throw e;
    }
  });

  app.post("/login", async (req, reply) => {
    const body = LoginSchema.parse((req as any).body);

    const u = await findActiveUserByEmail(body.email);
    if (!u) return reply.code(401).send({ error: "invalid_credentials" });

    const ok = await bcrypt.compare(body.password, u.password_hash ?? "");
    if (!ok) return reply.code(401).send({ error: "invalid_credentials" });

    const verified = await qPublic<{ email_verified: boolean }>(
      `SELECT email_verified FROM users WHERE id = $1`,
      [u.id]
    );
    if (!verified.rows[0]?.email_verified) {
      return reply.code(403).send({ error: "email_not_verified" });
    }

    const { token, claims } = issueSession(app, reply, {
      amr: "web2",
      uid: u.id,
      email: u.email,
      roles: ["user"],
      caps: [],
    });

    return reply.send({ ok: true, token, claims });
  });

  app.get("/verify-email", async (req, reply) => {
    const { token } = (req as any).query as { token?: string };
    if (!token) return reply.code(400).send({ error: "invalid_or_expired_token" });

    const userId = await redis().get(`email_verify:${token}`);
    if (!userId) return reply.code(400).send({ error: "invalid_or_expired_token" });

    await qPublic(`UPDATE users SET email_verified = true WHERE id = $1`, [userId]);
    await redis().del(`email_verify:${token}`);

    return reply.send({ ok: true });
  });

  app.post("/resend-verification", async (req, reply) => {
    const { email } = (req as any).body as { email?: string };
    if (!email) return reply.send({ ok: true });

    const u = await findActiveUserByEmail(email);
    if (!u) return reply.send({ ok: true });

    const alreadyVerified = await qPublic<{ email_verified: boolean }>(
      `SELECT email_verified FROM users WHERE id = $1`,
      [u.id]
    );
    if (alreadyVerified.rows[0]?.email_verified) return reply.send({ ok: true });

    const oldToken = await redis().get(`email_verify_user:${u.id}`);
    if (oldToken) {
      await redis().del(`email_verify:${oldToken}`);
    }

    const newToken = crypto.randomBytes(32).toString("hex");
    await redis().set(`email_verify:${newToken}`, u.id, "EX", 86400);
    await redis().set(`email_verify_user:${u.id}`, newToken, "EX", 86400);

    try {
      await sendVerificationEmail(email, newToken);
    } catch {
      // swallow — don't leak existence
    }

    return reply.send({ ok: true });
  });
}
