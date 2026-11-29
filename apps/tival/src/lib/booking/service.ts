import { and, eq, ne } from "drizzle-orm";
import { randomUUID } from "crypto";
import { getDb } from "@/db";
import { bookings, type BookingRow } from "@/db/schema";
import {
  isBookingSource,
  resolveCalendarProfile,
  type BookingSource,
  type CalendarProfileId,
  FUNDER_PROFILE,
  DIAGNOSTICO_STUB_PROFILE,
} from "@/lib/booking/profiles";
import { createFunderCaseFromBooking } from "@/lib/booking/funder-case";
import { resolveGoogleHostForBooking } from "@/lib/booking/google-host";
import {
  buildAvailableSlots,
  isSlotStillAvailable,
  type AvailabilitySlot,
} from "@/lib/booking/slots";
import {
  createCalendarEventWithMeet,
  deleteCalendarEvent,
  listBusyIntervals,
  meetCodeFromUrl,
  type BusyInterval,
} from "@/lib/integrations/google-calendar/client";
import { notifyFunderBooked } from "@/lib/integrations/n8n-funder-booked-notice";
import { FUNDER_INITIATIVE_SLUG } from "@/workspaces/alfondo/playbook-funder";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class BookingError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new BookingError(400, "invalid_body", `${field} es obligatorio.`);
  }
  return value.trim();
}

function optionalString(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value !== "string") return null;
  const t = value.trim();
  return t || null;
}

async function busyIncludingLocalBookings(input: {
  workspaceId: string;
  accessToken: string;
  calendarId: string;
  timeMin: Date;
  timeMax: Date;
  excludeBookingId?: string;
}): Promise<BusyInterval[]> {
  const listed = await listBusyIntervals({
    accessToken: input.accessToken,
    calendarId: input.calendarId,
    timeMin: input.timeMin,
    timeMax: input.timeMax,
  });
  if (!listed.ok) {
    throw new BookingError(
      502,
      "calendar_list_failed",
      listed.error || "No se pudo leer el calendario."
    );
  }

  const db = await getDb();
  const conditions = [
    eq(bookings.workspaceId, input.workspaceId),
    eq(bookings.status, "confirmed"),
  ];
  if (input.excludeBookingId) {
    conditions.push(ne(bookings.id, input.excludeBookingId));
  }

  const local = await db
    .select({
      slotStart: bookings.slotStart,
      slotEnd: bookings.slotEnd,
      calendarProfile: bookings.calendarProfile,
    })
    .from(bookings)
    .where(and(...conditions));

  const profileBuffer: Record<string, number> = {
    funder: FUNDER_PROFILE.bufferMinutes,
    "diagnostico-stub": DIAGNOSTICO_STUB_PROFILE.bufferMinutes,
  };

  const busy: BusyInterval[] = [...listed.busy];
  for (const row of local) {
    const bufferMin =
      profileBuffer[row.calendarProfile as CalendarProfileId] ?? 0;
    const end = new Date(row.slotEnd.getTime() + bufferMin * 60_000);
    busy.push({ start: row.slotStart, end });
  }
  return busy;
}

export async function getAvailability(input: {
  source: string;
  from?: string | null;
  to?: string | null;
  timezone?: string | null;
  durationMinutes?: number | null;
  bufferMinutes?: number | null;
  initiativeSlug?: string | null;
  calendarProfile?: string | null;
}): Promise<{
  profile: string;
  timezone: string;
  durationMinutes: number;
  bufferMinutes: number;
  slots: AvailabilitySlot[];
}> {
  if (!isBookingSource(input.source)) {
    throw new BookingError(
      400,
      "invalid_source",
      'source debe ser "alfonsito" o "alfondo-app".'
    );
  }

  const profile = resolveCalendarProfile({
    source: input.source,
    initiativeSlug: input.initiativeSlug,
    calendarProfile: input.calendarProfile,
  });

  if (!profile.implemented) {
    throw new BookingError(
      501,
      "source_not_implemented",
      `source=${input.source} aún no está implementado (perfil ${profile.id}).`
    );
  }

  const host = await resolveGoogleHostForBooking();
  if (!host.ok) {
    throw new BookingError(503, "google_not_connected", host.error);
  }

  const now = new Date();
  const from = input.from ? new Date(input.from) : now;
  const to = input.to
    ? new Date(input.to)
    : new Date(now.getTime() + profile.horizonDays * 24 * 60 * 60 * 1000);

  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
    throw new BookingError(
      400,
      "invalid_range",
      "from/to tienen que ser ISO válidos."
    );
  }
  if (to <= from) {
    throw new BookingError(400, "invalid_range", "to debe ser posterior a from.");
  }

  const busy = await busyIncludingLocalBookings({
    workspaceId: host.host.workspaceId,
    accessToken: host.host.accessToken,
    calendarId: profile.calendarId,
    timeMin: from,
    timeMax: to,
  });

  const effective = {
    ...profile,
    durationMinutes:
      input.durationMinutes && input.durationMinutes > 0
        ? input.durationMinutes
        : profile.durationMinutes,
    bufferMinutes:
      input.bufferMinutes != null && input.bufferMinutes >= 0
        ? input.bufferMinutes
        : profile.bufferMinutes,
    timezone: input.timezone?.trim() || profile.timezone,
  };

  const slots = buildAvailableSlots({
    profile: effective,
    from,
    to,
    busy,
    now,
  });

  return {
    profile: profile.id,
    timezone: effective.timezone,
    durationMinutes: effective.durationMinutes,
    bufferMinutes: effective.bufferMinutes,
    slots,
  };
}

export type BookRequestBody = {
  schema_version?: unknown;
  source?: unknown;
  idempotency_key?: unknown;
  initiative_slug?: unknown;
  calendar_profile?: unknown;
  slot?: {
    start?: unknown;
    end?: unknown;
    timezone?: unknown;
  };
  contact?: {
    full_name?: unknown;
    email?: unknown;
    phone?: unknown;
  };
  brief?: unknown;
  qualification?: unknown;
  meta?: unknown;
};

export type BookResult = {
  created: boolean;
  booking: BookingRow;
};

function serializeBooking(row: BookingRow) {
  return {
    booking_id: row.id,
    case_id: row.caseId,
    source: row.source,
    initiative_slug: row.initiativeSlug,
    calendar_profile: row.calendarProfile,
    status: row.status,
    meet_url: row.meetUrl,
    meet_code: row.meetCode,
    scheduled_at: row.slotStart.toISOString(),
    slot_end: row.slotEnd.toISOString(),
    timezone: row.timezone,
    google_calendar_event_id: row.googleCalendarEventId,
    contact: {
      full_name: row.contactFullName,
      email: row.contactEmail,
      phone: row.contactPhone,
    },
    created_at: row.createdAt.toISOString(),
  };
}

export { serializeBooking };

export async function createBooking(body: unknown): Promise<BookResult> {
  if (!body || typeof body !== "object") {
    throw new BookingError(400, "invalid_body", "El body tiene que ser JSON.");
  }
  const raw = body as BookRequestBody;

  const schemaVersion = requiredString(raw.schema_version, "schema_version");
  if (schemaVersion !== "booking-v1") {
    throw new BookingError(
      400,
      "invalid_schema",
      'schema_version debe ser "booking-v1".'
    );
  }

  const sourceRaw = requiredString(raw.source, "source");
  if (!isBookingSource(sourceRaw)) {
    throw new BookingError(
      400,
      "invalid_source",
      'source debe ser "alfonsito" o "alfondo-app".'
    );
  }
  const source: BookingSource = sourceRaw;

  const idempotencyKey = requiredString(
    raw.idempotency_key,
    "idempotency_key"
  );
  if (!UUID_RE.test(idempotencyKey)) {
    throw new BookingError(
      400,
      "invalid_idempotency_key",
      "idempotency_key tiene que ser un UUID."
    );
  }

  const profile = resolveCalendarProfile({
    source,
    initiativeSlug: optionalString(raw.initiative_slug),
    calendarProfile: optionalString(raw.calendar_profile),
  });

  if (!profile.implemented) {
    throw new BookingError(
      501,
      "source_not_implemented",
      `source=${source} aún no está implementado (perfil ${profile.id}).`
    );
  }

  if (!raw.slot || typeof raw.slot !== "object") {
    throw new BookingError(400, "invalid_body", "slot es obligatorio.");
  }
  const slotStartIso = requiredString(raw.slot.start, "slot.start");
  const slotEndIso = requiredString(raw.slot.end, "slot.end");
  const slotTimezone =
    optionalString(raw.slot.timezone) || profile.timezone;

  const slotStart = new Date(slotStartIso);
  const slotEnd = new Date(slotEndIso);
  if (Number.isNaN(slotStart.getTime()) || Number.isNaN(slotEnd.getTime())) {
    throw new BookingError(400, "invalid_slot", "slot.start/end inválidos.");
  }

  if (!raw.contact || typeof raw.contact !== "object") {
    throw new BookingError(400, "invalid_body", "contact es obligatorio.");
  }
  const fullName = requiredString(raw.contact.full_name, "contact.full_name");
  const email = requiredString(raw.contact.email, "contact.email").toLowerCase();
  if (!email.includes("@")) {
    throw new BookingError(400, "invalid_email", "contact.email inválido.");
  }
  // Alfonsito: phone + brief obligatorios (WhatsApp + descripción negocio).
  const phone =
    source === "alfonsito"
      ? requiredString(raw.contact.phone, "contact.phone")
      : optionalString(raw.contact.phone);
  const brief =
    source === "alfonsito"
      ? requiredString(raw.brief, "brief")
      : optionalString(raw.brief);
  const initiativeSlug = optionalString(raw.initiative_slug);
  const qualification =
    raw.qualification && typeof raw.qualification === "object"
      ? (raw.qualification as Record<string, unknown>)
      : null;
  const meta =
    raw.meta && typeof raw.meta === "object"
      ? (raw.meta as Record<string, unknown>)
      : null;

  const host = await resolveGoogleHostForBooking();
  if (!host.ok) {
    throw new BookingError(503, "google_not_connected", host.error);
  }

  const db = await getDb();
  const [existing] = await db
    .select()
    .from(bookings)
    .where(
      and(
        eq(bookings.workspaceId, host.host.workspaceId),
        eq(bookings.idempotencyKey, idempotencyKey)
      )
    )
    .limit(1);

  if (existing) {
    return { created: false, booking: existing };
  }

  const windowPad = 24 * 60 * 60 * 1000;
  const busy = await busyIncludingLocalBookings({
    workspaceId: host.host.workspaceId,
    accessToken: host.host.accessToken,
    calendarId: profile.calendarId,
    timeMin: new Date(slotStart.getTime() - windowPad),
    timeMax: new Date(slotEnd.getTime() + windowPad),
  });

  if (
    !isSlotStillAvailable({
      profile,
      slotStart,
      slotEnd,
      busy,
    })
  ) {
    throw new BookingError(
      409,
      "slot_unavailable",
      "Ese horario ya no está disponible."
    );
  }

  const summary = `${profile.eventSummaryPrefix} · ${fullName}`;
  const descriptionParts = [
    `Fuente: ${source}`,
    initiativeSlug ? `Iniciativa: ${initiativeSlug}` : null,
    brief ? `Brief: ${brief}` : null,
    `Email: ${email}`,
    phone ? `Tel: ${phone}` : null,
  ].filter(Boolean);

  const createdEvent = await createCalendarEventWithMeet({
    accessToken: host.host.accessToken,
    calendarId: profile.calendarId,
    summary,
    description: descriptionParts.join("\n"),
    start: slotStart,
    end: slotEnd,
    timeZone: slotTimezone,
    attendeeEmails: [email],
    conferenceRequestId: idempotencyKey,
  });

  if (!createdEvent.ok) {
    throw new BookingError(
      502,
      "calendar_create_failed",
      createdEvent.error || "No se pudo crear el evento en Calendar."
    );
  }

  const meetUrl = createdEvent.event.hangoutLink;
  const meetCode =
    createdEvent.event.conferenceId || meetCodeFromUrl(meetUrl);

  const resolvedInitiative =
    initiativeSlug ||
    (profile.id === "funder" ? FUNDER_INITIATIVE_SLUG : null);

  let caseId: string | null = null;
  let notifyCase: Awaited<
    ReturnType<typeof createFunderCaseFromBooking>
  > | null = null;
  try {
    if (source === "alfonsito" || profile.id === "funder") {
      notifyCase = await createFunderCaseFromBooking({
        idempotencyKey,
        source,
        initiativeSlug: resolvedInitiative,
        contact: { fullName, email, phone },
        brief,
        qualification,
        meta,
        slotStart,
        slotEnd,
        timezone: slotTimezone,
        meetUrl,
        meetCode,
        googleCalendarEventId: createdEvent.event.id,
      });
      caseId = notifyCase.case.id;
    }

    const bookingId = randomUUID();
    const [row] = await db
      .insert(bookings)
      .values({
        id: bookingId,
        workspaceId: host.host.workspaceId,
        idempotencyKey,
        source,
        initiativeSlug: resolvedInitiative,
        calendarProfile: profile.id,
        status: "confirmed",
        slotStart,
        slotEnd,
        timezone: slotTimezone,
        contactFullName: fullName,
        contactEmail: email,
        contactPhone: phone,
        brief,
        qualification,
        meta,
        googleCalendarEventId: createdEvent.event.id,
        meetUrl,
        meetCode,
        caseId,
      })
      .returning();

    // Slack al agendar (solo alta real; no bloquea el book).
    if (notifyCase?.created) {
      void notifyFunderBooked(notifyCase.case).catch((e) => {
        console.error("[funder-booked-slack]", e);
      });
    }

    return { created: true, booking: row };
  } catch (err) {
    // Compensación: si la DB falla tras crear el Meet, borramos el evento.
    await deleteCalendarEvent({
      accessToken: host.host.accessToken,
      eventId: createdEvent.event.id,
      calendarId: profile.calendarId,
    }).catch(() => undefined);

    // Carrera de idempotencia: otro request insertó primero.
    const [raced] = await db
      .select()
      .from(bookings)
      .where(
        and(
          eq(bookings.workspaceId, host.host.workspaceId),
          eq(bookings.idempotencyKey, idempotencyKey)
        )
      )
      .limit(1);
    if (raced) {
      return { created: false, booking: raced };
    }

    throw err;
  }
}

export async function getBookingById(id: string): Promise<BookingRow | null> {
  if (!UUID_RE.test(id)) {
    throw new BookingError(400, "invalid_id", "id tiene que ser un UUID.");
  }
  const host = await resolveGoogleHostForBooking();
  if (!host.ok) {
    throw new BookingError(503, "google_not_connected", host.error);
  }
  const db = await getDb();
  const [row] = await db
    .select()
    .from(bookings)
    .where(
      and(
        eq(bookings.id, id),
        eq(bookings.workspaceId, host.host.workspaceId)
      )
    )
    .limit(1);
  return row ?? null;
}
