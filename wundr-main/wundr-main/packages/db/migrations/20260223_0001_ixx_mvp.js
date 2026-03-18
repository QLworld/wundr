export const shorthands = undefined;

export async function up(pgm) {
  pgm.sql(`
    CREATE EXTENSION IF NOT EXISTS pgcrypto;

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
      storage_url text,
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
      target_price jsonb NOT NULL DEFAULT '{}'::jsonb,
      terms jsonb NOT NULL DEFAULT '{}'::jsonb,

      metadata jsonb NOT NULL DEFAULT '{}'::jsonb,

      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );

    CREATE INDEX IF NOT EXISTS ixx_trade_leads_tenant_status_created_idx
      ON ixx_trade_leads (tenant_id, status, created_at DESC);

    CREATE TABLE IF NOT EXISTS ixx_audit_log (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      actor_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,

      action text NOT NULL,
      entity_type text NOT NULL,
      entity_id uuid,
      ip inet,
      user_agent text,

      details jsonb NOT NULL DEFAULT '{}'::jsonb,
      created_at timestamptz NOT NULL DEFAULT now()
    );

    CREATE INDEX IF NOT EXISTS ixx_audit_log_tenant_created_idx
      ON ixx_audit_log (tenant_id, created_at DESC);

    -- RLS enabled
    ALTER TABLE ixx_partners ENABLE ROW LEVEL SECURITY;
    ALTER TABLE ixx_shipments ENABLE ROW LEVEL SECURITY;
    ALTER TABLE ixx_documents ENABLE ROW LEVEL SECURITY;
    ALTER TABLE ixx_trade_leads ENABLE ROW LEVEL SECURITY;
    ALTER TABLE ixx_audit_log ENABLE ROW LEVEL SECURITY;

    -- Policies assume rlsPlugin sets app.tenant_id + app.user_id
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename='ixx_partners' AND policyname='ixx_partners_tenant') THEN
        EXECUTE $p$
          CREATE POLICY ixx_partners_tenant ON ixx_partners
          USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
          WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
        $p$;
      END IF;

      IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename='ixx_shipments' AND policyname='ixx_shipments_tenant') THEN
        EXECUTE $p$
          CREATE POLICY ixx_shipments_tenant ON ixx_shipments
          USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
          WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
        $p$;
      END IF;

      IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename='ixx_documents' AND policyname='ixx_documents_tenant') THEN
        EXECUTE $p$
          CREATE POLICY ixx_documents_tenant ON ixx_documents
          USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
          WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
        $p$;
      END IF;

      IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename='ixx_trade_leads' AND policyname='ixx_trade_leads_tenant') THEN
        EXECUTE $p$
          CREATE POLICY ixx_trade_leads_tenant ON ixx_trade_leads
          USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
          WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
        $p$;
      END IF;

      IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename='ixx_audit_log' AND policyname='ixx_audit_log_tenant') THEN
        EXECUTE $p$
          CREATE POLICY ixx_audit_log_tenant ON ixx_audit_log
          USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
          WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
        $p$;
      END IF;
    END $$;
  `);
}

export async function down(pgm) {
  pgm.sql(`
    DROP TABLE IF EXISTS ixx_audit_log;
    DROP TABLE IF EXISTS ixx_documents;
    DROP TABLE IF EXISTS ixx_trade_leads;
    DROP TABLE IF EXISTS ixx_shipments;
    DROP TABLE IF EXISTS ixx_partners;
  `);
}