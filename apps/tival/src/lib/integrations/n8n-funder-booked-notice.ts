/**
 * Aviso Slack (vía n8n) cuando alguien agenda Funder / Alfonsito.
 * Tival arma el texto; n8n solo lo publica en #novedades.
 */

import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { caseEvents, contacts, type CaseRow } from "@/db/schema";
import { chileRegionLabel } from "@/lib/chile-regions";
import { opportunityHref } from "@/lib/fake-data";
import { appBaseUrl } from "@/lib/integrations/runtime-env";

const TIMEZONE = "America/Santiago";
const BRIEF_MAX = 160;

function funderBookedSlackWebhookUrl(): string | null {
  const raw = process.env.N8N_FUNDER_BOOKED_SLACK_WEBHOOK_URL?.trim();
  return raw || null;
}

function formatScheduled(at: Date | null): string | null {
  if (!at) return null;
  return new Intl.DateTimeFormat("es-CL", {
    dateStyle: "full",
    timeStyle: "short",
    timeZone: TIMEZONE,
  }).format(at);
}

function truncateBrief(raw: string | null | undefined): string | null {
  const t = raw?.trim();
  if (!t) return null;
  if (t.length <= BRIEF_MAX) return t;
  return `${t.slice(0, BRIEF_MAX - 1)}…`;
}

function buildText(input: {
  inviteeName: string;
  inviteeEmail: string | null;
  inviteePhone: string | null;
  scheduledLabel: string | null;
  regionLabel: string | null;
  fondosLabel: string | null;
  brief: string | null;
  caseUrl: string;
}): string {
  const contactBits = [input.inviteeEmail, input.inviteePhone]
    .filter(Boolean)
    .join(" · ");
  const contextBits = [
    input.regionLabel ? `Región: ${input.regionLabel}` : null,
    input.fondosLabel ? `Fondos: ${input.fondosLabel}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const lines = [
    ":calendar: *Nueva reunión Funder agendada*",
    `*${input.inviteeName}*`,
    contactBits || null,
    input.scheduledLabel ? `Reunión: ${input.scheduledLabel}` : null,
    contextBits || null,
    input.brief || null,
    input.caseUrl,
  ];
  return lines.filter(Boolean).join("\n");
}

/** No tira el booking si n8n/Slack fallan. No-op si falta la env. */
export async function notifyFunderBooked(row: CaseRow): Promise<void> {
  const url = funderBookedSlackWebhookUrl();
  const db = await getDb();
  const q = (row.qualification ?? {}) as Record<string, unknown>;

  let name = "Cliente";
  let email: string | null = null;
  let phone: string | null = null;

  if (row.contactId) {
    const [contact] = await db
      .select({
        name: contacts.name,
        email: contacts.email,
        primaryPhone: contacts.primaryPhone,
      })
      .from(contacts)
      .where(eq(contacts.id, row.contactId))
      .limit(1);
    if (contact?.name?.trim()) name = contact.name.trim();
    if (contact?.email?.trim()) email = contact.email.trim();
    if (contact?.primaryPhone?.trim()) phone = contact.primaryPhone.trim();
  }

  const regionKey = typeof q.region === "string" ? q.region : null;
  const regionLabel =
    typeof q.region_nombre === "string" && q.region_nombre.trim()
      ? q.region_nombre.trim()
      : chileRegionLabel(regionKey);

  const fondosLabel =
    (typeof q.fondos_label === "string" && q.fondos_label.trim()) ||
    (Array.isArray(q.fondos) ? q.fondos.map(String).join(", ") : null);

  const brief = truncateBrief(
    (typeof q.brief === "string" && q.brief) ||
      (typeof q.brief_text === "string" && q.brief_text) ||
      null
  );

  const caseUrl = `${appBaseUrl()}${opportunityHref(row)}`;

  const text = buildText({
    inviteeName: name,
    inviteeEmail: email,
    inviteePhone: phone,
    scheduledLabel: formatScheduled(row.scheduledAt),
    regionLabel,
    fondosLabel,
    brief,
    caseUrl,
  });

  if (!url) {
    await db.insert(caseEvents).values({
      caseId: row.id,
      type: "funder_booked_slack_skipped",
      payload: { reason: "webhook_not_configured" },
      actor: "integracion",
    });
    return;
  }

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
    if (!res.ok) {
      const body = (await res.text()).slice(0, 500);
      await db.insert(caseEvents).values({
        caseId: row.id,
        type: "funder_booked_slack_failed",
        payload: { error: `n8n_webhook_http_${res.status}:${body}` },
        actor: "integracion",
      });
      return;
    }
    await db.insert(caseEvents).values({
      caseId: row.id,
      type: "funder_booked_slack_sent",
      payload: { inviteeName: name },
      actor: "integracion",
    });
  } catch (e) {
    await db.insert(caseEvents).values({
      caseId: row.id,
      type: "funder_booked_slack_failed",
      payload: {
        error: e instanceof Error ? e.message : "n8n_webhook_failed",
      },
      actor: "integracion",
    });
  }
}
