import { drizzle as drizzlePg } from "drizzle-orm/postgres-js";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { PGlite } from "@electric-sql/pglite";
import postgres from "postgres";
import path from "path";
import * as schema from "./schema";

export type Db =
  | ReturnType<typeof drizzlePg<typeof schema>>
  | ReturnType<typeof drizzlePglite<typeof schema>>;

/** Subir cuando se agreguen tablas/columnas en ensure* (hot-reload seguro). */
const SCHEMA_ENSURE_VERSION = 6;

const globalForDb = globalThis as unknown as {
  pgClient?: ReturnType<typeof postgres>;
  pglite?: PGlite;
  drizzleDb?: Db;
  migrated?: boolean;
  schemaEnsureVersion?: number;
};

function shouldUsePglite() {
  const url = process.env.DATABASE_URL ?? "";
  return process.env.USE_PGLITE === "1" || url.startsWith("pglite:");
}

async function ensurePgliteSchema(client: PGlite) {
  if (globalForDb.schemaEnsureVersion === SCHEMA_ENSURE_VERSION) return;
  await client.exec(`
    DO $$ BEGIN
      CREATE TYPE case_status AS ENUM (
        'open','cancelled','no_show','rescheduled_away'
      );
    EXCEPTION WHEN duplicate_object THEN null; END $$;

    DO $$ BEGIN
      CREATE TYPE payment_method AS ENUM ('mercadopago','transferencia');
    EXCEPTION WHEN duplicate_object THEN null; END $$;

    DO $$ BEGIN
      CREATE TYPE payment_status AS ENUM ('none','pending','paid');
    EXCEPTION WHEN duplicate_object THEN null; END $$;

    DO $$ BEGIN
      CREATE TYPE stage_actor AS ENUM ('sistema','integracion','humano','agente');
    EXCEPTION WHEN duplicate_object THEN null; END $$;

    DO $$ BEGIN
      CREATE TYPE integration_provider AS ENUM (
        'calendly','mercadopago','google_drive','gmail','slack','bigin','kapso'
      );
    EXCEPTION WHEN duplicate_object THEN null; END $$;

    -- DBs existentes creadas sin kapso / gmail
    DO $$ BEGIN
      ALTER TYPE integration_provider ADD VALUE IF NOT EXISTS 'kapso';
    EXCEPTION WHEN others THEN null; END $$;
    DO $$ BEGIN
      ALTER TYPE integration_provider ADD VALUE IF NOT EXISTS 'gmail';
    EXCEPTION WHEN others THEN null; END $$;

    DO $$ BEGIN
      CREATE TYPE integration_status AS ENUM ('disconnected','connected','error');
    EXCEPTION WHEN duplicate_object THEN null; END $$;

    CREATE TABLE IF NOT EXISTS workspaces (
      id uuid PRIMARY KEY,
      name text NOT NULL,
      slug text NOT NULL UNIQUE,
      created_at timestamptz NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS integration_connections (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL REFERENCES workspaces(id),
      provider integration_provider NOT NULL,
      label text,
      status integration_status NOT NULL DEFAULT 'disconnected',
      webhook_token text NOT NULL,
      webhook_signing_key_enc text,
      credentials_enc text,
      config jsonb DEFAULT '{}'::jsonb,
      last_event_at timestamptz,
      last_error text,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS integration_connections_workspace_provider
      ON integration_connections(workspace_id, provider);
    CREATE UNIQUE INDEX IF NOT EXISTS integration_connections_webhook_token
      ON integration_connections(webhook_token);
    CREATE INDEX IF NOT EXISTS integration_connections_workspace
      ON integration_connections(workspace_id);

    CREATE TABLE IF NOT EXISTS playbooks (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL REFERENCES workspaces(id),
      name text NOT NULL,
      slug text NOT NULL,
      is_active boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS playbook_stages (
      id uuid PRIMARY KEY,
      playbook_id uuid NOT NULL REFERENCES playbooks(id),
      key text NOT NULL,
      name text NOT NULL,
      description text,
      sort_order integer NOT NULL,
      requires_payment boolean NOT NULL DEFAULT false,
      requires_human boolean NOT NULL DEFAULT false,
      actor stage_actor NOT NULL DEFAULT 'sistema'
    );
    CREATE UNIQUE INDEX IF NOT EXISTS playbook_stages_playbook_key ON playbook_stages(playbook_id, key);

    CREATE TABLE IF NOT EXISTS contacts (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL REFERENCES workspaces(id),
      email text,
      name text,
      primary_phone text,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS contacts_workspace ON contacts(workspace_id);
    CREATE UNIQUE INDEX IF NOT EXISTS contacts_workspace_email
      ON contacts(workspace_id, email);

    CREATE TABLE IF NOT EXISTS contact_phones (
      id uuid PRIMARY KEY,
      contact_id uuid NOT NULL REFERENCES contacts(id),
      phone text NOT NULL,
      source text,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS contact_phones_contact_phone
      ON contact_phones(contact_id, phone);
    CREATE INDEX IF NOT EXISTS contact_phones_contact ON contact_phones(contact_id);

    CREATE TABLE IF NOT EXISTS companies (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL REFERENCES workspaces(id),
      rut text,
      name text,
      society_type text,
      antiquity text,
      sales_12m text,
      sales_12m_at timestamptz,
      region text,
      giro text,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS companies_workspace ON companies(workspace_id);
    CREATE UNIQUE INDEX IF NOT EXISTS companies_workspace_rut
      ON companies(workspace_id, rut);

    CREATE TABLE IF NOT EXISTS contact_companies (
      id uuid PRIMARY KEY,
      contact_id uuid NOT NULL REFERENCES contacts(id),
      company_id uuid NOT NULL REFERENCES companies(id),
      role text,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS contact_companies_pair
      ON contact_companies(contact_id, company_id);
    CREATE INDEX IF NOT EXISTS contact_companies_contact ON contact_companies(contact_id);
    CREATE INDEX IF NOT EXISTS contact_companies_company ON contact_companies(company_id);

    CREATE TABLE IF NOT EXISTS cases (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL REFERENCES workspaces(id),
      playbook_id uuid NOT NULL REFERENCES playbooks(id),
      current_stage_id uuid REFERENCES playbook_stages(id),
      status case_status NOT NULL DEFAULT 'open',
      contact_id uuid REFERENCES contacts(id),
      company_id uuid REFERENCES companies(id),
      calendly_event_uuid text,
      calendly_event_uri text,
      calendly_route text,
      scheduled_at timestamptz,
      meet_url text,
      meet_code text,
      google_calendar_event_id text,
      qualification jsonb,
      landing_source text,
      qualification_log_id text,
      source_submission_id text,
      segmento text,
      segmento_sugerido text,
      payment_method payment_method,
      payment_status payment_status NOT NULL DEFAULT 'none',
      mp_payment_id text,
      paid_at timestamptz,
      payment_confirmed_by text,
      cancel_reason text,
      lost_reason text,
      assigned_consultant_id text,
      drive_folder_id text,
      drive_folder_key text,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS cases_workspace_calendly_event_uuid
      ON cases(workspace_id, calendly_event_uuid);
    ALTER TABLE cases ADD COLUMN IF NOT EXISTS source_submission_id text;
    CREATE UNIQUE INDEX IF NOT EXISTS cases_workspace_source_submission
      ON cases(workspace_id, source_submission_id);
    CREATE UNIQUE INDEX IF NOT EXISTS cases_mp_payment_id ON cases(mp_payment_id);
    CREATE INDEX IF NOT EXISTS cases_workspace_status ON cases(workspace_id, status);
    CREATE INDEX IF NOT EXISTS cases_scheduled_at ON cases(scheduled_at);
    CREATE INDEX IF NOT EXISTS cases_contact ON cases(contact_id);
    CREATE INDEX IF NOT EXISTS cases_company ON cases(company_id);

    ALTER TABLE cases ADD COLUMN IF NOT EXISTS lost_reason text;
    ALTER TABLE cases ADD COLUMN IF NOT EXISTS assigned_consultant_id text;
    ALTER TABLE cases ADD COLUMN IF NOT EXISTS contact_id uuid REFERENCES contacts(id);
    ALTER TABLE cases ADD COLUMN IF NOT EXISTS company_id uuid REFERENCES companies(id);
    ALTER TABLE cases ADD COLUMN IF NOT EXISTS meet_code text;
    ALTER TABLE cases ADD COLUMN IF NOT EXISTS google_calendar_event_id text;
    ALTER TABLE cases ADD COLUMN IF NOT EXISTS segmento text;
    ALTER TABLE cases ADD COLUMN IF NOT EXISTS segmento_sugerido text;
    -- Legacy contact_* / company_name: dropear con npm run db:migrate-contacts

    CREATE TABLE IF NOT EXISTS case_events (
      id uuid PRIMARY KEY,
      case_id uuid NOT NULL REFERENCES cases(id),
      type text NOT NULL,
      payload jsonb DEFAULT '{}'::jsonb,
      actor text NOT NULL DEFAULT 'sistema',
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS case_events_case_created
      ON case_events(case_id, created_at);

    CREATE TABLE IF NOT EXISTS case_notes (
      id uuid PRIMARY KEY,
      case_id uuid NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
      body text NOT NULL,
      author_user_id uuid,
      author_name text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS case_notes_case_created
      ON case_notes(case_id, created_at);

    CREATE TABLE IF NOT EXISTS products (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL REFERENCES workspaces(id),
      key text NOT NULL,
      name text NOT NULL,
      price_list_clp integer,
      payment_link text,
      active boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS products_workspace_key
      ON products(workspace_id, key);
    CREATE INDEX IF NOT EXISTS products_workspace_active
      ON products(workspace_id, active);
    ALTER TABLE products DROP COLUMN IF EXISTS service_type;
    ALTER TABLE products DROP COLUMN IF EXISTS fund_key;
    ALTER TABLE products DROP COLUMN IF EXISTS fund_name;
    ALTER TABLE products DROP COLUMN IF EXISTS institution;
    DROP INDEX IF EXISTS products_workspace_fund;

    CREATE TABLE IF NOT EXISTS gmail_mailboxes (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL REFERENCES workspaces(id),
      email text NOT NULL,
      last_history_id text,
      last_attempt_at timestamptz,
      last_success_at timestamptz,
      last_error text,
      last_stats jsonb DEFAULT '{}'::jsonb,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS gmail_mailboxes_workspace_email
      ON gmail_mailboxes(workspace_id, email);
    CREATE INDEX IF NOT EXISTS gmail_mailboxes_workspace
      ON gmail_mailboxes(workspace_id);

    CREATE TABLE IF NOT EXISTS email_threads (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL REFERENCES workspaces(id),
      mailbox_id uuid NOT NULL REFERENCES gmail_mailboxes(id) ON DELETE CASCADE,
      gmail_thread_id text NOT NULL,
      subject text,
      snippet text,
      last_message_at timestamptz,
      participant_emails jsonb DEFAULT '[]'::jsonb,
      hidden boolean NOT NULL DEFAULT false,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS email_threads_mailbox_gmail
      ON email_threads(mailbox_id, gmail_thread_id);
    CREATE INDEX IF NOT EXISTS email_threads_workspace ON email_threads(workspace_id);
    CREATE INDEX IF NOT EXISTS email_threads_last_message ON email_threads(last_message_at);

    CREATE TABLE IF NOT EXISTS email_messages (
      id uuid PRIMARY KEY,
      thread_id uuid NOT NULL REFERENCES email_threads(id) ON DELETE CASCADE,
      gmail_message_id text NOT NULL,
      from_email text,
      from_name text,
      to_emails jsonb DEFAULT '[]'::jsonb,
      cc_emails jsonb DEFAULT '[]'::jsonb,
      subject text,
      body_text text,
      sent_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS email_messages_gmail_id
      ON email_messages(gmail_message_id);
    CREATE INDEX IF NOT EXISTS email_messages_thread_sent
      ON email_messages(thread_id, sent_at);

    CREATE TABLE IF NOT EXISTS email_thread_cases (
      id uuid PRIMARY KEY,
      thread_id uuid NOT NULL REFERENCES email_threads(id) ON DELETE CASCADE,
      case_id uuid NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS email_thread_cases_pair
      ON email_thread_cases(thread_id, case_id);
    CREATE INDEX IF NOT EXISTS email_thread_cases_case ON email_thread_cases(case_id);

    CREATE TABLE IF NOT EXISTS bookings (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL REFERENCES workspaces(id),
      idempotency_key text NOT NULL,
      source text NOT NULL,
      initiative_slug text,
      calendar_profile text NOT NULL,
      status text NOT NULL DEFAULT 'confirmed',
      slot_start timestamptz NOT NULL,
      slot_end timestamptz NOT NULL,
      timezone text NOT NULL,
      contact_full_name text NOT NULL,
      contact_email text NOT NULL,
      contact_phone text,
      brief text,
      qualification jsonb,
      meta jsonb,
      google_calendar_event_id text,
      meet_url text,
      meet_code text,
      case_id uuid REFERENCES cases(id),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS bookings_workspace_idempotency
      ON bookings(workspace_id, idempotency_key);
    CREATE INDEX IF NOT EXISTS bookings_workspace_slot
      ON bookings(workspace_id, slot_start);
    CREATE INDEX IF NOT EXISTS bookings_source ON bookings(source);

    DO $$ BEGIN
      ALTER TYPE integration_provider ADD VALUE IF NOT EXISTS 'gmail';
    EXCEPTION WHEN others THEN null; END $$;
  `);
  globalForDb.migrated = true;
  globalForDb.schemaEnsureVersion = SCHEMA_ENSURE_VERSION;
}

/** Columnas nuevas en Postgres gestionado (Railway) — idempotente. */
async function ensurePostgresColumns(sql: ReturnType<typeof postgres>) {
  if (globalForDb.schemaEnsureVersion === SCHEMA_ENSURE_VERSION) return;
  await sql.unsafe(`
    DO $$ BEGIN
      ALTER TYPE integration_provider ADD VALUE IF NOT EXISTS 'gmail';
    EXCEPTION WHEN others THEN null; END $$;

    ALTER TABLE cases ADD COLUMN IF NOT EXISTS segmento text;
    ALTER TABLE cases ADD COLUMN IF NOT EXISTS segmento_sugerido text;
    ALTER TABLE cases ADD COLUMN IF NOT EXISTS meet_code text;
    ALTER TABLE cases ADD COLUMN IF NOT EXISTS google_calendar_event_id text;
    ALTER TABLE cases ADD COLUMN IF NOT EXISTS lost_reason text;
    ALTER TABLE cases ADD COLUMN IF NOT EXISTS assigned_consultant_id text;
    ALTER TABLE cases ADD COLUMN IF NOT EXISTS source_submission_id text;
    CREATE UNIQUE INDEX IF NOT EXISTS cases_workspace_source_submission
      ON cases(workspace_id, source_submission_id);

    CREATE TABLE IF NOT EXISTS case_notes (
      id uuid PRIMARY KEY,
      case_id uuid NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
      body text NOT NULL,
      author_user_id uuid REFERENCES users(id),
      author_name text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS case_notes_case_created
      ON case_notes(case_id, created_at);

    CREATE TABLE IF NOT EXISTS gmail_mailboxes (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL REFERENCES workspaces(id),
      email text NOT NULL,
      last_history_id text,
      last_attempt_at timestamptz,
      last_success_at timestamptz,
      last_error text,
      last_stats jsonb DEFAULT '{}'::jsonb,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS gmail_mailboxes_workspace_email
      ON gmail_mailboxes(workspace_id, email);
    CREATE INDEX IF NOT EXISTS gmail_mailboxes_workspace
      ON gmail_mailboxes(workspace_id);

    CREATE TABLE IF NOT EXISTS email_threads (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL REFERENCES workspaces(id),
      mailbox_id uuid NOT NULL REFERENCES gmail_mailboxes(id) ON DELETE CASCADE,
      gmail_thread_id text NOT NULL,
      subject text,
      snippet text,
      last_message_at timestamptz,
      participant_emails jsonb DEFAULT '[]'::jsonb,
      hidden boolean NOT NULL DEFAULT false,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS email_threads_mailbox_gmail
      ON email_threads(mailbox_id, gmail_thread_id);
    CREATE INDEX IF NOT EXISTS email_threads_workspace ON email_threads(workspace_id);
    CREATE INDEX IF NOT EXISTS email_threads_last_message ON email_threads(last_message_at);

    CREATE TABLE IF NOT EXISTS email_messages (
      id uuid PRIMARY KEY,
      thread_id uuid NOT NULL REFERENCES email_threads(id) ON DELETE CASCADE,
      gmail_message_id text NOT NULL,
      from_email text,
      from_name text,
      to_emails jsonb DEFAULT '[]'::jsonb,
      cc_emails jsonb DEFAULT '[]'::jsonb,
      subject text,
      body_text text,
      sent_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS email_messages_gmail_id
      ON email_messages(gmail_message_id);
    CREATE INDEX IF NOT EXISTS email_messages_thread_sent
      ON email_messages(thread_id, sent_at);

    CREATE TABLE IF NOT EXISTS email_thread_cases (
      id uuid PRIMARY KEY,
      thread_id uuid NOT NULL REFERENCES email_threads(id) ON DELETE CASCADE,
      case_id uuid NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS email_thread_cases_pair
      ON email_thread_cases(thread_id, case_id);
    CREATE INDEX IF NOT EXISTS email_thread_cases_case ON email_thread_cases(case_id);

    CREATE TABLE IF NOT EXISTS bookings (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL REFERENCES workspaces(id),
      idempotency_key text NOT NULL,
      source text NOT NULL,
      initiative_slug text,
      calendar_profile text NOT NULL,
      status text NOT NULL DEFAULT 'confirmed',
      slot_start timestamptz NOT NULL,
      slot_end timestamptz NOT NULL,
      timezone text NOT NULL,
      contact_full_name text NOT NULL,
      contact_email text NOT NULL,
      contact_phone text,
      brief text,
      qualification jsonb,
      meta jsonb,
      google_calendar_event_id text,
      meet_url text,
      meet_code text,
      case_id uuid REFERENCES cases(id),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS bookings_workspace_idempotency
      ON bookings(workspace_id, idempotency_key);
    CREATE INDEX IF NOT EXISTS bookings_workspace_slot
      ON bookings(workspace_id, slot_start);
    CREATE INDEX IF NOT EXISTS bookings_source ON bookings(source);
  `);
  globalForDb.migrated = true;
  globalForDb.schemaEnsureVersion = SCHEMA_ENSURE_VERSION;
}

export async function getDb(): Promise<Db> {
  if (shouldUsePglite()) {
    const dataDir = path.join(process.cwd(), "data", "pglite");
    const client = globalForDb.pglite ?? new PGlite(dataDir);
    if (!globalForDb.pglite) {
      await client.waitReady;
      globalForDb.pglite = client;
    }
    await ensurePgliteSchema(client);
    if (!globalForDb.drizzleDb) {
      globalForDb.drizzleDb = drizzlePglite(client, { schema });
    }
    return globalForDb.drizzleDb;
  }

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is required");

  const client =
    globalForDb.pgClient ??
    postgres(connectionString, { max: 10, prepare: false });
  globalForDb.pgClient = client;
  await ensurePostgresColumns(client);
  if (!globalForDb.drizzleDb) {
    globalForDb.drizzleDb = drizzlePg(client, { schema });
  }
  return globalForDb.drizzleDb;
}
