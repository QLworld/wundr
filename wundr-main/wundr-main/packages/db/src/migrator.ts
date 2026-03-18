import path from "node:path";
import process from "node:process";
import fs from "node:fs";
import pg from "pg";
import pgMigrate from "node-pg-migrate";

function mustGetEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env var: ${name}`);
  return v;
}

function listMigrationBasenames(dir: string): string[] {
  // Accept both 12-digit and 14-digit prefixes:
  // - 12: YYYYMMDDHHMM
  // - 14: YYYYMMDDHHMMSS
  const re = /^\d{12,14}_.+\.(ts|js|cjs|mjs)$/;

  return fs
    .readdirSync(dir)
    .filter((f) => !f.endsWith(".d.ts"))
    .filter((f) => re.test(f))
    .sort() // lexicographic works because timestamp prefix is first
    .map((f) => f.replace(/\.(ts|js|cjs|mjs)$/, ""));
}

async function printStatus(databaseUrl: string, table: string, dir: string) {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();

  let applied: string[] = [];
  try {
    const res = await client.query(`SELECT name FROM ${table} ORDER BY run_on ASC`);
    applied = res.rows.map((r) => r.name);
  } catch {
    applied = [];
  } finally {
    await client.end();
  }

  const files = listMigrationBasenames(dir);
  const appliedSet = new Set(applied);

  const pending = files.filter((f) => !appliedSet.has(f));
  const extra = applied.filter((a) => !files.includes(a));

  console.log(`\nMigration status`);
  console.log(`- Directory: ${dir}`);
  console.log(`- Table: ${table}`);
  console.log(`- Applied: ${applied.length}`);
  console.log(`- Pending: ${pending.length}\n`);

  if (pending.length) {
    console.log("Pending:");
    for (const p of pending) console.log(`  - ${p}`);
  } else {
    console.log("Pending: none");
  }

  if (extra.length) {
    console.log("\nApplied but missing from disk (unexpected):");
    for (const x of extra) console.log(`  - ${x}`);
  }
  console.log("");
}

async function main() {
  const DATABASE_URL = mustGetEnv("DATABASE_URL");
  const dir = path.resolve(process.cwd(), "migrations");

  // Your logs show inserts into "public"."pgmigrations"
  const migrationsTable = "pgmigrations";

  const cmd = (process.argv[2] ?? "status").toLowerCase(); // up|down|status
  const countArg = process.argv[3];
  const count = countArg ? Number(countArg) : undefined;

  if (cmd === "status") {
    await printStatus(DATABASE_URL, migrationsTable, dir);
    return;
  }

  if (cmd !== "up" && cmd !== "down") {
    throw new Error(`Unsupported command: ${cmd}. Use up|down|status`);
  }

  await pgMigrate({
    direction: cmd as "up" | "down",
    count,
    databaseUrl: DATABASE_URL,
    dir,
    migrationsSchema: "public",
    migrationsTable,
    migrationFileLanguage: "ts",
    verbose: true,
    // Only accept proper migration filenames; ignore everything else.
    ignorePattern: "^(?!\\d{12,14}_.+\\.(ts|js|cjs|mjs)$).*$",
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
