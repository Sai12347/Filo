import fs from 'node:fs';
import path from 'node:path';
import { drizzle as drizzlePg, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import { PGlite } from '@electric-sql/pglite';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
  var _pgliteClient: PGlite | undefined;
  var _dbReadyPromise: Promise<void> | undefined;
}

const hasExternalPostgresConfig = Boolean(
  process.env.SQL_HOST?.trim() || process.env.DATABASE_URL?.trim()
);

export const isEmbeddedLocalDb = !hasExternalPostgresConfig;
export const dbMode: 'postgres' | 'pglite' = isEmbeddedLocalDb ? 'pglite' : 'postgres';

const LOCAL_PGDATA_DIR = path.resolve(
  process.cwd(),
  process.env.LOCAL_DB_DIR?.trim() || path.join('data', 'pgdata')
);

const EMBEDDED_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS "users" (
  "id" serial PRIMARY KEY NOT NULL,
  "uid" text NOT NULL UNIQUE,
  "email" text NOT NULL,
  "display_name" text,
  "password_hash" text,
  "auth_provider" text DEFAULT 'password' NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "users_email_idx" ON "users" ("email");

CREATE TABLE IF NOT EXISTS "user_sessions" (
  "id" serial PRIMARY KEY NOT NULL,
  "user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "token_hash" text NOT NULL UNIQUE,
  "expires_at" timestamp NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "user_sessions_user_id_idx" ON "user_sessions" ("user_id");

CREATE TABLE IF NOT EXISTS "documents" (
  "id" serial PRIMARY KEY NOT NULL,
  "user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "filename" text NOT NULL,
  "mime_type" text NOT NULL,
  "file_size" integer DEFAULT 0 NOT NULL,
  "file_path" text,
  "status" text DEFAULT 'processing' NOT NULL,
  "error_message" text,
  "page_count" integer DEFAULT 0 NOT NULL,
  "chunk_count" integer DEFAULT 0 NOT NULL,
  "uploaded_at" timestamp DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "documents_user_id_idx" ON "documents" ("user_id");

CREATE TABLE IF NOT EXISTS "document_pages" (
  "id" serial PRIMARY KEY NOT NULL,
  "document_id" integer NOT NULL REFERENCES "documents"("id") ON DELETE CASCADE,
  "page_number" integer NOT NULL,
  "content" text NOT NULL
);
CREATE INDEX IF NOT EXISTS "document_pages_doc_page_idx" ON "document_pages" ("document_id", "page_number");

CREATE TABLE IF NOT EXISTS "chunks" (
  "id" serial PRIMARY KEY NOT NULL,
  "document_id" integer NOT NULL REFERENCES "documents"("id") ON DELETE CASCADE,
  "page_number" integer NOT NULL,
  "chunk_index" integer NOT NULL,
  "token_count" integer DEFAULT 0 NOT NULL,
  "content" text NOT NULL,
  "embedding" text
);
CREATE INDEX IF NOT EXISTS "chunks_document_id_idx" ON "chunks" ("document_id");

CREATE TABLE IF NOT EXISTS "conversations" (
  "id" serial PRIMARY KEY NOT NULL,
  "user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "title" text NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "conversations_user_id_idx" ON "conversations" ("user_id");

CREATE TABLE IF NOT EXISTS "messages" (
  "id" serial PRIMARY KEY NOT NULL,
  "conversation_id" integer NOT NULL REFERENCES "conversations"("id") ON DELETE CASCADE,
  "role" text NOT NULL,
  "content" text NOT NULL,
  "citations_json" text,
  "confidence_score" real,
  "created_at" timestamp DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "messages_conversation_id_idx" ON "messages" ("conversation_id");
`;

export const createPool = (): Pool => {
  if (!global._postgresPool) {
    const connectionString = process.env.DATABASE_URL?.trim();
    global._postgresPool = connectionString
      ? new Pool({
          connectionString,
          max: 10,
          connectionTimeoutMillis: 15000,
        })
      : new Pool({
          host: process.env.SQL_HOST,
          user: process.env.SQL_USER,
          password: process.env.SQL_PASSWORD,
          database: process.env.SQL_DB_NAME,
          max: 10,
          connectionTimeoutMillis: 15000,
        });

    global._postgresPool.on('error', (err) => {
      console.error('Unexpected error on idle SQL pool client:', err);
    });
  }
  return global._postgresPool;
};

function getOrCreatePglite(): PGlite {
  if (!global._pgliteClient) {
    fs.mkdirSync(LOCAL_PGDATA_DIR, { recursive: true });
    global._pgliteClient = new PGlite(LOCAL_PGDATA_DIR);
  }
  return global._pgliteClient;
}

export const db: NodePgDatabase<typeof schema> = isEmbeddedLocalDb
  ? (drizzlePglite(getOrCreatePglite(), { schema }) as unknown as NodePgDatabase<typeof schema>)
  : drizzlePg(createPool(), { schema });

/**
 * Ensures the database schema is initialized.
 * - When using Cloud SQL / external PostgreSQL, schema is managed via Drizzle migrations.
 * - When running standalone locally without SQL_HOST / DATABASE_URL, automatically initializes
 *   all tables in the persistent embedded PostgreSQL (PGlite) database at ./data/pgdata.
 */
export async function ensureDatabaseReady(): Promise<void> {
  if (!isEmbeddedLocalDb) {
    return;
  }
  if (!global._dbReadyPromise) {
    global._dbReadyPromise = (async () => {
      const client = getOrCreatePglite();
      await client.waitReady;
      await client.exec(EMBEDDED_SCHEMA_SQL);
    })();
  }
  return global._dbReadyPromise;
}

export function getDatabaseLocationLabel(): string {
  return isEmbeddedLocalDb
    ? `Embedded Local PostgreSQL (${LOCAL_PGDATA_DIR})`
    : process.env.SQL_HOST
      ? `Cloud SQL / PostgreSQL (${process.env.SQL_HOST})`
      : 'External PostgreSQL (DATABASE_URL)';
}
