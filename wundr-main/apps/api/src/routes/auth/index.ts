import type { FastifyInstance } from "fastify";
import { authWeb2Routes } from "./web2.js";
import { authWeb3Routes } from "./web3.js";
import { authWalletRoutes } from "./wallets.js";
import { addToBlocklist } from "../../lib/redis.js";

export async function authRoutes(app: FastifyInstance) {
  await app.register(authWeb2Routes, { prefix: "/web2" });
  await app.register(authWeb3Routes, { prefix: "/web3" });

  // wallet management lives with web3 routes, but is user-authenticated
  await app.register(authWalletRoutes, { prefix: "/web3" });

  app.post("/logout", { preHandler: [(app as any).requireAuth] }, async (req: any, reply: any) => {
    const jti = req.auth?.raw?.jti as string | undefined;
    const exp = req.auth?.raw?.exp as number | undefined;

    if (jti && exp) {
      const ttl = exp - Math.floor(Date.now() / 1000);
      if (ttl > 0) {
        try {
          await addToBlocklist(jti, ttl);
        } catch {
          return reply.code(503).send({ error: "blocklist_unavailable" });
        }
      }
    }

    return reply.send({ ok: true });
  });
}
