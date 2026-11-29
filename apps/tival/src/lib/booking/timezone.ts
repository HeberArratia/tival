/** Utilidades de zona horaria sin dependencias (mismo truco que bigin-import). */

export function timeZoneOffsetMs(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(date);
  const pick = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value ?? "0");
  const hour = pick("hour") === 24 ? 0 : pick("hour");
  const asUtc = Date.UTC(
    pick("year"),
    pick("month") - 1,
    pick("day"),
    hour,
    pick("minute"),
    pick("second")
  );
  return asUtc - date.getTime();
}

/** Interpreta YYYY-MM-DD + HH:MM en `timeZone` → Date UTC. */
export function zonedLocalToUtc(
  dateKey: string,
  hhmm: string,
  timeZone: string
): Date {
  const [y, m, d] = dateKey.split("-").map(Number);
  const [hh, mm] = hhmm.split(":").map(Number);
  const guess = new Date(Date.UTC(y, m - 1, d, hh, mm, 0));
  const offset = timeZoneOffsetMs(guess, timeZone);
  return new Date(guess.getTime() - offset);
}

export function formatDateKeyInZone(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const pick = (type: string) =>
    parts.find((p) => p.type === type)?.value ?? "00";
  return `${pick("year")}-${pick("month")}-${pick("day")}`;
}

export function weekdayInZone(date: Date, timeZone: string): number {
  const label = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
  }).format(date);
  const map: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  return map[label] ?? date.getUTCDay();
}

/** Suma días civiles en la zona (evita drift DST al caminar por medianoche). */
export function addCalendarDaysInZone(
  dateKey: string,
  days: number,
  timeZone: string
): string {
  const noon = zonedLocalToUtc(dateKey, "12:00", timeZone);
  const shifted = new Date(noon.getTime() + days * 24 * 60 * 60 * 1000);
  return formatDateKeyInZone(shifted, timeZone);
}
