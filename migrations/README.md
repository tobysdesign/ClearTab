# ⚠️ LEGACY — do not use this directory

These are old Drizzle-generated migrations (`0000`–`0008`). The project **no
longer applies migrations through Drizzle.** The last `drizzle-kit` migration
ran in July 2025; everything since is applied via **Supabase migrations**.

**Source of truth:** [`supabase/migrations/`](../supabase/migrations) — it
mirrors `supabase_migrations.schema_migrations` in the database.

## Do NOT run `drizzle-kit generate`

Its snapshot is frozen at `0006`, so it diffs today's schema against a stale
baseline and emits a destructive, incorrect migration (re-creating existing
tables, dropping live RLS state). `schema.ts` is kept **only** as the Drizzle
ORM type/query source, not for generating migrations.

## To change the schema

1. Add the column/table to **both** `shared/schema.ts` and
   `shared/schema-tables.ts` (ORM types; the runtime imports `schema-tables`).
2. Create a Supabase migration (`supabase migration new <name>`, or the MCP
   `apply_migration`) with idempotent SQL (`... IF NOT EXISTS`).
3. The applied SQL is recorded in `supabase_migrations.schema_migrations`;
   keep a matching file in `supabase/migrations/`.

These legacy files are kept for history only.
