import type { MigrationBuilder } from "node-pg-migrate";

export const shorthands = undefined;

export async function up(pgm: MigrationBuilder): Promise<void> {
  pgm.createTable(
    "user_wallets",
    {
      id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
      user_id: { type: "uuid", notNull: true, references: "users(id)", onDelete: "cascade" },
      chain_id: { type: "integer", notNull: true },
      address: { type: "text", notNull: true },
      created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    },
    { ifNotExists: true }
  );

  pgm.sql(`CREATE UNIQUE INDEX IF NOT EXISTS user_wallets_chain_addr_uniq ON user_wallets (chain_id, lower(address))`);
  pgm.createIndex("user_wallets", "user_id", { ifNotExists: true });
  pgm.sql(`ALTER TABLE user_wallets ENABLE ROW LEVEL SECURITY`);
  pgm.sql(`
    CREATE POLICY user_wallets_rls ON user_wallets
      USING (user_id = app.current_user_id())
      WITH CHECK (user_id = app.current_user_id())
  `);
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`DROP POLICY IF EXISTS user_wallets_rls ON user_wallets`);
  pgm.dropTable("user_wallets", { ifExists: true });
}
