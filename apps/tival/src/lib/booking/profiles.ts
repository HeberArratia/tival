/**
 * Perfiles de calendario por source / initiative_slug.
 * Workspace: alfondo (reutiliza Google OAuth de hablemos@).
 */

export type BookingSource = "alfonsito" | "alfondo-app";

export type CalendarProfileId = "funder" | "diagnostico-stub";

export type Weekday =
  | "mon"
  | "tue"
  | "wed"
  | "thu"
  | "fri"
  | "sat"
  | "sun";

export type CalendarProfile = {
  id: CalendarProfileId;
  /** Label humano (docs / summary del evento). */
  label: string;
  timezone: string;
  durationMinutes: number;
  bufferMinutes: number;
  /** Días permitidos (0=dom … 6=sáb, estilo JS getDay). */
  weekdays: number[];
  /** Ventana local HH:MM (inclusive start, exclusive end para el meeting). */
  windowStart: string;
  windowEnd: string;
  /** Máximo de días hacia adelante desde "ahora". */
  horizonDays: number;
  /** Lead time mínimo antes de poder agendar. */
  minLeadMinutes: number;
  calendarId: string;
  eventSummaryPrefix: string;
  /** false = source aún no implementado (501). */
  implemented: boolean;
};

const WEEKDAY: Record<Weekday, number> = {
  sun: 0,
  mon: 1,
  tue: 2,
  wed: 3,
  thu: 4,
  fri: 5,
  sat: 6,
};

/** Alfonsito / Funder: 15 min + 5 buffer, lun–vie 15–18 CLT, 7 días. */
export const FUNDER_PROFILE: CalendarProfile = {
  id: "funder",
  label: "Funder (Alfonsito)",
  timezone: "America/Santiago",
  durationMinutes: 15,
  bufferMinutes: 5,
  weekdays: [WEEKDAY.mon, WEEKDAY.tue, WEEKDAY.wed, WEEKDAY.thu, WEEKDAY.fri],
  windowStart: "15:00",
  windowEnd: "18:00",
  horizonDays: 7,
  minLeadMinutes: 15,
  calendarId: "primary",
  eventSummaryPrefix: "Funder",
  implemented: true,
};

/** Stub para migración futura de alfondo-app (diagnóstico). */
export const DIAGNOSTICO_STUB_PROFILE: CalendarProfile = {
  id: "diagnostico-stub",
  label: "Diagnóstico (stub — aún Calendly)",
  timezone: "America/Santiago",
  durationMinutes: 30,
  bufferMinutes: 0,
  weekdays: [WEEKDAY.mon, WEEKDAY.tue, WEEKDAY.wed, WEEKDAY.thu, WEEKDAY.fri],
  windowStart: "09:00",
  windowEnd: "18:00",
  horizonDays: 14,
  minLeadMinutes: 60,
  calendarId: "primary",
  eventSummaryPrefix: "Diagnóstico Alfondo",
  implemented: false,
};

const BY_ID: Record<CalendarProfileId, CalendarProfile> = {
  funder: FUNDER_PROFILE,
  "diagnostico-stub": DIAGNOSTICO_STUB_PROFILE,
};

/** initiative_slug → profile (cuando exista iniciativa). */
const BY_INITIATIVE: Record<string, CalendarProfileId> = {
  contratacion: "funder",
  funder: "funder",
  diagnostico: "diagnostico-stub",
  "diagnostico-innovacion": "diagnostico-stub",
};

const BY_SOURCE: Record<BookingSource, CalendarProfileId> = {
  alfonsito: "funder",
  "alfondo-app": "diagnostico-stub",
};

export function isBookingSource(value: string): value is BookingSource {
  return value === "alfonsito" || value === "alfondo-app";
}

export function resolveCalendarProfile(input: {
  source: BookingSource;
  initiativeSlug?: string | null;
  calendarProfile?: string | null;
}): CalendarProfile {
  const explicit = input.calendarProfile?.trim();
  if (explicit && explicit in BY_ID) {
    return BY_ID[explicit as CalendarProfileId];
  }

  const initiative = input.initiativeSlug?.trim().toLowerCase();
  if (initiative && initiative in BY_INITIATIVE) {
    return BY_ID[BY_INITIATIVE[initiative]];
  }

  return BY_ID[BY_SOURCE[input.source]];
}

export function listCalendarProfiles(): CalendarProfile[] {
  return Object.values(BY_ID);
}
