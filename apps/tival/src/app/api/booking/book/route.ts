import { NextRequest, NextResponse } from "next/server";
import { assertBookingApiKey } from "@/lib/booking/auth";
import {
  BookingError,
  createBooking,
  serializeBooking,
} from "@/lib/booking/service";

export const runtime = "nodejs";

/**
 * POST /api/booking/book
 * Auth: x-tival-api-key | Bearer (mismo secreto que noviembre-startup).
 */
export async function POST(request: NextRequest) {
  const auth = assertBookingApiKey(request);
  if (!auth.ok) {
    return NextResponse.json(
      { ok: false, error: auth.error },
      { status: auth.status }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "El body tiene que ser JSON." },
      { status: 400 }
    );
  }

  try {
    const result = await createBooking(body);
    return NextResponse.json(
      { ok: true, ...serializeBooking(result.booking) },
      { status: result.created ? 201 : 200 }
    );
  } catch (err) {
    if (err instanceof BookingError) {
      return NextResponse.json(
        { ok: false, error: err.message, code: err.code },
        { status: err.status }
      );
    }
    console.error("[booking/book]", err);
    return NextResponse.json(
      { ok: false, error: "Error interno." },
      { status: 500 }
    );
  }
}
