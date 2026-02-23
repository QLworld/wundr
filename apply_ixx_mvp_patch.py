#!/usr/bin/env python3
"""
apply_ixx_mvp_patch.py

Clones KozMikVibes/wundr and applies the IXX MVP (schema + API routes + minimal web page).

Usage:
  python3 apply_ixx_mvp_patch.py

Then:
  cd wundr_ixx
  pnpm install
  docker compose up -d --build
  # run migrations (see notes below)
"""

from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path

REPO_URL = "https://github.com/KozMikVibes/wundr.git"
OUT_DIR = Path("wundr_ixx").resolve()

def run(cmd: list[str], cwd: Path | None = None) -> None:
    print("+", " ".join(cmd))
    subprocess.check_call(cmd, cwd=str(cwd) if cwd else None)

def write(path: Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content, encoding="utf-8")

def patch_app_ts(app_ts_path: Path) -> None:
    s = app_ts_path.read_text(encoding="utf-8")
    if 'import { ixxRoutes }' not in s:
        # Add import near other route imports
        marker = 'import { adventureRoutes } from "./routes/adventure.js";'
        if marker not in s:
            raise RuntimeError("Unexpected apps/api/src/app.ts format; cannot locate import marker.")
        s = s.replace(marker, marker + ' import { ixxRoutes } from "./routes/ixx.js";')
    if "await app.register(ixxRoutes" not in s:
        # Register near other protected routes
        insert_after = 'await app.register(adventureRoutes, { prefix: "/wanderlust" });'
        if insert_after not in s:
            raise RuntimeError("Unexpected apps/api/src/app.ts format; cannot locate register marker.")
        s = s.replace(
            insert_after,
            insert_after + ' await app.register(ixxRoutes, { prefix: "/ixx" });'
        )
    app_ts_path.write_text(s, encoding="utf-8")

def main() -> None:
    if OUT_DIR.exists():
        shutil.rmtree(OUT_DIR)

    run(["git", "clone", REPO_URL, str(OUT_DIR)])

    # --- Add IXX migration (SQL, idempotent) ---
    write(
        OUT_DIR / "apps" / "api" / "migrations" / "20260222_0001_ixx_mvp.sql",
        MIGRATION_SQL
    )

    # --- Add IXX API module ---
    write(
        OUT_DIR / "apps" / "api" / "src" / "routes" / "ixx.ts",
        IXX_ROUTE_TS
    )

    # --- Add IXX domain types/helpers (adapter stubs, hardened by design) ---
    write(
        OUT_DIR / "apps" / "api" / "src" / "lib" / "ixx" / "types.ts",
        IXX_TYPES_TS
    )
    write(
        OUT_DIR / "apps" / "api" / "src" / "lib" / "ixx" / "adapters.ts",
        IXX_ADAPTERS_TS
    )

    # --- Patch API app.ts to mount /ixx ---
    patch_app_ts(OUT_DIR / "apps" / "api" / "src" / "app.ts")

    # --- Minimal web page for /ixx ---
    write(
        OUT_DIR / "apps" / "web" / "app" / "ixx" / "page.tsx",
        WEB_IXX_PAGE
    )

    # --- Done ---
    print("\n✅ IXX MVP patch applied.")
    print("Next:")
    print(f"  cd {OUT_DIR.name}")
    print("  pnpm install")
    print("  docker compose up -d --build")
    print("  # run migrations (see note below)")

MIGRATION_SQL = r"""
-- 20260222_0001_ixx_mvp.sql
-- IXX MVP: tenant-scoped import/export ops + intelligence audit log
-- Safe to run multiple times.

BEGIN;

-- Extensions (idempotent)
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ------------------------------------------------------------
-- Core tables
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS ixx_partners (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  created_by_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,

  kind text NOT NULL CHECK (kind IN ('SUPPLIER','BUYER','FREIGHT_FORWARDER','CUSTOMS_BROKER','CARRIER','OTHER')),
  name text NOT NULL,
  country_code text,
  email text,
  phone text,
  website text,
  notes text,

  trust_score_int smallint NOT NULL DEFAULT 0 CHECK (trust_score_int BETWEEN 0 AND 100),
  trust_tags jsonb NOT NULL DEFAULT '{}'::jsonb,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ixx_partners_tenant_created_idx
  ON ixx_partners (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS ixx_shipments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  created_by_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,

  direction text NOT NULL CHECK (direction IN ('IMPORT','EXPORT')),
  status text NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT','QUOTING','BOOKED','IN_TRANSIT','CUSTOMS','DELIVERED','CANCELLED')),

  incoterm text,
  commodity_summary text NOT NULL,
  hs_code text,

  origin_country_code text,
  origin_city text,
  destination_country_code text,
  destination_city text,

  ready_date date,
  etd date,
  eta date,

  gross_weight_kg numeric(12,3),
  volume_cbm numeric(12,3),

  partner_id uuid REFERENCES ixx_partners(id) ON DELETE SET NULL,

  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ixx_shipments_tenant_status_created_idx
  ON ixx_shipments (tenant_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS ixx_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  created_by_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,

  shipment_id uuid REFERENCES ixx_shipments(id) ON DELETE CASCADE,

  doc_type text NOT NULL CHECK (doc_type IN (
    'COMMERCIAL_INVOICE','PACKING_LIST','BILL_OF_LADING','AIR_WAYBILL','CERTIFICATE_OF_ORIGIN',
    'INSURANCE','EXPORT_DECLARATION','IMPORT_ENTRY','OTHER'
  )),
  title text NOT NULL,
  sha256_hex text NOT NULL CHECK (length(sha256_hex) = 64),
  ipfs_cid text,
  storage_url text, -- optional (phase-2: presigned uploads)
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,

  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ixx_documents_tenant_created_idx
  ON ixx_documents (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS ixx_trade_leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  created_by_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,

  lead_type text NOT NULL CHECK (lead_type IN ('BUY','SELL')),
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','IN_NEGOTIATION','CLOSED','CANCELLED')),

  commodity_summary text NOT NULL,
  hs_code text,

  country_code text,
  target_price jsonb NOT NULL DEFAULT '{}'::jsonb, -- {currency, amount, unit}
  terms jsonb NOT NULL DEFAULT '{}'::jsonb,        -- {incoterm, moq, payment_terms}

  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ixx_trade_leads_tenant_status_created_idx
  ON ixx_trade_leads (tenant_id, status, created_at DESC);

-- Intelligence / audit log (tenant-scoped)
CREATE TABLE IF NOT EXISTS ixx_audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  actor_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,

  action text NOT NULL,           -- e.g., "shipment.create"
  entity_type text NOT NULL,      -- "shipment" | "partner" | ...
  entity_id uuid,
  ip inet,
  user_agent text,

  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ixx_audit_log_tenant_created_idx
  ON ixx_audit_log (tenant_id, created_at DESC);

-- ------------------------------------------------------------
-- Row Level Security (RLS)
-- ------------------------------------------------------------
-- These policies assume request-scoped tx sets:
--   app.tenant_id (uuid string) and app.user_id (uuid string)
-- via set_config(), which your rls plugin already does. :contentReference[oaicite:10]{index=10}

ALTER TABLE ixx_partners ENABLE ROW LEVEL SECURITY;
ALTER TABLE ixx_shipments ENABLE ROW LEVEL SECURITY;
ALTER TABLE ixx_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE ixx_trade_leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE ixx_audit_log ENABLE ROW LEVEL SECURITY;

-- Helper expression: current tenant id from GUC
-- (Use current_setting(..., true) to avoid errors when unset)
DO $$
BEGIN
  -- Partners
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'ixx_partners' AND policyname = 'ixx_partners_tenant_isolation'
  ) THEN
    EXECUTE $p$
      CREATE POLICY ixx_partners_tenant_isolation ON ixx_partners
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    $p$;
  END IF;

  -- Shipments
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'ixx_shipments' AND policyname = 'ixx_shipments_tenant_isolation'
  ) THEN
    EXECUTE $p$
      CREATE POLICY ixx_shipments_tenant_isolation ON ixx_shipments
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    $p$;
  END IF;

  -- Documents
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'ixx_documents' AND policyname = 'ixx_documents_tenant_isolation'
  ) THEN
    EXECUTE $p$
      CREATE POLICY ixx_documents_tenant_isolation ON ixx_documents
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    $p$;
  END IF;

  -- Leads
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'ixx_trade_leads' AND policyname = 'ixx_trade_leads_tenant_isolation'
  ) THEN
    EXECUTE $p$
      CREATE POLICY ixx_trade_leads_tenant_isolation ON ixx_trade_leads
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    $p$;
  END IF;

  -- Audit
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'ixx_audit_log' AND policyname = 'ixx_audit_log_tenant_isolation'
  ) THEN
    EXECUTE $p$
      CREATE POLICY ixx_audit_log_tenant_isolation ON ixx_audit_log
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    $p$;
  END IF;
END $$;

COMMIT;
"""

IXX_TYPES_TS = r"""
import { z } from "zod";

export const UUID = z.string().uuid();

export const Pagination = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(50_000).default(0),
});

export const PartnerKind = z.enum([
  "SUPPLIER",
  "BUYER",
  "FREIGHT_FORWARDER",
  "CUSTOMS_BROKER",
  "CARRIER",
  "OTHER",
]);

export const ShipmentDirection = z.enum(["IMPORT", "EXPORT"]);
export const ShipmentStatus = z.enum([
  "DRAFT",
  "QUOTING",
  "BOOKED",
  "IN_TRANSIT",
  "CUSTOMS",
  "DELIVERED",
  "CANCELLED",
]);

export const LeadType = z.enum(["BUY", "SELL"]);
export const LeadStatus = z.enum(["OPEN", "IN_NEGOTIATION", "CLOSED", "CANCELLED"]);

export const CreatePartner = z.object({
  kind: PartnerKind,
  name: z.string().min(2).max(200),
  countryCode: z.string().min(2).max(2).optional(),
  email: z.string().email().max(320).optional(),
  phone: z.string().max(50).optional(),
  website: z.string().url().max(500).optional(),
  notes: z.string().max(5000).optional(),
  trustScoreInt: z.number().int().min(0).max(100).optional(),
  trustTags: z.record(z.string(), z.any()).optional(),
});

export const CreateShipment = z.object({
  direction: ShipmentDirection,
  incoterm: z.string().max(20).optional(),
  commoditySummary: z.string().min(2).max(500),
  hsCode: z.string().max(32).optional(),

  originCountryCode: z.string().min(2).max(2).optional(),
  originCity: z.string().max(120).optional(),
  destinationCountryCode: z.string().min(2).max(2).optional(),
  destinationCity: z.string().max(120).optional(),

  readyDate: z.string().date().optional(),

  grossWeightKg: z.number().nonnegative().optional(),
  volumeCbm: z.number().nonnegative().optional(),

  partnerId: UUID.optional(),
  metadata: z.record(z.string(), z.any()).optional(),
});

export const PatchShipment = CreateShipment.partial().extend({
  status: ShipmentStatus.optional(),
});

export const CreateLead = z.object({
  leadType: LeadType,
  commoditySummary: z.string().min(2).max(500),
  hsCode: z.string().max(32).optional(),
  countryCode: z.string().min(2).max(2).optional(),
  targetPrice: z.record(z.string(), z.any()).optional(),
  terms: z.record(z.string(), z.any()).optional(),
  metadata: z.record(z.string(), z.any()).optional(),
});

export const CreateDocument = z.object({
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
"""

IXX_ADAPTERS_TS = r"""
/**
 * IXX Adapter layer (MVP stubs)
 *
 * Goal: keep IXX core clean while you plug in vetted providers.
 * - Shipping: carrier/forwarder, tracking, port/terminal status
 * - Compliance: HS classification, denied party screening, sanctions
 * - Intel: OSINT, threat intel, fraud signals
 *
 * MVP: interfaces + registry; implementations come in Phase 2.
 */

export type AdapterName =
  | "shipping.tracking"
  | "compliance.hs"
  | "compliance.denied_parties"
  | "intel.osint";

export type Adapter<TCfg extends object = any> = {
  name: AdapterName;
  version: string;
  // validate provider config at the boundary
  validateConfig: (cfg: unknown) => { ok: true; cfg: TCfg } | { ok: false; error: string };
};

export class AdapterRegistry {
  private readonly m = new Map<AdapterName, Adapter>();

  register(a: Adapter): void {
    this.m.set(a.name, a);
  }

  get(name: AdapterName): Adapter | undefined {
    return this.m.get(name);
  }

  list(): Adapter[] {
    return [...this.m.values()];
  }
}

// Export a process-wide registry (you can DI later)
export const registry = new AdapterRegistry();
"""

IXX_ROUTE_TS = r"""
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { qReq } from "../lib/db.js";
import {
  UUID,
  Pagination,
  CreatePartner,
  CreateShipment,
  PatchShipment,
  CreateLead,
  CreateDocument,
} from "../lib/ixx/types.js";

function mustCap(req: any, caps: string[]) {
  const have = new Set((req.auth?.caps ?? []) as string[]);
  return caps.some((c) => have.has(c));
}

export async function ixxRoutes(app: FastifyInstance) {
  // Read-only: ixx:read OR ixx:write OR ixx:admin
  const requireIxxRead = async (req: any, reply: any) => {
    if (!mustCap(req, ["ixx:read", "ixx:write", "ixx:admin"])) {
      return reply.code(403).send({ error: "forbidden", message: "Missing IXX capability" });
    }
  };

  // Write: ixx:write OR ixx:admin
  const requireIxxWrite = async (req: any, reply: any) => {
    if (!mustCap(req, ["ixx:write", "ixx:admin"])) {
      return reply.code(403).send({ error: "forbidden", message: "Missing IXX write capability" });
    }
  };

  // ------------------------------------------------------------
  // Partners
  // ------------------------------------------------------------
  app.get(
    "/partners",
    { preHandler: [app.requireTenantDb, requireIxxRead] as any },
    async (req: any) => {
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
    },
  );

  app.post(
    "/partners",
    { preHandler: [app.requireTenantDb, requireIxxWrite] as any },
    async (req: any, reply: any) => {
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
    },
  );

  // ------------------------------------------------------------
  // Shipments
  // ------------------------------------------------------------
  app.get(
    "/shipments",
    { preHandler: [app.requireTenantDb, requireIxxRead] as any },
    async (req: any) => {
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
    },
  );

  app.get(
    "/shipments/:id",
    { preHandler: [app.requireTenantDb, requireIxxRead] as any },
    async (req: any, reply: any) => {
      const id = UUID.parse(String(req.params.id));
      const r = await qReq(
        req,
        `SELECT *
         FROM ixx_shipments
         WHERE id = $1
         LIMIT 1`,
        [id],
      );
      if ((r.rowCount ?? 0) == 0) return reply.code(404).send({ error: "not_found" });
      return r.rows[0];
    },
  );

  app.post(
    "/shipments",
    { preHandler: [app.requireTenantDb, requireIxxWrite] as any },
    async (req: any, reply: any) => {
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
    },
  );

  app.patch(
    "/shipments/:id",
    { preHandler: [app.requireTenantDb, requireIxxWrite] as any },
    async (req: any, reply: any) => {
      const id = UUID.parse(String(req.params.id));
      const body = PatchShipment.parse(req.body ?? {});

      // Optimistic update: set only provided fields.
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
    },
  );

  // ------------------------------------------------------------
  // Trade Leads
  // ------------------------------------------------------------
  app.get(
    "/leads",
    { preHandler: [app.requireTenantDb, requireIxxRead] as any },
    async (req: any) => {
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
    },
  );

  app.post(
    "/leads",
    { preHandler: [app.requireTenantDb, requireIxxWrite] as any },
    async (req: any, reply: any) => {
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
    },
  );

  // ------------------------------------------------------------
  // Documents
  // ------------------------------------------------------------
  app.get(
    "/documents",
    { preHandler: [app.requireTenantDb, requireIxxRead] as any },
    async (req: any) => {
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
    },
  );

  app.post(
    "/documents",
    { preHandler: [app.requireTenantDb, requireIxxWrite] as any },
    async (req: any, reply: any) => {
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
    },
  );
}
"""

WEB_IXX_PAGE = r"""
export default function IxxPage() {
  return (
    <main style={{ padding: 24 }}>
      <h1>IXX — Import/Export Exchange</h1>
      <p>
        Tenant-scoped import/export ops + intelligence utilities.
      </p>

      <ul>
        <li>Shipments (import/export lifecycle)</li>
        <li>Partners (suppliers, buyers, forwarders, brokers)</li>
        <li>Documents (hash + optional IPFS CID)</li>
        <li>Trade Leads (buy/sell pipeline)</li>
        <li>Audit Log (intel-grade traceability)</li>
      </ul>

      <p style={{ marginTop: 16 }}>
        API base: <code>/ixx</code>
      </p>
    </main>
  );
}
"""

if __name__ == "__main__":
    main()
