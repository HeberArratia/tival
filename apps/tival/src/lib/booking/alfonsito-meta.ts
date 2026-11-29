/**
 * Normaliza `meta` del POST Alfonsito → campos de ficha + extras.
 * region_id 1–16 (norte→sur; 7 = Metropolitana, según contrato Alfonsito).
 */
import {
  CHILE_REGIONS,
  type ChileRegion,
  isChileRegion,
} from "@/lib/chile-regions";

/** Orden oficial Alfonsito (1–16). */
const REGION_ID_TO_KEY: Record<number, ChileRegion> = {
  1: "arica_parinacota",
  2: "tarapaca",
  3: "antofagasta",
  4: "atacama",
  5: "coquimbo",
  6: "valparaiso",
  7: "metropolitana",
  8: "ohiggins",
  9: "maule",
  10: "nuble",
  11: "biobio",
  12: "araucania",
  13: "los_rios",
  14: "los_lagos",
  15: "aysen",
  16: "magallanes",
};

export type AlfonsitoMetaNormalized = {
  /** meta crudo preservado */
  meta: Record<string, unknown>;
  region: ChileRegion | null;
  regionNombre: string | null;
  regionId: number | null;
  fondos: string[];
  fondosLabel: string | null;
  campaign: string | null;
  alfonsitoLeadId: string | null;
  dealId: string | null;
};

function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const n = Number(value.trim());
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function asString(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === "string") {
    const t = value.trim();
    return t || null;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return null;
}

function matchRegionByNombre(nombre: string): ChileRegion | null {
  const n = nombre
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();
  for (const [key, label] of Object.entries(CHILE_REGIONS) as [
    ChileRegion,
    string,
  ][]) {
    const l = label
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .toLowerCase();
    if (n.includes(l) || l.includes(n.replace(/^region\s+/, ""))) {
      return key;
    }
  }
  if (n.includes("metropolitana") || n.includes("santiago")) {
    return "metropolitana";
  }
  return null;
}

export function normalizeAlfonsitoMeta(
  raw: Record<string, unknown> | null | undefined
): AlfonsitoMetaNormalized {
  const meta = raw && typeof raw === "object" ? { ...raw } : {};

  const regionId = asNumber(meta.region_id);
  const regionNombre = asString(meta.region_nombre);

  let region: ChileRegion | null = null;
  if (regionId != null && REGION_ID_TO_KEY[regionId]) {
    region = REGION_ID_TO_KEY[regionId];
  } else if (regionNombre) {
    region = matchRegionByNombre(regionNombre);
  } else if (typeof meta.region === "string" && isChileRegion(meta.region)) {
    region = meta.region;
  }

  const fondosRaw = meta.fondos;
  const fondos: string[] = Array.isArray(fondosRaw)
    ? fondosRaw
        .map((f) => asString(f))
        .filter((f): f is string => Boolean(f))
    : typeof fondosRaw === "string" && fondosRaw.trim()
      ? fondosRaw.split(",").map((s) => s.trim()).filter(Boolean)
      : [];

  return {
    meta,
    region,
    regionNombre: regionNombre ?? (region ? CHILE_REGIONS[region] : null),
    regionId,
    fondos,
    fondosLabel: fondos.length ? fondos.join(", ") : null,
    campaign: asString(meta.campaign),
    alfonsitoLeadId: asString(meta.alfonsito_lead_id),
    dealId: asString(meta.deal_id),
  };
}
