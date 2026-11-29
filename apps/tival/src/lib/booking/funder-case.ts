/**
 * Crea / mueve oportunidades del playbook Funder (booking Alfonsito).
 */
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import {
  caseEvents,
  cases,
  playbookStages,
  playbooks,
  workspaces,
  type CaseRow,
  type PlaybookStage,
} from "@/db/schema";
import { normalizeAlfonsitoMeta } from "@/lib/booking/alfonsito-meta";
import { resolveContact } from "@/lib/identity";
import { isLostReason, type LostReason } from "@/lib/lost-reasons";
import { defaultWorkspaceSlug } from "@/lib/workspace/registry";
import {
  ALFONDO_FUNDER_STAGES,
  FUNDER_INITIATIVE_SLUG,
  FUNDER_MOVES,
  FUNDER_PLAYBOOK_SLUG,
  FUNDER_SEGMENT_CODE,
} from "@/workspaces/alfondo/playbook-funder";

type PlaybookReady = {
  workspaceId: string;
  playbookId: string;
  stages: PlaybookStage[];
};

export async function ensureFunderPlaybook(): Promise<PlaybookReady> {
  const db = await getDb();
  const slug = defaultWorkspaceSlug();
  const [workspace] = await db
    .select()
    .from(workspaces)
    .where(eq(workspaces.slug, slug))
    .limit(1);
  if (!workspace) {
    throw new Error(`Workspace no encontrado: ${slug}. Corré el seed.`);
  }

  let [playbook] = await db
    .select()
    .from(playbooks)
    .where(
      and(
        eq(playbooks.workspaceId, workspace.id),
        eq(playbooks.slug, FUNDER_PLAYBOOK_SLUG)
      )
    )
    .limit(1);

  if (!playbook) {
    [playbook] = await db
      .insert(playbooks)
      .values({
        workspaceId: workspace.id,
        name: "Funder",
        slug: FUNDER_PLAYBOOK_SLUG,
        isActive: true,
      })
      .returning();
  } else if (playbook.name !== "Funder") {
    [playbook] = await db
      .update(playbooks)
      .set({ name: "Funder", isActive: true })
      .where(eq(playbooks.id, playbook.id))
      .returning();
  }

  const existing = await db
    .select()
    .from(playbookStages)
    .where(eq(playbookStages.playbookId, playbook.id));

  for (const def of ALFONDO_FUNDER_STAGES) {
    const hit = existing.find((stage) => stage.key === def.key);
    if (hit) {
      await db
        .update(playbookStages)
        .set({
          name: def.name,
          description: def.description,
          sortOrder: def.sortOrder,
          requiresPayment: def.requiresPayment,
          requiresHuman: def.requiresHuman,
          actor: def.actor,
        })
        .where(eq(playbookStages.id, hit.id));
    } else {
      await db.insert(playbookStages).values({
        playbookId: playbook.id,
        ...def,
      });
    }
  }

  const stages = await db
    .select()
    .from(playbookStages)
    .where(eq(playbookStages.playbookId, playbook.id))
    .orderBy(playbookStages.sortOrder);

  return { workspaceId: workspace.id, playbookId: playbook.id, stages };
}

function isUniqueSubmissionViolation(err: unknown) {
  if (!err || typeof err !== "object") return false;
  const code = "code" in err ? String((err as { code?: unknown }).code) : "";
  if (code === "23505") return true;
  const message = err instanceof Error ? err.message : "";
  return message.includes("cases_workspace_source_submission");
}

export type CreateFunderCaseInput = {
  idempotencyKey: string;
  source: string;
  initiativeSlug?: string | null;
  contact: { fullName: string; email: string; phone?: string | null };
  brief?: string | null;
  qualification?: Record<string, unknown> | null;
  meta?: Record<string, unknown> | null;
  slotStart: Date;
  slotEnd: Date;
  timezone: string;
  meetUrl?: string | null;
  meetCode?: string | null;
  googleCalendarEventId?: string | null;
};

export async function createFunderCaseFromBooking(
  input: CreateFunderCaseInput
): Promise<{ case: CaseRow; created: boolean }> {
  const ready = await ensureFunderPlaybook();
  const db = await getDb();

  const [existing] = await db
    .select()
    .from(cases)
    .where(
      and(
        eq(cases.workspaceId, ready.workspaceId),
        eq(cases.sourceSubmissionId, input.idempotencyKey)
      )
    )
    .limit(1);

  if (existing) {
    return { case: existing, created: false };
  }

  const entry = ready.stages.find((s) => s.key === "reunion_agendada");
  if (!entry) {
    throw new Error("Etapa Reunión agendada no encontrada.");
  }

  const contact = await resolveContact({
    workspaceId: ready.workspaceId,
    email: input.contact.email,
    name: input.contact.fullName,
    phone: input.contact.phone,
    phoneSource: input.source,
  });

  const initiativeSlug =
    input.initiativeSlug?.trim() || FUNDER_INITIATIVE_SLUG;

  const alfonsito = normalizeAlfonsitoMeta(input.meta);

  const qualification: Record<string, unknown> = {
    source: input.source,
    initiative_slug: initiativeSlug,
    brief: input.brief ?? null,
    brief_text: input.brief ?? null,
    meta: alfonsito.meta,
    ...(input.qualification ?? {}),
    booking: {
      timezone: input.timezone,
      slot_end: input.slotEnd.toISOString(),
    },
    fecha_reunion: input.slotStart.toISOString(),
    meet_url: input.meetUrl ?? null,
    // Ficha ops (FUNDER_FIELDS)
    region: alfonsito.region,
    region_nombre: alfonsito.regionNombre,
    region_id: alfonsito.regionId,
    fondos: alfonsito.fondos,
    fondos_label: alfonsito.fondosLabel,
    campaign: alfonsito.campaign,
    alfonsito_lead_id: alfonsito.alfonsitoLeadId,
    deal_id: alfonsito.dealId,
  };

  try {
    const [created] = await db
      .insert(cases)
      .values({
        workspaceId: ready.workspaceId,
        playbookId: ready.playbookId,
        currentStageId: entry.id,
        status: "open",
        contactId: contact.id,
        sourceSubmissionId: input.idempotencyKey,
        landingSource: initiativeSlug,
        scheduledAt: input.slotStart,
        meetUrl: input.meetUrl,
        meetCode: input.meetCode,
        googleCalendarEventId: input.googleCalendarEventId,
        segmento: FUNDER_SEGMENT_CODE,
        qualification,
        paymentStatus: "none",
      })
      .returning();

    await db.insert(caseEvents).values({
      caseId: created.id,
      type: "booking_scheduled",
      actor: "integracion",
      payload: {
        source: input.source,
        initiative_slug: initiativeSlug,
        idempotency_key: input.idempotencyKey,
        google_calendar_event_id: input.googleCalendarEventId,
        meet_url: input.meetUrl,
        scheduled_at: input.slotStart.toISOString(),
      },
    });

    return { case: created, created: true };
  } catch (err) {
    if (!isUniqueSubmissionViolation(err)) throw err;
    const [again] = await db
      .select()
      .from(cases)
      .where(
        and(
          eq(cases.workspaceId, ready.workspaceId),
          eq(cases.sourceSubmissionId, input.idempotencyKey)
        )
      )
      .limit(1);
    if (!again) throw err;
    return { case: again, created: false };
  }
}

export async function moveFunderStage(input: {
  caseId: string;
  stageKey: string;
  reason?: string | null;
  actor?: string;
}): Promise<CaseRow> {
  const db = await getDb();
  const [current] = await db
    .select()
    .from(cases)
    .where(eq(cases.id, input.caseId))
    .limit(1);
  if (!current) throw new Error("Oportunidad no encontrada.");

  const [playbook] = await db
    .select()
    .from(playbooks)
    .where(eq(playbooks.id, current.playbookId))
    .limit(1);
  if (playbook?.slug !== FUNDER_PLAYBOOK_SLUG) {
    throw new Error("Esta oportunidad no es de Funder.");
  }

  const stages = await db
    .select()
    .from(playbookStages)
    .where(eq(playbookStages.playbookId, current.playbookId));
  const currentStage = stages.find((s) => s.id === current.currentStageId);
  const target = stages.find((s) => s.key === input.stageKey);
  if (!currentStage || !target) throw new Error("Etapa no encontrada.");
  if (currentStage.id === target.id) return current;

  const allowed = FUNDER_MOVES[currentStage.key] ?? [];
  if (!allowed.includes(target.key)) {
    throw new Error("Ese paso de etapa no está permitido.");
  }

  let lostReason: LostReason | null = null;
  if (target.key === "perdido") {
    const raw = input.reason?.trim() || "no_compra";
    lostReason = isLostReason(raw) ? raw : "no_compra";
  }

  const actor = input.actor ?? "ops";
  const [updated] = await db
    .update(cases)
    .set({
      currentStageId: target.id,
      lostReason,
      updatedAt: new Date(),
    })
    .where(eq(cases.id, current.id))
    .returning();

  await db.insert(caseEvents).values({
    caseId: updated.id,
    type: "funder_stage",
    actor,
    payload: {
      from: currentStage.key,
      to: target.key,
      ...(lostReason ? { reason: lostReason } : {}),
    },
  });

  return updated;
}
