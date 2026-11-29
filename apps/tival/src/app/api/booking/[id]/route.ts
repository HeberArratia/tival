import { NextRequest, NextResponse } from "next/server";
import { assertBookingApiKey } from "@/lib/booking/auth";
import {
  BookingError,
  getBookingById,
  serializeBooking,
} from "@/lib/booking/service";

export const runtime = "nodejs";

/**
 * GET /api/booking/:id — estado de la reserva.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = assertBookingApiKey(request);
  if (!auth.ok) {
    return NextResponse.json(
      { ok: false, error: auth.error },
      { status: auth.status }
    );
  }

  const { id } = await context.params;

  try {
    const row = await getBookingById(id);
    if (!row) {
      return NextResponse.json(
        { ok: false, error: "Booking no encontrado.", code: "not_found" },
        { status: 404 }
      );
    }
    return NextResponse.json({ ok: true, ...serializeBooking(row) });
  } catch (err) {
    if (err instanceof BookingError) {
      return NextResponse.json(
        { ok: false, error: err.message, code: err.code },
        { status: err.status }
      );
    }
    console.error("[booking/get]", err);
    return NextResponse.json(
      { ok: false, error: "Error interno." },
      { status: 500 }
    );
  }
}
