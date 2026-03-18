import type { MigrationBuilder } from "node-pg-migrate";

export const shorthands = undefined;

export async function up(pgm: MigrationBuilder): Promise<void> {
  // Enum for purchase lifecycle
  pgm.createType("purchase_status", ["PENDING", "VERIFYING", "CONFIRMED", "FAILED", "REFUNDED"], {
    ifNotExists: true,
  });

  // Payment rails: per-tenant config of supported crypto rails
  pgm.createTable(
    "payment_rails",
    {
      id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
      tenant_id: { type: "uuid", notNull: true, references: "tenants(id)", onDelete: "cascade" },
      rail: { type: "text", notNull: true },
      chain_id: { type: "integer" },
      treasury_address: { type: "text", notNull: true },
      min_confirmations: { type: "integer", notNull: true, default: 1 },
      is_active: { type: "boolean", notNull: true, default: true },
      created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    },
    { ifNotExists: true }
  );

  pgm.addConstraint("payment_rails", "payment_rails_tenant_rail_chain_uniq", {
    unique: ["tenant_id", "rail", "chain_id"],
  });

  // Marketplace listings: abstract sellable items
  pgm.createTable(
    "marketplace_listings",
    {
      id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
      tenant_id: { type: "uuid", notNull: true, references: "tenants(id)", onDelete: "cascade" },
      item_ref_id: { type: "uuid", notNull: true },
      item_type: { type: "text", notNull: true },
      status: { type: "text", notNull: true, default: "DRAFT" },
      created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
      updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    },
    { ifNotExists: true }
  );

  // Prices per listing per rail
  pgm.createTable(
    "marketplace_prices",
    {
      id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
      tenant_id: { type: "uuid", notNull: true, references: "tenants(id)", onDelete: "cascade" },
      listing_id: {
        type: "uuid",
        notNull: true,
        references: "marketplace_listings(id)",
        onDelete: "cascade",
      },
      rail: { type: "text", notNull: true },
      amount_atomic: { type: "text", notNull: true },
      currency_symbol: { type: "text", notNull: true },
      is_active: { type: "boolean", notNull: true, default: true },
      created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    },
    { ifNotExists: true }
  );

  // Purchases: on-chain payment records
  pgm.createTable(
    "marketplace_purchases",
    {
      id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
      tenant_id: { type: "uuid", notNull: true, references: "tenants(id)", onDelete: "cascade" },
      listing_id: {
        type: "uuid",
        notNull: true,
        references: "marketplace_listings(id)",
        onDelete: "restrict",
      },
      buyer_user_id: { type: "uuid", notNull: true, references: "users(id)", onDelete: "restrict" },
      rail: { type: "text", notNull: true },
      chain_id: { type: "integer" },
      tx_hash: { type: "text" },
      amount_atomic: { type: "text", notNull: true },
      status: { type: "purchase_status", notNull: true, default: "PENDING" },
      verified_at: { type: "timestamptz" },
      created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
      updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    },
    { ifNotExists: true }
  );

  // Partial unique index: prevent duplicate tx submissions per rail/chain
  pgm.sql(`
    CREATE UNIQUE INDEX marketplace_purchases_tx_uniq
      ON marketplace_purchases (rail, chain_id, tx_hash)
      WHERE tx_hash IS NOT NULL;
  `);

  // Entitlements: access grants derived from confirmed purchases
  pgm.createTable(
    "marketplace_entitlements",
    {
      id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
      tenant_id: { type: "uuid", notNull: true, references: "tenants(id)", onDelete: "cascade" },
      purchase_id: {
        type: "uuid",
        notNull: true,
        references: "marketplace_purchases(id)",
        onDelete: "restrict",
      },
      user_id: { type: "uuid", notNull: true, references: "users(id)", onDelete: "restrict" },
      listing_id: {
        type: "uuid",
        notNull: true,
        references: "marketplace_listings(id)",
        onDelete: "restrict",
      },
      granted_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
      expires_at: { type: "timestamptz" },
      revoked_at: { type: "timestamptz" },
    },
    { ifNotExists: true }
  );

  pgm.addConstraint("marketplace_entitlements", "marketplace_entitlements_tenant_purchase_user_uniq", {
    unique: ["tenant_id", "purchase_id", "user_id"],
  });

  // Enable RLS on all five tables
  const tables = [
    "payment_rails",
    "marketplace_listings",
    "marketplace_prices",
    "marketplace_purchases",
    "marketplace_entitlements",
  ];

  for (const table of tables) {
    pgm.sql(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;`);
    pgm.sql(`
      CREATE POLICY "${table}_tenant_isolation"
        ON "${table}"
        USING (tenant_id = app.current_tenant_id())
        WITH CHECK (tenant_id = app.current_tenant_id());
    `);
  }
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  // Drop tables in reverse dependency order
  pgm.dropTable("marketplace_entitlements", { ifExists: true });
  pgm.sql(`DROP INDEX IF EXISTS marketplace_purchases_tx_uniq;`);
  pgm.dropTable("marketplace_purchases", { ifExists: true });
  pgm.dropTable("marketplace_prices", { ifExists: true });
  pgm.dropTable("marketplace_listings", { ifExists: true });
  pgm.dropTable("payment_rails", { ifExists: true });

  pgm.dropType("purchase_status", { ifExists: true });
}
