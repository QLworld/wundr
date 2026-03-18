import type { MigrationBuilder } from "node-pg-migrate";

export const shorthands = undefined;

/**
 * 20260217000500_learn
 *
 * Why this exists:
 * - Prior version attempted to read migrations/sql/001_learn.sql, which is missing in repo.
 * - This migration now embeds the SQL directly to avoid filesystem coupling.
 *
 * Notes:
 * - Idempotent where possible (IF NOT EXISTS / guarded DO blocks).
 * - Uses tenant_id + RLS compatibility by including tenant_id columns.
 */
const LEARN_SQL = `
  -- Reusable lessons library (optional concept)
  CREATE TABLE IF NOT EXISTS lessons (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,

    title text NOT NULL,
    summary text,
    body text,

    content_type text NOT NULL DEFAULT 'text', -- text|markdown|video|link|etc
    source_url text,
    duration_seconds integer,

    cover_asset_id uuid REFERENCES media_assets(id) ON DELETE SET NULL,

    tags text[] NOT NULL DEFAULT ARRAY[]::text[],
    metadata jsonb NOT NULL DEFAULT '{}'::jsonb,

    created_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
  );

  -- Helpful indexes
  CREATE INDEX IF NOT EXISTS idx_lessons_tenant_time
    ON lessons (tenant_id, created_at DESC);

  CREATE INDEX IF NOT EXISTS idx_lessons_tenant_type
    ON lessons (tenant_id, content_type);

  CREATE INDEX IF NOT EXISTS idx_lessons_tags
    ON lessons USING GIN (tags);

  -- Ensure updated_at can be maintained by app-layer; optional trigger could be added later.
`;

export async function up(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(LEARN_SQL);

  // If you want lessons under tenant RLS, enable RLS + policy idempotently.
  // This matches your earlier RLS strategy (tenant_id = app.current_tenant_id()).
  pgm.sql(`
    DO $$
    BEGIN
      IF EXISTS (
        SELECT 1 FROM pg_catalog.pg_class c
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname='public' AND c.relname='lessons' AND c.relkind='r'
      ) THEN
        EXECUTE 'ALTER TABLE public.lessons ENABLE ROW LEVEL SECURITY';
      END IF;
    END
    $$;
  `);

  pgm.sql(`
    DO $$
    BEGIN
      IF EXISTS (
        SELECT 1
        FROM pg_catalog.pg_class c
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname='public' AND c.relname='lessons' AND c.relkind='r'
      )
      AND NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_policies
        WHERE schemaname='public'
          AND tablename='lessons'
          AND policyname='lessons_tenant_isolation'
      )
      THEN
        EXECUTE 'CREATE POLICY lessons_tenant_isolation ON public.lessons
                 USING (tenant_id = app.current_tenant_id())
                 WITH CHECK (tenant_id = app.current_tenant_id())';
      END IF;
    END
    $$;
  `);
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  // Drop policy/rls safely, then table
  pgm.sql(`DROP POLICY IF EXISTS lessons_tenant_isolation ON public.lessons;`);
  pgm.sql(`ALTER TABLE IF EXISTS public.lessons DISABLE ROW LEVEL SECURITY;`);
  pgm.dropTable("lessons", { ifExists: true });
}
