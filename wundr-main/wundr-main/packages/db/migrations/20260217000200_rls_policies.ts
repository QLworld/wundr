import type { MigrationBuilder } from "node-pg-migrate";

export const shorthands = undefined;

async function tableExists(pgm: MigrationBuilder, name: string): Promise<boolean> {
  const res = await pgm.db.query(
    `
    SELECT EXISTS (
      SELECT 1
      FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind = 'r'
        AND n.nspname = 'public'
        AND c.relname = $1
    ) AS exists;
    `,
    [name]
  );
  return Boolean(res.rows?.[0]?.exists);
}

async function enableTenantRls(pgm: MigrationBuilder, table: string): Promise<void> {
  if (!(await tableExists(pgm, table))) return;

  pgm.sql(`ALTER TABLE "public"."${table}" ENABLE ROW LEVEL SECURITY;`);

  pgm.sql(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_policies
        WHERE schemaname = 'public'
          AND tablename = '${table}'
          AND policyname = '${table}_tenant_isolation'
      ) THEN
        EXECUTE format(
          'CREATE POLICY %I ON %I.%I USING (tenant_id = app.current_tenant_id()) WITH CHECK (tenant_id = app.current_tenant_id())',
          '${table}_tenant_isolation',
          'public',
          '${table}'
        );
      END IF;
    END
    $$;
  `);
}

async function disableTenantRls(pgm: MigrationBuilder, table: string): Promise<void> {
  if (!(await tableExists(pgm, table))) return;

  pgm.sql(`DROP POLICY IF EXISTS "${table}_tenant_isolation" ON "public"."${table}";`);
  pgm.sql(`ALTER TABLE "public"."${table}" DISABLE ROW LEVEL SECURITY;`);
}

const TENANT_TABLES = [
  "media_assets",
  "events",
  "event_ticket_types",
  "orders",
  "order_items",
  "event_attendees",
  "courses",
  "course_lessons",
  "course_enrollments",
  "course_progress",
  "conversations",
  "conversation_members",
  "messages",
  "adventure_logs",
  "adventure_log_media",
  "vendor_profiles",
  "marketplace_items",
  "marketplace_item_media",
  "marketplace_reviews",
] as const;

export async function up(pgm: MigrationBuilder): Promise<void> {
  for (const t of TENANT_TABLES) {
    await enableTenantRls(pgm, t);
  }
  // tenant_memberships intentionally excluded (common bootstrap pattern)
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  for (const t of TENANT_TABLES) {
    await disableTenantRls(pgm, t);
  }
}
