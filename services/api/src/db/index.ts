import { neon } from '@neondatabase/serverless';
import { drizzle } from 'drizzle-orm/neon-http';
import * as schema from './schema.js';

let dbInstance: ReturnType<typeof drizzle> | null = null;
let currentConnectionString: string | undefined = undefined;
let tombstonesTableEnsured = false;
let tombstonesEnsurePromise: Promise<void> | null = null;

export function getDb() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    return null;
  }
  if (!dbInstance || currentConnectionString !== connectionString) {
    const sql = neon(connectionString);
    dbInstance = drizzle(sql, { schema });
    currentConnectionString = connectionString;
    tombstonesTableEnsured = false;
  }
  return dbInstance;
}

export async function ensureRecipeTombstonesTable(): Promise<void> {
  if (tombstonesTableEnsured) return;
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    tombstonesTableEnsured = true;
    return;
  }
  if (!tombstonesEnsurePromise) {
    tombstonesEnsurePromise = (async () => {
      try {
        const neonSql = neon(connectionString);
        await neonSql`
          CREATE TABLE IF NOT EXISTS recipe_tombstones (
            id VARCHAR(128) PRIMARY KEY,
            user_id VARCHAR(128) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            recipe_id VARCHAR(128) NOT NULL,
            source_url_hash VARCHAR(64),
            deleted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          )
        `;
        await neonSql`
          CREATE UNIQUE INDEX IF NOT EXISTS recipe_tombstones_user_recipe_unique_idx
          ON recipe_tombstones (user_id, recipe_id)
        `;
        await neonSql`
          CREATE INDEX IF NOT EXISTS recipe_tombstones_user_url_hash_idx
          ON recipe_tombstones (user_id, source_url_hash)
        `;
        tombstonesTableEnsured = true;
      } catch (err: any) {
        console.warn('[DB] ensureRecipeTombstonesTable warning:', err?.message || err);
      } finally {
        tombstonesEnsurePromise = null;
      }
    })();
  }
  await tombstonesEnsurePromise;
}

export function isDbConnected(): boolean {
  return !!process.env.DATABASE_URL;
}

export { schema };

