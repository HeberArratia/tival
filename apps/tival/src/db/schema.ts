import { randomUUID } from "crypto";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const id = () =>
  uuid("id")
    .primaryKey()
    .$defaultFn(() => randomUUID());

export const caseStatusEnum = pgEnum("case_status", [
  /** En proceso — la posición la dice current_stage_id (incl. ganado/perdido) */
  "open",
  "cancelled",
  "no_show",
  "rescheduled_away",
]);

export const paymentMethodEnum = pgEnum("payment_method", [
  "mercadopago",
  "transferencia",
]);

export const paymentStatusEnum = pgEnum("payment_status", [
  "none",
  "pending",
  "paid",
]);

export const stageActorEnum = pgEnum("stage_actor", [
  "sistema",
  "integracion",
  "humano",
  "agente",
]);

export const integrationProviderEnum = pgEnum("integration_provider", [
  "calendly",
  "mercadopago",
  "google_drive",
  "gmail",
  "slack",
  "bigin",
  "kapso",
]);

export const integrationStatusEnum = pgEnum("integration_status", [
  "disconnected",
  "connected",
  "error",
]);

export const workspaces = pgTable("workspaces", {
  id: id(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

/** Usuario de la plataforma (login). */
export const users = pgTable(
  "users",
  {
    id: id(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    passwordHash: text("password_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [uniqueIndex("users_email").on(t.email)]
);

/** Membresía en un workspace + roles ops/consultor. */
export const workspaceMembers = pgTable(
  "workspace_members",
  {
    id: id(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    /** Roles operativos: ops | consultor */
    roles: jsonb("roles").$type<string[]>().default([]).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("workspace_members_workspace_user").on(t.workspaceId, t.userId),
    index("workspace_members_workspace").on(t.workspaceId),
    index("workspace_members_user").on(t.userId),
  ]
);

/** Sesión de login (cookie → token hash). */
export const sessions = pgTable(
  "sessions",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("sessions_token_hash").on(t.tokenHash),
    index("sessions_user").on(t.userId),
    index("sessions_expires").on(t.expiresAt),
  ]
);

/** Conexión de un proveedor externo a un workspace (multi-tenant). */
export const integrationConnections = pgTable(
  "integration_connections",
  {
    id: id(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    provider: integrationProviderEnum("provider").notNull(),
    label: text("label"),
    status: integrationStatusEnum("status").default("disconnected").notNull(),
    /** Token opaco en la URL del webhook — identifica la conexión sin exponer el workspace. */
    webhookToken: text("webhook_token").notNull(),
    /** Secret de firma del webhook, cifrado at-rest. */
    webhookSigningKeyEnc: text("webhook_signing_key_enc"),
    /** Tokens OAuth / API cifrados (JSON). */
    credentialsEnc: text("credentials_enc"),
    /** Config no secreta: org URI, event types, carpeta raíz, etc. */
    config: jsonb("config").$type<Record<string, unknown>>().default({}),
    lastEventAt: timestamp("last_event_at", { withTimezone: true }),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("integration_connections_workspace_provider").on(
      t.workspaceId,
      t.provider
    ),
    uniqueIndex("integration_connections_webhook_token").on(t.webhookToken),
    index("integration_connections_workspace").on(t.workspaceId),
  ]
);

export const playbooks = pgTable("playbooks", {
  id: id(),
  workspaceId: uuid("workspace_id")
    .notNull()
    .references(() => workspaces.id),
  name: text("name").notNull(),
  slug: text("slug").notNull(),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export const playbookStages = pgTable(
  "playbook_stages",
  {
    id: id(),
    playbookId: uuid("playbook_id")
      .notNull()
      .references(() => playbooks.id),
    key: text("key").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    sortOrder: integer("sort_order").notNull(),
    requiresPayment: boolean("requires_payment").default(false).notNull(),
    requiresHuman: boolean("requires_human").default(false).notNull(),
    actor: stageActorEnum("actor").default("sistema").notNull(),
  },
  (t) => [
    uniqueIndex("playbook_stages_playbook_key").on(t.playbookId, t.key),
    index("playbook_stages_playbook_order").on(t.playbookId, t.sortOrder),
  ]
);

/** Persona / identidad. Email único por workspace cuando existe. */
export const contacts = pgTable(
  "contacts",
  {
    id: id(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    email: text("email"),
    name: text("name"),
    primaryPhone: text("primary_phone"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("contacts_workspace").on(t.workspaceId),
    uniqueIndex("contacts_workspace_email").on(t.workspaceId, t.email),
  ]
);

/** Teléfonos del contacto — se acumulan; primary vive en contacts.primary_phone. */
export const contactPhones = pgTable(
  "contact_phones",
  {
    id: id(),
    contactId: uuid("contact_id")
      .notNull()
      .references(() => contacts.id),
    phone: text("phone").notNull(),
    source: text("source"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("contact_phones_contact_phone").on(t.contactId, t.phone),
    index("contact_phones_contact").on(t.contactId),
  ]
);

/** Sociedad / RUT — identidad de empresa. */
export const companies = pgTable(
  "companies",
  {
    id: id(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    rut: text("rut"),
    name: text("name"),
    societyType: text("society_type"),
    antiquity: text("antiquity"),
    sales12m: text("sales_12m"),
    sales12mAt: timestamp("sales_12m_at", { withTimezone: true }),
    region: text("region"),
    giro: text("giro"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("companies_workspace").on(t.workspaceId),
    uniqueIndex("companies_workspace_rut").on(t.workspaceId, t.rut),
  ]
);

/** Contacto ↔ empresas (N sociedades por persona). */
export const contactCompanies = pgTable(
  "contact_companies",
  {
    id: id(),
    contactId: uuid("contact_id")
      .notNull()
      .references(() => contacts.id),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    role: text("role"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("contact_companies_pair").on(t.contactId, t.companyId),
    index("contact_companies_contact").on(t.contactId),
    index("contact_companies_company").on(t.companyId),
  ]
);

export const cases = pgTable(
  "cases",
  {
    id: id(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    playbookId: uuid("playbook_id")
      .notNull()
      .references(() => playbooks.id),
    currentStageId: uuid("current_stage_id").references(() => playbookStages.id),
    status: caseStatusEnum("status").default("open").notNull(),

    /** Persona de la oportunidad. */
    contactId: uuid("contact_id").references(() => contacts.id),
    /** Empresa primaria (facturación / postulación) de este deal. */
    companyId: uuid("company_id").references(() => companies.id),

    calendlyEventUuid: text("calendly_event_uuid"),
    calendlyEventUri: text("calendly_event_uri"),
    calendlyRoute: text("calendly_route"),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
    /** Link Meet (proxy Calendly al agendar; luego hangoutLink real). */
    meetUrl: text("meet_url"),
    /** Código Meet (`xxx-xxxx-xxx`) para Meet API. */
    meetCode: text("meet_code"),
    /** ID del evento en Google Calendar (`calendar_event.external_id` de Calendly). */
    googleCalendarEventId: text("google_calendar_event_id"),

    qualification: jsonb("qualification").$type<Record<string, unknown>>(),
    landingSource: text("landing_source"),
    qualificationLogId: text("qualification_log_id"),
    /** Idempotencia de un POST externo (submission_id de Alfondo). */
    sourceSubmissionId: text("source_submission_id"),
    /** Segmento confirmado por el consultor (S1 | S2 | S2S3 | S3). */
    segmento: text("segmento"),
    /** Segmento sugerido por el wizard Alfondo (pre-reunión). */
    segmentoSugerido: text("segmento_sugerido"),

    paymentMethod: paymentMethodEnum("payment_method"),
    paymentStatus: paymentStatusEnum("payment_status").default("none").notNull(),
    mpPaymentId: text("mp_payment_id"),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    paymentConfirmedBy: text("payment_confirmed_by"),

    cancelReason: text("cancel_reason"),
    /** Motivo al cerrar en etapa Perdido (no_pago, no_compra, …). */
    lostReason: text("lost_reason"),
    /**
     * Consultor asignado (id de member del pack / futuro workspace_members).
     * Se define en Diagnóstico pagado; warning si falta, no bloquea.
     */
    assignedConsultantId: text("assigned_consultant_id"),
    driveFolderId: text("drive_folder_id"),
    driveFolderKey: text("drive_folder_key"),

    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("cases_workspace_calendly_event_uuid").on(
      t.workspaceId,
      t.calendlyEventUuid
    ),
    uniqueIndex("cases_workspace_source_submission").on(
      t.workspaceId,
      t.sourceSubmissionId
    ),
    uniqueIndex("cases_mp_payment_id").on(t.mpPaymentId),
    index("cases_workspace_status").on(t.workspaceId, t.status),
    index("cases_scheduled_at").on(t.scheduledAt),
    index("cases_contact").on(t.contactId),
    index("cases_company").on(t.companyId),
  ]
);

export const caseEvents = pgTable(
  "case_events",
  {
    id: id(),
    caseId: uuid("case_id")
      .notNull()
      .references(() => cases.id),
    type: text("type").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().default({}),
    actor: text("actor").default("sistema").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("case_events_case_created").on(t.caseId, t.createdAt)]
);

/** Notas internas del consultor / ops sobre una oportunidad. */
export const caseNotes = pgTable(
  "case_notes",
  {
    id: id(),
    caseId: uuid("case_id")
      .notNull()
      .references(() => cases.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    authorUserId: uuid("author_user_id").references(() => users.id),
    authorName: text("author_name").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("case_notes_case_created").on(t.caseId, t.createdAt)]
);

/** Producto del workspace — catálogo plano. */
export const products = pgTable(
  "products",
  {
    id: id(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    /** Key estable para referenciar desde oportunidades. */
    key: text("key").notNull(),
    name: text("name").notNull(),
    priceListClp: integer("price_list_clp"),
    paymentLink: text("payment_link"),
    active: boolean("active").default(true).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("products_workspace_key").on(t.workspaceId, t.key),
    index("products_workspace_active").on(t.workspaceId, t.active),
  ]
);

export type Workspace = typeof workspaces.$inferSelect;
export type UserRow = typeof users.$inferSelect;
export type WorkspaceMemberRow = typeof workspaceMembers.$inferSelect;
export type SessionRow = typeof sessions.$inferSelect;
export type Playbook = typeof playbooks.$inferSelect;
export type PlaybookStage = typeof playbookStages.$inferSelect;
export type ContactRow = typeof contacts.$inferSelect;
export type ContactPhoneRow = typeof contactPhones.$inferSelect;
export type CompanyRow = typeof companies.$inferSelect;
export type ContactCompanyRow = typeof contactCompanies.$inferSelect;
export type CaseRow = typeof cases.$inferSelect;
export type CaseEvent = typeof caseEvents.$inferSelect;
export type CaseNote = typeof caseNotes.$inferSelect;
export type CaseStatus = (typeof caseStatusEnum.enumValues)[number];
export type IntegrationConnection =
  typeof integrationConnections.$inferSelect;
export type IntegrationProvider =
  (typeof integrationProviderEnum.enumValues)[number];
export type IntegrationStatus =
  (typeof integrationStatusEnum.enumValues)[number];
/**
 * Estado de sync de un buzón Gmail (evidencia: último intento / éxito / error).
 * Fase 1: un row por workspace+mailbox (ej. hablemos@alfondo.cl).
 */
export const gmailMailboxes = pgTable(
  "gmail_mailboxes",
  {
    id: id(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    email: text("email").notNull(),
    /** Cursor Gmail History API — null = aún no hubo sync exitoso. */
    lastHistoryId: text("last_history_id"),
    lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
    lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
    lastError: text("last_error"),
    /** Contadores del último run: processed, linked, skippedNoise, etc. */
    lastStats: jsonb("last_stats").$type<Record<string, unknown>>().default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("gmail_mailboxes_workspace_email").on(t.workspaceId, t.email),
    index("gmail_mailboxes_workspace").on(t.workspaceId),
  ]
);

/** Hilo de correo sincronizado desde un buzón. */
export const emailThreads = pgTable(
  "email_threads",
  {
    id: id(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    mailboxId: uuid("mailbox_id")
      .notNull()
      .references(() => gmailMailboxes.id, { onDelete: "cascade" }),
    gmailThreadId: text("gmail_thread_id").notNull(),
    subject: text("subject"),
    snippet: text("snippet"),
    lastMessageAt: timestamp("last_message_at", { withTimezone: true }),
    /** Emails de participantes (normalizados, lower-case). */
    participantEmails: jsonb("participant_emails").$type<string[]>().default([]),
    /** Oculto manualmente / ruido. */
    hidden: boolean("hidden").default(false).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("email_threads_mailbox_gmail").on(t.mailboxId, t.gmailThreadId),
    index("email_threads_workspace").on(t.workspaceId),
    index("email_threads_last_message").on(t.lastMessageAt),
  ]
);

/** Mensaje dentro de un hilo. */
export const emailMessages = pgTable(
  "email_messages",
  {
    id: id(),
    threadId: uuid("thread_id")
      .notNull()
      .references(() => emailThreads.id, { onDelete: "cascade" }),
    gmailMessageId: text("gmail_message_id").notNull(),
    fromEmail: text("from_email"),
    fromName: text("from_name"),
    toEmails: jsonb("to_emails").$type<string[]>().default([]),
    ccEmails: jsonb("cc_emails").$type<string[]>().default([]),
    subject: text("subject"),
    bodyText: text("body_text"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("email_messages_gmail_id").on(t.gmailMessageId),
    index("email_messages_thread_sent").on(t.threadId, t.sentAt),
  ]
);

/** Hilo ↔ case (N threads por case; un thread puede pegarse a varios cases del mismo email). */
export const emailThreadCases = pgTable(
  "email_thread_cases",
  {
    id: id(),
    threadId: uuid("thread_id")
      .notNull()
      .references(() => emailThreads.id, { onDelete: "cascade" }),
    caseId: uuid("case_id")
      .notNull()
      .references(() => cases.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("email_thread_cases_pair").on(t.threadId, t.caseId),
    index("email_thread_cases_case").on(t.caseId),
  ]
);

/**
 * Reservas vía API de booking (sin Calendly).
 * MVP calendar-first: Meet + fila; case_id llega después.
 */
export const bookings = pgTable(
  "bookings",
  {
    id: id(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    /** Idempotencia S2S (UUID del BFF). */
    idempotencyKey: text("idempotency_key").notNull(),
    source: text("source").notNull(),
    initiativeSlug: text("initiative_slug"),
    calendarProfile: text("calendar_profile").notNull(),
    status: text("status").notNull().default("confirmed"),
    slotStart: timestamp("slot_start", { withTimezone: true }).notNull(),
    slotEnd: timestamp("slot_end", { withTimezone: true }).notNull(),
    timezone: text("timezone").notNull(),
    contactFullName: text("contact_full_name").notNull(),
    contactEmail: text("contact_email").notNull(),
    contactPhone: text("contact_phone"),
    brief: text("brief"),
    qualification: jsonb("qualification").$type<Record<string, unknown>>(),
    meta: jsonb("meta").$type<Record<string, unknown>>(),
    googleCalendarEventId: text("google_calendar_event_id"),
    meetUrl: text("meet_url"),
    meetCode: text("meet_code"),
    /** Futuro: oportunidad creada tras agendar. */
    caseId: uuid("case_id").references(() => cases.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("bookings_workspace_idempotency").on(
      t.workspaceId,
      t.idempotencyKey
    ),
    index("bookings_workspace_slot").on(t.workspaceId, t.slotStart),
    index("bookings_source").on(t.source),
  ]
);

export type ProductRow = typeof products.$inferSelect;
export type GmailMailbox = typeof gmailMailboxes.$inferSelect;
export type EmailThread = typeof emailThreads.$inferSelect;
export type EmailMessage = typeof emailMessages.$inferSelect;
export type EmailThreadCase = typeof emailThreadCases.$inferSelect;
export type BookingRow = typeof bookings.$inferSelect;
