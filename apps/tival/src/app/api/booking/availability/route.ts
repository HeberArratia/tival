import { NextRequest, NextResponse } from "next/server";
import { assertBookingApiKey } from "@/lib/booking/auth";
import { BookingError, getAvailability } from "@/lib/booking/service";

export const runtime = "nodejs";

/**
 * GET /api/booking/availability
 * Query: source, from?, to?, timezone?, durationMinutes?, bufferMinutes?,
 *        initiativeSlug? | calendarProfile?
 */
export async function GET(request: NextRequest) {
  const auth = assertBookingApiKey(request);
  if (!auth.ok) {
    return NextResponse.json(
      { ok: false, error: auth.error },
      { status: auth.status }
    );
  }

  const q = request.nextUrl.searchParams;
  const source = q.get("source")?.trim() || "";
  if (!source) {
    return NextResponse.json(
      { ok: false, error: "source es obligatorio." },
      { status: 400 }
    );
  }

  const durationRaw = q.get("durationMinutes");
  const bufferRaw = q.get("bufferMinutes");

  try {
    const result = await getAvailability({
      source,
      from: q.get("from"),
      to: q.get("to"),
      timezone: q.get("timezone"),
      durationMinutes: durationRaw ? Number(durationRaw) : null,
      bufferMinutes: bufferRaw ? Number(bufferRaw) : null,
      initiativeSlug: q.get("initiativeSlug") || q.get("initiative_slug"),
      calendarProfile: q.get("calendarProfile") || q.get("calendar_profile"),
    });

    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof BookingError) {
      return NextResponse.json(
        { ok: false, error: err.message, code: err.code },
        { status: err.status }
      );
    }
    console.error("[booking/availability]", err);
    return NextResponse.json(
      { ok: false, error: "Error interno." },
      { status: 500 }
    );
  }
}
