import {
  alfondoInboundApiKey,
  readInboundApiKey,
} from "@/lib/integrations/noviembre-startup";

export { alfondoInboundApiKey, readInboundApiKey };

export type AuthResult =
  | { ok: true }
  | { ok: false; status: 401 | 500; error: string };

/** Misma key S2S que noviembre-startup / diagnóstico. */
export function assertBookingApiKey(request: {
  headers: { get(name: string): string | null };
}): AuthResult {
  const expected = alfondoInboundApiKey();
  if (!expected) {
    return {
      ok: false,
      status: 500,
      error: "Tival no tiene ALFONDO_API_KEY configurada.",
    };
  }
  const presented = readInboundApiKey(request);
  if (!presented || presented !== expected) {
    return { ok: false, status: 401, error: "No autorizado." };
  }
  return { ok: true };
}
