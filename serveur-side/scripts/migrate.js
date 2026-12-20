import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { getClient, pool } from "../config/db.js";
import { ensureUsersTable } from "../models/userModel.js";
import * as superAdmin from "../migrations/001_super_admin.js";
import * as ensureSuperAdmin from "../migrations/002_ensure_super_admin.js";

const migrations = [superAdmin, ensureSuperAdmin];

export const runMigrations = async () => {
  const client = await getClient();
  const applied = [];
  const skipped = [];
  try {
    await client.query("BEGIN");
    // Serialize migration runs, including simultaneous server startups.
    await client.query("SELECT pg_advisory_xact_lock(717001)");
    await ensureUsersTable(client);
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name VARCHAR(190) PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    for (const migration of migrations) {
      const { rows } = await client.query(
        "SELECT name FROM schema_migrations WHERE name = $1",
        [migration.name]
      );
      if (rows.length) {
        skipped.push(migration.name);
        continue;
      }

      await migration.up(client);
      await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [migration.name]);
      applied.push(migration.name);
    }

    await client.query("COMMIT");
    return { applied, skipped };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
};

const isMain = process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMain) {
  try {
    if (!process.env.DATABASE_URL) {
      throw new Error("DATABASE_URL is required to run migrations.");
    }
    const { applied, skipped } = await runMigrations();
    for (const name of applied) console.log(`Applied migration: ${name}`);
    for (const name of skipped) console.log(`Skipped migration (already applied): ${name}`);
    console.log("Database migrations are up to date.");
  } catch (err) {
    console.error("migrate failed:", err.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
