/**
 * Borra bookings/cases de prueba Funder + eventos Calendar asociados.
 *
 *   npx tsx scripts/cleanup-funder-smoke.ts
 *   npx tsx scripts/cleanup-funder-smoke.ts --dry
 */
import { config } from "dotenv";
config({ path: ".env.local" });

import { eq, inArray } from "drizzle-orm";
import { getDb } from "../src/db";
import {
  bookings,
  caseEvents,
  caseNotes,
  cases,
  emailThreadCases,
  playbooks,
} from "../src/db/schema";
import { resolveGoogleHostForBooking } from "../src/lib/booking/google-host";
import { deleteCalendarEvent } from "../src/lib/integrations/google-calendar/client";
import { FUNDER_PLAYBOOK_SLUG } from "../src/workspaces/alfondo/playbook-funder";

const dry = process.argv.includes("--dry");

async function main() {
  const db = await getDb();
  const [pb] = await db
    .select()
    .from(playbooks)
    .where(eq(playbooks.slug, FUNDER_PLAYBOOK_SLUG))
    .limit(1);

  const funderCases = pb
    ? await db.select().from(cases).where(eq(cases.playbookId, pb.id))
    : [];

  const allBookings = await db.select().from(bookings);
  const testBookings = allBookings.filter((b) => {
    const email = (b.contactEmail || "").toLowerCase();
    return (
      b.source === "alfonsito" ||
      email.includes("example.com") ||
      email.includes("prueba.booking") ||
      email.includes("smoke+") ||
      email.includes("funder.demo") ||
      email.includes("ana.meta")
    );
  });

  const caseIds = new Set([
    ...funderCases.map((c) => c.id),
    ...testBookings.map((b) => b.caseId).filter(Boolean) as string[],
  ]);

  const eventIds = new Set<string>();
  for (const c of funderCases) {
    if (c.googleCalendarEventId) eventIds.add(c.googleCalendarEventId);
  }
  for (const b of testBookings) {
    if (b.googleCalendarEventId) eventIds.add(b.googleCalendarEventId);
  }

  console.log({
    dry,
    funderPlaybookId: pb?.id ?? null,
    funderCases: funderCases.length,
    testBookings: testBookings.length,
    caseIds: [...caseIds],
    calendarEvents: [...eventIds],
  });

  if (dry) {
    console.log("Dry run — no se borró nada.");
    return;
  }

  // Calendar first (best-effort)
  const host = await resolveGoogleHostForBooking();
  if (host.ok) {
    for (const eventId of eventIds) {
      const del = await deleteCalendarEvent({
        accessToken: host.host.accessToken,
        eventId,
      });
      console.log("calendar delete", eventId, del.ok ? "ok" : del.error);
    }
  } else {
    console.warn("Google no conectado; solo DB:", host.error);
  }

  const bookingIds = testBookings.map((b) => b.id);
  if (bookingIds.length) {
    // Deslink case_id antes de borrar cases
    await db
      .update(bookings)
      .set({ caseId: null, updatedAt: new Date() })
      .where(inArray(bookings.id, bookingIds));
    await db.delete(bookings).where(inArray(bookings.id, bookingIds));
    console.log("bookings deleted", bookingIds.length);
  }

  const ids = [...caseIds];
  if (ids.length) {
    await db.delete(emailThreadCases).where(inArray(emailThreadCases.caseId, ids));
    await db.delete(caseNotes).where(inArray(caseNotes.caseId, ids));
    await db.delete(caseEvents).where(inArray(caseEvents.caseId, ids));
    await db.delete(cases).where(inArray(cases.id, ids));
    console.log("cases deleted", ids.length);
  }

  console.log("OK — smoke Funder limpiado.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
