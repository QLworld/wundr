import type { MigrationBuilder } from "node-pg-migrate";

export const shorthands = undefined;

export async function up(pgm: MigrationBuilder): Promise<void> {
  // Audit log for admin actions (tenant-scoped, nullable tenant for super-admin ops)
  pgm.createTable(
    "admin_audit_log",
    {
      id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
      tenant_id: { type: "uuid", references: "tenants(id)", onDelete: "SET NULL" },
      actor_user_id: { type: "uuid", references: "users(id)", onDelete: "SET NULL" },
      action: { type: "text", notNull: true },
      entity_type: { type: "text" },
      entity_id: { type: "uuid" },
      ip: { type: "text" },
      user_agent: { type: "text" },
      details: { type: "jsonb", notNull: true, default: pgm.func("'{}'::jsonb") },
      created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    },
    { ifNotExists: true }
  );

  pgm.createIndex("admin_audit_log", ["tenant_id", "created_at"], {
    name: "admin_audit_log_tenant_created_idx",
    order: { created_at: "DESC" },
  });

  pgm.createIndex("admin_audit_log", ["actor_user_id", "created_at"], {
    name: "admin_audit_log_actor_created_idx",
    order: { created_at: "DESC" },
  });

  // User roles: grants a named role to a user, optionally recorded by a granting admin
  pgm.createTable(
    "user_roles",
    {
      id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
      user_id: { type: "uuid", notNull: true, references: "users(id)", onDelete: "CASCADE" },
      role: { type: "text", notNull: true },
      granted_by_user_id: { type: "uuid", references: "users(id)", onDelete: "SET NULL" },
      granted_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    },
    { ifNotExists: true }
  );

  pgm.addConstraint("user_roles", "user_roles_user_role_uniq", {
    unique: ["user_id", "role"],
  });
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  pgm.dropTable("user_roles", { ifExists: true });
  pgm.dropTable("admin_audit_log", { ifExists: true });
}
