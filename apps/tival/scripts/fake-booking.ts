/**
 * Smoke de la API de booking (Alfonsito / Funder).
 *
 *   npm run fake:booking
 *   npm run fake:booking -- --http
 *   npm run fake:booking -- --slots-only
 *
 * Sin --http: llama al dominio directo (availability + book).
 * Con --http: GET/POST a NEXT_PUBLIC_APP_URL con x-tival-api-key.
 * --slots-only: solo calcula slots del perfil funder (sin Google ni DB).
 */
import { config } from "dotenv";
config({ path: ".env.local" });

process.env.USE_PGLITE = process.env.USE_PGLITE || "1";

import { randomUUID } from "crypto";
import { FUNDER_PROFILE } from "../src/lib/booking/profiles";
import { buildAvailableSlots } from "../src/lib/booking/slots";
import {
  createBooking,
  getAvailability,
  getBookingById,
  serializeBooking,
} from "../src/lib/booking/service";

const viaHttp = process.argv.includes("--http");
const slotsOnly = process.argv.includes("--slots-only");

function apiKey() {
  return (
    process.env.ALFONDO_API_KEY?.trim() ||
    process.env.TIVAL_API_KEY?.trim() ||
    ""
  );
}

function baseUrl() {
  return (
    process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000"
  ).replace(/\/$/, "");
}

async function httpJson(
  method: string,
  path: string,
  body?: unknown
): Promise<{ status: number; json: Record<string, unknown> }> {
  const headers: Record<string, string> = {
    "x-tival-api-key": apiKey(),
  };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(`${baseUrl()}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = (await res.json()) as Record<string, unknown>;
  return { status: res.status, json };
}

async function runSlotsOnly() {
  const now = new Date();
  const to = new Date(now.getTime() + FUNDER_PROFILE.horizonDays * 86400_000);
  const slots = buildAvailableSlots({
    profile: FUNDER_PROFILE,
    from: now,
    to,
    busy: [],
    now,
  });
  console.log("perfil", FUNDER_PROFILE.id, {
    durationMinutes: FUNDER_PROFILE.durationMinutes,
    bufferMinutes: FUNDER_PROFILE.bufferMinutes,
    window: `${FUNDER_PROFILE.windowStart}–${FUNDER_PROFILE.windowEnd}`,
  });
  console.log("slots (sin busy)", slots.length);
  console.log(slots.slice(0, 8));
}

async function runDirect() {
  const avail = await getAvailability({ source: "alfonsito" });
  console.log("availability", {
    profile: avail.profile,
    slots: avail.slots.length,
    first: avail.slots[0] ?? null,
  });
  if (!avail.slots[0]) {
    console.error("No hay slots libres en los próximos 7 días.");
    process.exit(1);
  }

  const idem = randomUUID();
  const body = {
    schema_version: "booking-v1",
    source: "alfonsito",
    idempotency_key: idem,
    initiative_slug: "contratacion",
    slot: {
      start: avail.slots[0].start,
      end: avail.slots[0].end,
      timezone: avail.timezone,
    },
    contact: {
      full_name: "Smoke Booking",
      email: `smoke+booking-${Date.now()}@example.com`,
      phone: "+56900000000",
    },
    brief: "Smoke test fake:booking",
    meta: { landing_source: "alfonsito", campaign: "smoke" },
  };

  const created = await createBooking(body);
  console.log("book", created.created ? 201 : 200, serializeBooking(created.booking));

  const replay = await createBooking(body);
  console.log(
    "idempotencia",
    replay.created ? "FAIL created again" : "OK",
    replay.booking.id === created.booking.id
  );

  const got = await getBookingById(created.booking.id);
  console.log("get", got ? serializeBooking(got) : null);
}

async function runHttp() {
  if (!apiKey()) {
    console.error("Falta ALFONDO_API_KEY / TIVAL_API_KEY en .env.local");
    process.exit(1);
  }

  const avail = await httpJson(
    "GET",
    `/api/booking/availability?source=alfonsito`
  );
  console.log("availability", avail.status, {
    ok: avail.json.ok,
    slots: Array.isArray(avail.json.slots)
      ? (avail.json.slots as unknown[]).length
      : avail.json,
  });

  const slots = (avail.json.slots as { start: string; end: string }[]) || [];
  if (!avail.json.ok || !slots[0]) {
    console.error("Sin slots; abort.");
    process.exit(1);
  }

  const idem = randomUUID();
  const body = {
    schema_version: "booking-v1",
    source: "alfonsito",
    idempotency_key: idem,
    initiative_slug: "contratacion",
    slot: {
      start: slots[0].start,
      end: slots[0].end,
      timezone: "America/Santiago",
    },
    contact: {
      full_name: "Smoke Booking HTTP",
      email: `smoke+http-${Date.now()}@example.com`,
    },
    brief: "Smoke --http",
  };

  const booked = await httpJson("POST", "/api/booking/book", body);
  console.log("book", booked.status, booked.json);

  const replay = await httpJson("POST", "/api/booking/book", body);
  console.log("idempotencia", replay.status, {
    same_id: replay.json.booking_id === booked.json.booking_id,
  });

  const id = String(booked.json.booking_id || "");
  if (id) {
    const got = await httpJson("GET", `/api/booking/${id}`);
    console.log("get", got.status, {
      meet_url: got.json.meet_url,
      google_calendar_event_id: got.json.google_calendar_event_id,
    });
  }
}

async function main() {
  if (slotsOnly) {
    await runSlotsOnly();
    return;
  }
  if (viaHttp) {
    await runHttp();
    return;
  }
  await runDirect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
