import fs from "node:fs";
import path from "node:path";
import { pool } from "../lib/db.internal.js";

async function main() {
  const dir = path.resolve(process.cwd(), "migrations");
  const files = fs.readdirSync(dir).filter(f => f.endsWith(".sql")).sort();

  for (const f of files) {
    const sql = fs.readFileSync(path.join(dir, f), "utf8");
    process.stdout.write(`Applying ${f}\n`);
    await pool.query(sql);
  }

  process.stdout.write("Migrations applied\n");
  process.exit(0);
}

main().catch((e) => {
  process.stderr.write(`Migration failed: ${e}\n`);
  process.exit(1);
});
