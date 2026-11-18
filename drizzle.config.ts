// ⚠️ Migrations are NOT managed by Drizzle anymore — do not run `drizzle-kit generate`.
// Its snapshot is frozen at migration 0006, so generate diffs against a stale baseline and
// produces a destructive, wrong migration. Schema changes go through Supabase migrations
// (see supabase/migrations/ and migrations/README.md). This config is kept only for
// `drizzle-kit studio` / introspection; schema.ts remains the ORM type source.
import { defineConfig } from "drizzle-kit";
import * as dotenv from 'dotenv';

dotenv.config({ path: '.env.local' });

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL is not set in .env.local");
}

export default defineConfig({
  out: "./migrations",
  schema: "./shared/schema.ts",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL!,
  },
  verbose: true,
  strict: true,
});
