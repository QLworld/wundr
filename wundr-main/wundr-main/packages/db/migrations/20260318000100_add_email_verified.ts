import type { MigrationBuilder } from "node-pg-migrate";

export const shorthands = undefined;

export async function up(pgm: MigrationBuilder): Promise<void> {
  pgm.addColumn("users", {
    email_verified: {
      type: "boolean",
      notNull: true,
      default: false,
    },
  });
  // Backfill existing users to true (grandfathered)
  pgm.sql(`UPDATE users SET email_verified = true WHERE email_verified = false`);
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  pgm.dropColumn("users", "email_verified");
}
