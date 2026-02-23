import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { qReq } from "../lib/qreq.js";

const UUID = z.string().uuid();

const Pagination = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(50_000).default(0),
});

const PartnerKind = z.enum([
  "SUPPLIER",
  "BUYER",
  "FREIGHT_FORWARDER",
  "CUSTOMS_BROKER",
  "CARRIER",
  "OTHER",
]);

const ShipmentDirection = z.enum(["IMPORT", "EXPORT"]);
const ShipmentStatus = z.enum([
  "DRAFT",
  "QUOTING",
  "BOOKED",
  "IN_TRANSIT",
  "CUSTOMS",
  "DELIVERED",
  "CANCELLED",
]);

const CreatePartner = z.object({
  kind: PartnerKind,
  name: z.string().min(2).max(200),
  countryCode: z.string().length(2).optional(),
  email: z.string().email().max(320).optional(),
  phone: z.string().max(50).optional(),
  website: z.string().url().max(500).optional(),
  notes: z.string().max(5000).optional(),
  trustScoreInt: z.number().int().min(0).max(100).optional(),
  trustTags: z.record(z.string(), z.any()).optional(),
});

const CreateShipment = z.object({
  direction: ShipmentDirection,
  incoterm: z.string().max(20).optional(),
  commoditySummary: z.string().min(2).max(500),
  hsCode: z.string().max(32).optional(),

  originCountryCode: z.string().length(2).optional(),
  originCity: z.string().max(120).optional(),
  destinationCountryCode: z.string().length(2).optional(),
  destinationCity: z.string().max(120).optional(),

  readyDate: z.string().date().optional(),

  grossWeightKg: z.number().nonnegative().optional(),
  volumeCbm: z.number().nonnegative().optional(),

  partnerId: UUID.optional(),
  metadata: z.record(z.string(), z.any()).optional(),
});

const PatchShipment = CreateShipment.partial().extend({
  status: ShipmentStatus.optional(),
});

const CreateDocument = z.object({
  shipmentId: UUID.optional(),
  docType: z.enum([
    "COMMERCIAL_INVOICE",
    "PACKING_LIST",
    "BILL_OF_LADING",
    "AIR_WAYBILL",
    "CERTIFICATE_OF_ORIGIN",
    "INSURANCE",
    "EXPORT_DECLARATION",
    "IMPORT_ENTRY",
    "OTHER",
  ]),
  title: z.string().min(2).max(300),
  sha256Hex: z.string().regex(/^[a-f0-9]{64}$/),
  ipfsCid: z.string().max(200).optional(),
  storageUrl: z.string().url().max(2000).optional(),
  metadata: z.record(z.string(), z.any()).optional(),
});

const CreateLead = z.object({
  leadType: z.enum(["BUY", "SELL"]),
  commoditySummary: z.string().min(2).max(500),
  hsCode: z.string().max(32).optional(),
  countryCode: z.string().length(2).optional(),
  targetPrice: z.record(z.string(), z.any()).optional(),
  terms: z.record(z.string(), z.any()).optional(),
  metadata: z.record(z.string(), z.any()).optional(),
});

function hasAnyCap(req: any, caps: string[]) {
  const have = new Set((req.auth?.caps ?? []) as string[]);
  return caps.some((c) => have.has(c));
}

export async function ixxRoutes(app: FastifyInstance) {
  const requireIxxRead = async (req: any, reply: any) => {
    if (!hasAnyCap(req, ["ixx:read", "ixx:write", "ixx:admin"])) {
      return reply.code(403).send({ error: "forbidden", message: "Missing IXX capability" });
    }
  };

  const requireIxxWrite = async (req: any, reply: any) => {
    if (!hasAnyCap(req, ["ixx:write", "ixx:admin"])) {
      return reply.code(403).send({ error: "forbidden", message: "Missing IXX write capability" });
    }
  };

  // NOTE: requireTenantDb creates a tx and sets app.tenant_id/app.user_id for RLS.
  // So every query must go through qReq(req,...).
  // If requireTenantDb isn't present, RLS won't apply.
  const tenant = (app as any).requireTenantDb;

  app.get("/ping", async () => ({ ok: true, module: "ixx" }));

  // ---------------- Partners ----------------
  app.get("/partners", { preHandler: [tenant, requireIxxRead] as any }, async (req: any) => {
    const { limit, offset } = Pagination.parse(req.query ?? {});
    const r = await qReq(
      req,
      `SELECT id, kind, name, country_code, email, phone, website, trust_score_int, trust_tags, created_at, updated_at
       FROM ixx_partners
       ORDER BY created_at DESC
       LIMIT $1 OFFSET $2`,
      [limit, offset],
    );
    return r.rows;
  });

  app.post("/partners", { preHandler: [tenant, requireIxxWrite] as any }, async (req: any, reply: any) => {
    const body = CreatePartner.parse(req.body ?? {});
    const r = await qReq(
      req,
      `INSERT INTO ixx_partners (
         tenant_id, created_by_user_id, kind, name, country_code, email, phone, website, notes, trust_score_int, trust_tags
       ) VALUES (
         NULLIF(current_setting('app.tenant_id', true), '')::uuid,
         NULLIF(current_setting('app.user_id', true), '')::uuid,
         $1,$2,$3,$4,$5,$6,$7,$8,$9
       )
       RETURNING id, kind, name, created_at`,
      [
        body.kind,
        body.name,
        body.countryCode ?? null,
        body.email ?? null,
        body.phone ?? null,
        body.website ?? null,
        body.notes ?? null,
        body.trustScoreInt ?? 0,
        body.trustTags ?? {},
      ],
    );

    await qReq(
      req,
      `INSERT INTO ixx_audit_log (tenant_id, actor_user_id, action, entity_type, entity_id, ip, user_agent, details)
       VALUES (
         NULLIF(current_setting('app.tenant_id', true), '')::uuid,
         NULLIF(current_setting('app.user_id', true), '')::uuid,
         'partner.create','partner',$1,$2,$3,$4
       )`,
      [r.rows[0].id, req.ip ?? null, req.headers["user-agent"] ?? null, { kind: body.kind }],
    );

    return reply.code(201).send(r.rows[0]);
  });

  // ---------------- Shipments ----------------
  app.get("/shipments", { preHandler: [tenant, requireIxxRead] as any }, async (req: any) => {
    const { limit, offset } = Pagination.parse(req.query ?? {});
    const r = await qReq(
      req,
      `SELECT id, direction, status, incoterm, commodity_summary, hs_code,
              origin_country_code, origin_city, destination_country_code, destination_city,
              ready_date, etd, eta, gross_weight_kg, volume_cbm, partner_id, metadata,
              created_at, updated_at
       FROM ixx_shipments
       ORDER BY created_at DESC
       LIMIT $1 OFFSET $2`,
      [limit, offset],
    );
    return r.rows;
  });

  app.post("/shipments", { preHandler: [tenant, requireIxxWrite] as any }, async (req: any, reply: any) => {
    const body = CreateShipment.parse(req.body ?? {});
    const r = await qReq(
      req,
      `INSERT INTO ixx_shipments (
         tenant_id, created_by_user_id,
         direction, incoterm, commodity_summary, hs_code,
         origin_country_code, origin_city, destination_country_code, destination_city,
         ready_date, gross_weight_kg, volume_cbm, partner_id, metadata
       ) VALUES (
         NULLIF(current_setting('app.tenant_id', true), '')::uuid,
         NULLIF(current_setting('app.user_id', true), '')::uuid,
         $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14
       )
       RETURNING id, direction, status, commodity_summary, created_at`,
      [
        body.direction,
        body.incoterm ?? null,
        body.commoditySummary,
        body.hsCode ?? null,
        body.originCountryCode ?? null,
        body.originCity ?? null,
        body.destinationCountryCode ?? null,
        body.destinationCity ?? null,
        body.readyDate ?? null,
        body.grossWeightKg ?? null,
        body.volumeCbm ?? null,
        body.partnerId ?? null,
        body.metadata ?? {},
      ],
    );

    await qReq(
      req,
      `INSERT INTO ixx_audit_log (tenant_id, actor_user_id, action, entity_type, entity_id, ip, user_agent, details)
       VALUES (
         NULLIF(current_setting('app.tenant_id', true), '')::uuid,
         NULLIF(current_setting('app.user_id', true), '')::uuid,
         'shipment.create','shipment',$1,$2,$3,$4
       )`,
      [r.rows[0].id, req.ip ?? null, req.headers["user-agent"] ?? null, { direction: body.direction }],
    );

    return reply.code(201).send(r.rows[0]);
  });

  app.patch("/shipments/:id", { preHandler: [tenant, requireIxxWrite] as any }, async (req: any, reply: any) => {
    const id = UUID.parse(String(req.params.id));
    const body = PatchShipment.parse(req.body ?? {});
    const r = await qReq(
      req,
      `UPDATE ixx_shipments
       SET
         direction = COALESCE($2, direction),
         status = COALESCE($3, status),
         incoterm = COALESCE($4, incoterm),
         commodity_summary = COALESCE($5, commodity_summary),
         hs_code = COALESCE($6, hs_code),
         origin_country_code = COALESCE($7, origin_country_code),
         origin_city = COALESCE($8, origin_city),
         destination_country_code = COALESCE($9, destination_country_code),
         destination_city = COALESCE($10, destination_city),
         ready_date = COALESCE($11, ready_date),
         gross_weight_kg = COALESCE($12, gross_weight_kg),
         volume_cbm = COALESCE($13, volume_cbm),
         partner_id = COALESCE($14, partner_id),
         metadata = COALESCE($15, metadata),
         updated_at = now()
       WHERE id = $1
       RETURNING id, direction, status, updated_at`,
      [
        id,
        body.direction ?? null,
        body.status ?? null,
        body.incoterm ?? null,
        body.commoditySummary ?? null,
        body.hsCode ?? null,
        body.originCountryCode ?? null,
        body.originCity ?? null,
        body.destinationCountryCode ?? null,
        body.destinationCity ?? null,
        body.readyDate ?? null,
        body.grossWeightKg ?? null,
        body.volumeCbm ?? null,
        body.partnerId ?? null,
        body.metadata ?? null,
      ],
    );

    if ((r.rowCount ?? 0) === 0) return reply.code(404).send({ error: "not_found" });

    await qReq(
      req,
      `INSERT INTO ixx_audit_log (tenant_id, actor_user_id, action, entity_type, entity_id, ip, user_agent, details)
       VALUES (
         NULLIF(current_setting('app.tenant_id', true), '')::uuid,
         NULLIF(current_setting('app.user_id', true), '')::uuid,
         'shipment.update','shipment',$1,$2,$3,$4
       )`,
      [id, req.ip ?? null, req.headers["user-agent"] ?? null, { patchKeys: Object.keys(body) }],
    );

    return r.rows[0];
  });

  // ---------------- Documents ----------------
  app.get("/documents", { preHandler: [tenant, requireIxxRead] as any }, async (req: any) => {
    const { limit, offset } = Pagination.parse(req.query ?? {});
    const r = await qReq(
      req,
      `SELECT id, shipment_id, doc_type, title, sha256_hex, ipfs_cid, storage_url, metadata, created_at
       FROM ixx_documents
       ORDER BY created_at DESC
       LIMIT $1 OFFSET $2`,
      [limit, offset],
    );
    return r.rows;
  });

  app.post("/documents", { preHandler: [tenant, requireIxxWrite] as any }, async (req: any, reply: any) => {
    const body = CreateDocument.parse(req.body ?? {});
    const r = await qReq(
      req,
      `INSERT INTO ixx_documents (
         tenant_id, created_by_user_id, shipment_id, doc_type, title, sha256_hex, ipfs_cid, storage_url, metadata
       ) VALUES (
         NULLIF(current_setting('app.tenant_id', true), '')::uuid,
         NULLIF(current_setting('app.user_id', true), '')::uuid,
         $1,$2,$3,$4,$5,$6,$7,$8
       )
       RETURNING id, doc_type, title, created_at`,
      [
        body.shipmentId ?? null,
        body.docType,
        body.title,
        body.sha256Hex,
        body.ipfsCid ?? null,
        body.storageUrl ?? null,
        body.metadata ?? {},
      ],
    );

    await qReq(
      req,
      `INSERT INTO ixx_audit_log (tenant_id, actor_user_id, action, entity_type, entity_id, ip, user_agent, details)
       VALUES (
         NULLIF(current_setting('app.tenant_id', true), '')::uuid,
         NULLIF(current_setting('app.user_id', true), '')::uuid,
         'document.create','document',$1,$2,$3,$4
       )`,
      [r.rows[0].id, req.ip ?? null, req.headers["user-agent"] ?? null, { docType: body.docType }],
    );

    return reply.code(201).send(r.rows[0]);
  });

  // ---------------- Leads ----------------
  app.get("/leads", { preHandler: [tenant, requireIxxRead] as any }, async (req: any) => {
    const { limit, offset } = Pagination.parse(req.query ?? {});
    const r = await qReq(
      req,
      `SELECT id, lead_type, status, commodity_summary, hs_code, country_code, target_price, terms, created_at, updated_at
       FROM ixx_trade_leads
       ORDER BY created_at DESC
       LIMIT $1 OFFSET $2`,
      [limit, offset],
    );
    return r.rows;
  });

  app.post("/leads", { preHandler: [tenant, requireIxxWrite] as any }, async (req: any, reply: any) => {
    const body = CreateLead.parse(req.body ?? {});
    const r = await qReq(
      req,
      `INSERT INTO ixx_trade_leads (
         tenant_id, created_by_user_id, lead_type, commodity_summary, hs_code, country_code, target_price, terms, metadata
       ) VALUES (
         NULLIF(current_setting('app.tenant_id', true), '')::uuid,
         NULLIF(current_setting('app.user_id', true), '')::uuid,
         $1,$2,$3,$4,$5,$6,$7,$8
       )
       RETURNING id, lead_type, status, commodity_summary, created_at`,
      [
        body.leadType,
        body.commoditySummary,
        body.hsCode ?? null,
        body.countryCode ?? null,
        body.targetPrice ?? {},
        body.terms ?? {},
        body.metadata ?? {},
      ],
    );

    await qReq(
      req,
      `INSERT INTO ixx_audit_log (tenant_id, actor_user_id, action, entity_type, entity_id, ip, user_agent, details)
       VALUES (
         NULLIF(current_setting('app.tenant_id', true), '')::uuid,
         NULLIF(current_setting('app.user_id', true), '')::uuid,
         'lead.create','lead',$1,$2,$3,$4
       )`,
      [r.rows[0].id, req.ip ?? null, req.headers["user-agent"] ?? null, { leadType: body.leadType }],
    );

    return reply.code(201).send(r.rows[0]);
  });
}