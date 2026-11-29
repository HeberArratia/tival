import type { BusyInterval } from "@/lib/integrations/google-calendar/client";
import type { CalendarProfile } from "@/lib/booking/profiles";
import {
  addCalendarDaysInZone,
  formatDateKeyInZone,
  weekdayInZone,
  zonedLocalToUtc,
} from "@/lib/booking/timezone";

export type AvailabilitySlot = {
  start: string;
  end: string;
};

function parseHhMm(value: string): { h: number; m: number } {
  const [h, m] = value.split(":").map(Number);
  return { h, m };
}

function overlaps(
  aStart: Date,
  aEnd: Date,
  bStart: Date,
  bEnd: Date
): boolean {
  return aStart < bEnd && bStart < aEnd;
}

/**
 * Genera slots candidatos según el perfil y filtra contra busy + lead time.
 * El paso entre inicios = duration + buffer.
 * El meeting debe terminar dentro de la ventana; el buffer solo afecta
 * conflictos (no se agenda el siguiente hasta duration+buffer).
 */
export function buildAvailableSlots(input: {
  profile: CalendarProfile;
  from: Date;
  to: Date;
  busy: BusyInterval[];
  now?: Date;
}): AvailabilitySlot[] {
  const { profile, busy } = input;
  const now = input.now ?? new Date();
  const minStart = new Date(
    now.getTime() + profile.minLeadMinutes * 60_000
  );

  const rangeStart = input.from > now ? input.from : now;
  const horizonEnd = new Date(
    now.getTime() + profile.horizonDays * 24 * 60 * 60 * 1000
  );
  const rangeEnd = input.to < horizonEnd ? input.to : horizonEnd;
  if (rangeEnd <= rangeStart) return [];

  const stepMinutes = profile.durationMinutes + profile.bufferMinutes;
  const window = parseHhMm(profile.windowStart);
  const windowEnd = parseHhMm(profile.windowEnd);
  const windowStartMinutes = window.h * 60 + window.m;
  const windowEndMinutes = windowEnd.h * 60 + windowEnd.m;

  const slots: AvailabilitySlot[] = [];
  let dateKey = formatDateKeyInZone(rangeStart, profile.timezone);
  const endDateKey = formatDateKeyInZone(rangeEnd, profile.timezone);

  for (let guard = 0; guard < profile.horizonDays + 2; guard++) {
    const dayAnchor = zonedLocalToUtc(dateKey, "12:00", profile.timezone);
    const weekday = weekdayInZone(dayAnchor, profile.timezone);

    if (profile.weekdays.includes(weekday)) {
      for (
        let minutes = windowStartMinutes;
        minutes + profile.durationMinutes <= windowEndMinutes;
        minutes += stepMinutes
      ) {
        const hh = String(Math.floor(minutes / 60)).padStart(2, "0");
        const mm = String(minutes % 60).padStart(2, "0");
        const start = zonedLocalToUtc(dateKey, `${hh}:${mm}`, profile.timezone);
        const end = new Date(
          start.getTime() + profile.durationMinutes * 60_000
        );
        const blockedUntil = new Date(
          end.getTime() + profile.bufferMinutes * 60_000
        );

        if (start < rangeStart || start >= rangeEnd) continue;
        if (start < minStart) continue;

        const conflict = busy.some((b) =>
          overlaps(start, blockedUntil, b.start, b.end)
        );
        if (conflict) continue;

        slots.push({
          start: start.toISOString(),
          end: end.toISOString(),
        });
      }
    }

    if (dateKey >= endDateKey) break;
    dateKey = addCalendarDaysInZone(dateKey, 1, profile.timezone);
  }

  return slots;
}

/** Valida que el slot pedido sea un candidato libre bajo el perfil. */
export function isSlotStillAvailable(input: {
  profile: CalendarProfile;
  slotStart: Date;
  slotEnd: Date;
  busy: BusyInterval[];
  now?: Date;
}): boolean {
  const expectedEnd = new Date(
    input.slotStart.getTime() + input.profile.durationMinutes * 60_000
  );
  if (Math.abs(expectedEnd.getTime() - input.slotEnd.getTime()) > 1000) {
    return false;
  }

  const dayStart = new Date(input.slotStart.getTime() - 12 * 60 * 60 * 1000);
  const dayEnd = new Date(input.slotStart.getTime() + 12 * 60 * 60 * 1000);
  const candidates = buildAvailableSlots({
    profile: input.profile,
    from: dayStart,
    to: dayEnd,
    busy: input.busy,
    now: input.now,
  });

  return candidates.some(
    (s) =>
      Math.abs(new Date(s.start).getTime() - input.slotStart.getTime()) < 1000
  );
}
