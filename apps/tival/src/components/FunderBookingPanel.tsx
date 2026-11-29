import { chileRegionLabel } from "@/lib/chile-regions";

/**
 * Contexto Alfonsito en la ficha Funder (meta del booking).
 */
export function FunderBookingPanel({
  qualification,
}: {
  qualification: Record<string, unknown>;
}) {
  const meta =
    qualification.meta && typeof qualification.meta === "object"
      ? (qualification.meta as Record<string, unknown>)
      : {};

  const leadId =
    qualification.alfonsito_lead_id ?? meta.alfonsito_lead_id ?? null;
  const dealId = qualification.deal_id ?? meta.deal_id ?? null;
  const regionId = qualification.region_id ?? meta.region_id ?? null;
  const regionKey =
    typeof qualification.region === "string" ? qualification.region : null;
  const regionNombre =
    (typeof qualification.region_nombre === "string"
      ? qualification.region_nombre
      : null) ||
    (typeof meta.region_nombre === "string" ? meta.region_nombre : null) ||
    chileRegionLabel(regionKey);
  const fondos = Array.isArray(qualification.fondos)
    ? qualification.fondos.map(String)
    : Array.isArray(meta.fondos)
      ? meta.fondos.map(String)
      : [];
  const campaign =
    (typeof qualification.campaign === "string" && qualification.campaign) ||
    (typeof meta.campaign === "string" && meta.campaign) ||
    null;
  const brief =
    (typeof qualification.brief === "string" && qualification.brief) ||
    (typeof qualification.brief_text === "string" &&
      qualification.brief_text) ||
    null;

  const hasAny =
    leadId != null ||
    dealId != null ||
    regionNombre ||
    fondos.length > 0 ||
    campaign ||
    brief;

  if (!hasAny) return null;

  return (
    <div className="panel" style={{ marginBottom: "1rem" }}>
      <p className="panel-kicker">Alfonsito</p>
      <h3>Contexto del booking</h3>
      <ul className="initiative-list" style={{ marginTop: "0.65rem" }}>
        {brief ? (
          <li>
            <strong>Brief</strong> · {brief}
          </li>
        ) : null}
        {regionNombre ? (
          <li>
            <strong>Región</strong> · {regionNombre}
            {regionId != null ? (
              <span className="row-meta"> · id {String(regionId)}</span>
            ) : null}
          </li>
        ) : null}
        {fondos.length ? (
          <li>
            <strong>Fondos</strong> · {fondos.join(", ")}
          </li>
        ) : null}
        {campaign ? (
          <li>
            <strong>Campaña</strong> · {campaign}
          </li>
        ) : null}
        {leadId != null ? (
          <li>
            <strong>Lead Alfonsito</strong> ·{" "}
            <span className="mono">{String(leadId)}</span>
          </li>
        ) : null}
        {dealId != null ? (
          <li>
            <strong>Deal Brevo</strong> ·{" "}
            <span className="mono">{String(dealId)}</span>
          </li>
        ) : null}
      </ul>
    </div>
  );
}
