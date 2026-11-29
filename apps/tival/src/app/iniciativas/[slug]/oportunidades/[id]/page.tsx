import { notFound, redirect } from "next/navigation";
import {
  AppShell,
  InitiativePill,
  LostReasonPill,
  SegmentPill,
  StatusPill,
  Topbar,
  dealFitFromQualification,
} from "@/components/AppShell";
import { CanvasLink } from "@/components/CanvasLink";
import {
  AssignConsultantButton,
  CaseActions,
  ConfirmMpButton,
  ConfirmTransferButton,
  CopyCalendlyLinkButton,
  MarkLostButton,
  MarkPropuestaEnviadaButton,
  MarkRealizadoButton,
  MarkWonButton,
  RequestPaymentWhatsappButton,
} from "@/components/CaseActions";
import {
  isAwaitingRescheduleActive,
  readAwaitingReschedule,
} from "@/lib/awaiting-reschedule";
import {
  buildTivalReagendaUrl,
  canShareReagendaLink,
} from "@/lib/reagenda-link";
import { MemberAvatar } from "@/components/MemberAvatar";
import {
  EventTimeline,
  NextActionPanel,
  StageRail,
} from "@/components/ProcessUI";
import { ClosingScoreEditor } from "@/components/ClosingScoreEditor";
import { DealFitEditor } from "@/components/DealFitEditor";
import { DiagnosticoEnrichmentPanel } from "@/components/DiagnosticoAnswers";
import { NoviembreStartupSolicitudPanel } from "@/components/NoviembreStartupSolicitud";
import { FunderActions } from "@/components/FunderActions";
import { FunderBookingPanel } from "@/components/FunderBookingPanel";
import { VentaDirectaActions } from "@/components/VentaDirectaActions";
import {
  OpportunityExtras,
  OpportunityFieldValues,
} from "@/components/OpportunityFields";
import { OpportunityIdentityEditor } from "@/components/OpportunityIdentityEditor";
import { CaseEmailThreads } from "@/components/CaseEmailThreads";
import { OpportunityNotes } from "@/components/OpportunityNotes";
import { OpportunityTabs } from "@/components/OpportunityTabs";
import { ProductEditor } from "@/components/ProductEditor";
import { RegionEditor } from "@/components/RegionEditor";
import { SegmentEditor } from "@/components/SegmentEditor";
import { listCaseNotes } from "@/lib/case-notes";
import { caseTitle, getCaseWithEvents, getStagesForCase } from "@/lib/cases";
import {
  getGmailMailboxSyncState,
  listEmailThreadsForCase,
} from "@/lib/integrations/gmail/sync";
import {
  extrasForCase,
  initiativeForCase,
  opportunityHref,
  PB_CONSULTORIA,
  resolveOpportunityFields,
  caseSegmentInfo,
  segmentForCase,
} from "@/lib/fake-data";
import {
  listCompaniesForContact,
  listPhonesForContact,
} from "@/lib/identity";
import { memberById } from "@/lib/members-catalog";
import { membersWithRole } from "@/lib/members";
import { nextActionForCase } from "@/lib/process-effects";
import { getPostMeetState } from "@/lib/integrations/post-meet-collect";
import { lostReasonLabel } from "@/lib/lost-reasons";
import {
  diagnosticoCreditForSlug,
  formatClp,
  productKeysFromQualification,
  quoteProductLines,
  sumQuotedPrices,
  toProductOption,
} from "@/lib/products";
import { listProducts } from "@/lib/products-db";
import { isChileRegion } from "@/lib/chile-regions";

export const dynamic = "force-dynamic";

/** Oportunidad anidada — vista ops (sin glosario de arquitectura). */
export default async function IniciativaOportunidadPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const { slug, id } = await params;
  const { tab: tabParam } = await searchParams;
  const data = await getCaseWithEvents(id).catch(() => null);
  if (!data) notFound();

  const { case: c, events } = data;
  const ini = initiativeForCase(c);
  const canonical = opportunityHref(c);
  if (ini?.slug && ini.slug !== slug) {
    redirect(canonical);
  }

  const stages = await getStagesForCase(c);
  const currentStage = stages.find((s) => s.id === c.currentStageId);
  const segInfo = caseSegmentInfo(c);
  const seg = segInfo?.segment ?? null;
  const fieldRows = resolveOpportunityFields(c);
  const extras = extrasForCase(c);
  const qualification = (c.qualification ?? {}) as Record<string, unknown>;
  const currentClosingScore =
    typeof qualification.closing_score === "string"
      ? qualification.closing_score
      : null;
  const currentDealFit = dealFitFromQualification(qualification);
  const currentRegion =
    typeof qualification.region === "string" &&
    isChileRegion(qualification.region)
      ? qualification.region
      : null;
  const phones = c.contactId
    ? await listPhonesForContact(c.contactId)
    : [];
  const contactCompanies = c.contactId
    ? await listCompaniesForContact(c.contactId)
    : [];
  const creditClp = diagnosticoCreditForSlug(ini?.slug);
  const currentProductKeys = productKeysFromQualification(qualification);
  const postMeet = getPostMeetState(c);
  const canGenerateProposal = Boolean(
    c.assignedConsultantId &&
      postMeet.moved?.some((m) => m.kind === "notes")
  );
  const catalogProducts = await listProducts({ activeOnly: false }).catch(
    () => []
  );
  const productOptions = catalogProducts
    .filter((p) => p.active || currentProductKeys.includes(p.key))
    .map(toProductOption);
  const quotedLines = quoteProductLines(qualification, productOptions, {
    creditClp,
  });
  const productsTotal = sumQuotedPrices(quotedLines);
  const isVentaDirecta = stages.some((stage) => stage.key === "contactado");
  const isFunder = stages.some((stage) => stage.key === "reunion_agendada");
  const isConsultoria =
    !isVentaDirecta &&
    !isFunder &&
    (c.playbookId === PB_CONSULTORIA ||
      ini?.playbookId === PB_CONSULTORIA ||
      stages.some((stage) => stage.key === "pagado"));
  const consultants = (await membersWithRole("consultor")).map((m) => ({
    id: m.id,
    name: m.name,
  }));
  const assignedConsultant = memberById(c.assignedConsultantId);
  const awaiting = readAwaitingReschedule(qualification);
  const awaitingActive = isAwaitingRescheduleActive(qualification);
  const calendlyBase =
    typeof ini?.config?.calendlyUrl === "string"
      ? ini.config.calendlyUrl
      : null;
  const rescheduleUrl =
    typeof qualification.reschedule_url === "string"
      ? qualification.reschedule_url
      : null;
  const reagendaShareLink = canShareReagendaLink({
    status: c.status,
    scheduledAt: c.scheduledAt,
    qualification,
    hasRescheduleUrl: Boolean(rescheduleUrl),
    hasCalendlyBase: Boolean(calendlyBase),
  })
    ? buildTivalReagendaUrl(c.id)
    : null;
  const ventaDirectaNext =
    currentStage?.key === "ganado"
      ? {
          title: "Ganado",
          body: "Etapa terminal. Trato cerrado.",
          tone: "wait" as const,
        }
      : currentStage?.key === "perdido"
        ? {
            title: "Perdido",
            body: "Etapa terminal. El motivo queda en la ficha.",
            tone: "wait" as const,
          }
        : currentStage?.key === "propuesta_enviada"
          ? {
              title: "Cerrar la propuesta",
              body: "Marcá ganado si compró, o perdido si no sigue.",
              tone: "ops" as const,
            }
          : currentStage?.key === "contactado"
            ? {
                title: "Enviar la propuesta",
                body: "Cuando salga, pasá la oportunidad a Propuesta enviada.",
                tone: "ops" as const,
              }
            : {
                title: "Contactar",
                body: "La solicitud ya está en Lead entrante. Cuando haya conversación, pasala a Contactado.",
                tone: "ops" as const,
              };
  const funderNext =
    currentStage?.key === "ganado"
      ? {
          title: "Ganado",
          body: "Etapa terminal. Trato cerrado.",
          tone: "wait" as const,
        }
      : currentStage?.key === "perdido"
        ? {
            title: "Perdido",
            body: "Etapa terminal. El motivo queda en la ficha.",
            tone: "wait" as const,
          }
        : currentStage?.key === "propuesta_enviada"
          ? {
              title: "Cerrar la propuesta",
              body: "Marcá ganado si contrató, o perdido si no sigue.",
              tone: "ops" as const,
            }
          : currentStage?.key === "diagnostico_realizado"
            ? {
                title: "Enviar propuesta",
                body: "Cuando salga, pasá a Propuesta enviada.",
                tone: "ops" as const,
              }
            : currentStage?.key === "reunion_confirmada"
              ? {
                  title: "Completar diagnóstico",
                  body: "Tras la reunión, marcá Diagnóstico realizado.",
                  tone: "ops" as const,
                }
              : {
                  title: "Confirmar reunión",
                  body: "Cuando la llamada ocurra, pasá a Reunión confirmada.",
                  tone: "ops" as const,
                };
  const next = isVentaDirecta
    ? ventaDirectaNext
    : isFunder
      ? funderNext
      : nextActionForCase({
          status: c.status,
          paymentStatus: c.paymentStatus,
          stageKey: currentStage?.key,
          stageRequiresHuman: currentStage?.requiresHuman,
          isConsultoria,
          assignedConsultantId: c.assignedConsultantId,
          assignedConsultantName: assignedConsultant?.name ?? null,
          awaitingReschedule: awaitingActive,
          awaitingRescheduleUntil: awaiting?.until ?? null,
        });
  const shellActive =
    ini?.slug === "diagnostico"
      ? "diagnostico"
      : ini?.slug === "noviembre-startup"
        ? "noviembre-startup"
        : ini?.slug === "contratacion" || isFunder
          ? "funder"
          : "iniciativas";
  const contactHref = c.contactId
    ? `/contactos/${c.contactId}`
    : "/contactos";
  const iniHref =
    ini?.slug === "diagnostico"
      ? "/procesos/diagnostico"
      : ini?.slug === "noviembre-startup"
        ? "/procesos/noviembre-startup"
        : ini?.slug === "contratacion" || isFunder
          ? "/procesos/funder"
          : ini
            ? `/iniciativas/${ini.slug}`
            : "/iniciativas";
  const notes = await listCaseNotes(c.id);
  const emailThreads = await listEmailThreadsForCase(c.id);
  const gmailSync = await getGmailMailboxSyncState(c.workspaceId);
  const initialTab =
    tabParam === "productos" ||
    tabParam === "notas" ||
    tabParam === "correos" ||
    tabParam === "timeline"
      ? tabParam
      : "general";

  return (
    <AppShell active={shellActive}>
      <Topbar
        title={caseTitle(c)}
        subtitle={[c.contact?.name, c.contact?.email]
          .filter(Boolean)
          .join(" · ")}
        aside={
          currentProductKeys.length ? (
            <div className="opp-importe">
              <span>Importe</span>
              <strong>{formatClp(productsTotal)}</strong>
              <em>
                {currentProductKeys.length} producto
                {currentProductKeys.length === 1 ? "" : "s"}
              </em>
            </div>
          ) : null
        }
        actions={
          isVentaDirecta ? (
            <VentaDirectaActions
              caseId={c.id}
              status={c.status}
              stageKey={currentStage?.key}
            />
          ) : isFunder ? (
            <FunderActions
              caseId={c.id}
              status={c.status}
              stageKey={currentStage?.key}
            />
          ) : isConsultoria ? (
            <CaseActions
              caseId={c.id}
              status={c.status}
              paymentStatus={c.paymentStatus}
              stageKey={currentStage?.key}
              hasScheduledAt={Boolean(c.scheduledAt)}
              hasPhone={Boolean(
                c.contact?.primaryPhone ?? phones[0]?.phone
              )}
              calendlyLink={reagendaShareLink}
              canGenerateProposal={canGenerateProposal}
            />
          ) : (
            <span className="pill pill-warn">acciones etapa 2</span>
          )
        }
      />
      <div className="content">
        <p className="row-meta" style={{ marginBottom: "0.75rem" }}>
          <CanvasLink href={iniHref} style={{ textDecoration: "underline" }}>
            ← {ini?.name ?? slug}
          </CanvasLink>
        </p>

        <div style={{ marginBottom: "1rem" }}>
          <InitiativePill initiative={ini} />{" "}
          <SegmentPill
            segment={seg}
            status={segInfo?.status}
            label={
              typeof qualification.segmento_label === "string"
                ? qualification.segmento_label
                : null
            }
          />{" "}
          {["cancelled", "no_show", "rescheduled_away"].includes(c.status) ? (
            <StatusPill status={c.status} />
          ) : null}{" "}
          {awaitingActive ? (
            <span className="pill pill-warn" title={awaiting?.until ?? undefined}>
              esperando reagenda
            </span>
          ) : null}{" "}
          {!isVentaDirecta &&
          !isFunder &&
          c.paymentStatus !== "paid" &&
          c.status === "open" ? (
            <span className="pill pill-warn">sin pago</span>
          ) : null}{" "}
          {c.paymentStatus === "paid" &&
          currentStage?.key !== "perdido" &&
          currentStage?.key !== "ganado" ? (
            <span className="pill pill-ok">pagado</span>
          ) : null}{" "}
          {currentStage ? (
            <span className="pill">{currentStage.name}</span>
          ) : null}{" "}
          {assignedConsultant ? (
            <span
              className="pill pill-role-consultor"
              style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem" }}
            >
              <MemberAvatar
                memberId={assignedConsultant.id}
                name={assignedConsultant.name}
                size="sm"
              />
              {assignedConsultant.name}
            </span>
          ) : c.paymentStatus === "paid" &&
            currentStage?.key !== "perdido" &&
            currentStage?.key !== "ganado" ? (
            <span className="pill pill-warn">sin consultor</span>
          ) : null}{" "}
          {c.lostReason ? <LostReasonPill reason={c.lostReason} /> : null}
        </div>

        {currentStage?.key === "perdido" ? (
          <div className="panel" style={{ marginBottom: "1rem" }}>
            <p className="panel-kicker">Cierre</p>
            <h3>Perdido</h3>
            <p className="lede" style={{ marginTop: "0.35rem" }}>
              Motivo:{" "}
              <strong>{lostReasonLabel(c.lostReason) ?? "Sin motivo"}</strong>
            </p>
          </div>
        ) : null}

        {c.status === "cancelled" ? (
          <div className="panel" style={{ marginBottom: "1rem" }}>
            <p className="panel-kicker">Cierre</p>
            <h3>Cancelada</h3>
            <p className="lede" style={{ marginTop: "0.35rem" }}>
              Motivo:{" "}
              <strong>
                {c.cancelReason === "superseded"
                  ? "Duplicada · superseded (otra opp vigente)"
                  : c.cancelReason ?? "Sin motivo"}
              </strong>
            </p>
          </div>
        ) : null}

        {awaitingActive ? (
          <div className="panel" style={{ marginBottom: "1rem" }}>
            <p className="panel-kicker">Reagenda</p>
            <h3>Esperando reagenda</h3>
            <p className="lede" style={{ marginTop: "0.35rem" }}>
              No asistió al slot anterior. Compartí el link prefildado; al
              agendar se actualiza esta misma oportunidad
              {awaiting?.until
                ? ` · chance hasta ${new Date(awaiting.until).toLocaleDateString(
                    "es-CL",
                    { day: "numeric", month: "short", year: "numeric" }
                  )}`
                : ""}
              .
            </p>
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: "0.5rem",
                marginTop: "0.75rem",
              }}
            >
              <CopyCalendlyLinkButton
                url={reagendaShareLink}
                label="Copiar link reagenda"
                className="btn btn-primary"
              />
            </div>
          </div>
        ) : null}

        {next && !awaitingActive ? (
          <NextActionPanel
            hint={next}
            actions={
              isVentaDirecta &&
              currentStage?.key !== "perdido" &&
              currentStage?.key !== "ganado" ? (
                <VentaDirectaActions
                  caseId={c.id}
                  status={c.status}
                  stageKey={currentStage?.key}
                />
              ) : isFunder &&
                currentStage?.key !== "perdido" &&
                currentStage?.key !== "ganado" ? (
                <FunderActions
                  caseId={c.id}
                  status={c.status}
                  stageKey={currentStage?.key}
                />
              ) : isConsultoria &&
              currentStage?.key !== "perdido" &&
              currentStage?.key !== "ganado" &&
              c.status !== "no_show" ? (
                <>
                  {c.paymentStatus !== "paid" ? (
                    <>
                      <RequestPaymentWhatsappButton
                        caseId={c.id}
                        status={c.status}
                        paymentStatus={c.paymentStatus}
                        stageKey={currentStage?.key}
                        hasPhone={Boolean(
                          c.contact?.primaryPhone ?? phones[0]?.phone
                        )}
                        hasScheduledAt={Boolean(c.scheduledAt)}
                        className="btn btn-primary"
                      />
                      <ConfirmTransferButton
                        caseId={c.id}
                        status={c.status}
                        paymentStatus={c.paymentStatus}
                        stageKey={currentStage?.key}
                        hasPhone={Boolean(
                          c.contact?.primaryPhone ?? phones[0]?.phone
                        )}
                        className="btn"
                      />
                      <ConfirmMpButton
                        caseId={c.id}
                        status={c.status}
                        paymentStatus={c.paymentStatus}
                        stageKey={currentStage?.key}
                        hasPhone={Boolean(
                          c.contact?.primaryPhone ?? phones[0]?.phone
                        )}
                        className="btn"
                      />
                    </>
                  ) : null}
                  <AssignConsultantButton
                    caseId={c.id}
                    status={c.status}
                    paymentStatus={c.paymentStatus}
                    stageKey={currentStage?.key}
                    currentConsultantId={c.assignedConsultantId}
                    consultants={consultants}
                    className="btn btn-primary"
                  />
                  {currentStage?.key === "pagado" ? (
                    <MarkRealizadoButton
                      caseId={c.id}
                      status={c.status}
                      stageKey={currentStage.key}
                      currentClosingScore={currentClosingScore}
                      currentDealFit={currentDealFit}
                      currentRegion={currentRegion}
                      currentLines={quotedLines}
                      creditClp={creditClp}
                      productOptions={productOptions}
                      suggestedSegmento={
                        c.segmentoSugerido ??
                        (typeof qualification.segmento_sugerido === "string"
                          ? qualification.segmento_sugerido
                          : typeof qualification.segmento === "string"
                            ? qualification.segmento
                            : segInfo?.status === "sugerido"
                              ? segInfo.code
                              : null)
                      }
                      currentSegmento={
                        typeof qualification.segmento_confirmado === "string"
                          ? qualification.segmento_confirmado
                          : segInfo?.status === "validado"
                            ? segInfo.code
                            : null
                      }
                    />
                  ) : null}
                  {currentStage?.key === "realizado" ? (
                    <MarkPropuestaEnviadaButton
                      caseId={c.id}
                      status={c.status}
                      stageKey={currentStage.key}
                    />
                  ) : null}
                  {currentStage?.key === "propuesta_enviada" ? (
                    <>
                      <MarkWonButton
                        caseId={c.id}
                        status={c.status}
                        stageKey={currentStage.key}
                      />
                      <MarkLostButton
                        caseId={c.id}
                        status={c.status}
                        paymentStatus={c.paymentStatus}
                        stageKey={currentStage.key}
                        className="btn btn-ghost"
                        reason="no_compra"
                      />
                    </>
                  ) : null}
                </>
              ) : null
            }
          />
        ) : null}

        <div className="grid-2" style={{ marginTop: "1rem" }}>
          <div>
            <OpportunityTabs
              initialTab={initialTab}
              productsCount={currentProductKeys.length}
              notesCount={notes.length}
              emailsCount={emailThreads.length}
              general={
                <>
                  <div className="panel" style={{ marginBottom: "1rem" }}>
                    <p className="panel-kicker">Identidad</p>
                    <div style={{ marginTop: "0.5rem" }}>
                      <OpportunityIdentityEditor
                        caseId={c.id}
                        contact={c.contact}
                        contactHref={contactHref}
                        phoneLabel={
                          c.contact?.primaryPhone ??
                          phones[0]?.phone ??
                          null
                        }
                        companies={contactCompanies}
                        primaryCompanyId={c.companyId}
                      />
                    </div>
                  </div>

                  {isVentaDirecta ? (
                    <NoviembreStartupSolicitudPanel qualification={qualification} />
                  ) : null}

                  {isFunder ? (
                    <FunderBookingPanel qualification={qualification} />
                  ) : null}

                  {isVentaDirecta ? null : (
                  <div className="panel" style={{ marginBottom: "1rem" }}>
                    <p className="panel-kicker">Ficha</p>
                    <h3>Datos de esta oportunidad</h3>
                    <OpportunityFieldValues
                      rows={
                        isConsultoria
                          ? fieldRows.filter(
                              (r) =>
                                r.def.key !== "closing_score" &&
                                r.def.key !== "deal_fit" &&
                                r.def.key !== "region"
                            )
                          : fieldRows
                      }
                    />
                    {isConsultoria ? (
                      <div
                        style={{
                          marginTop: "0.85rem",
                          display: "grid",
                          gap: "0.85rem",
                        }}
                      >
                        <SegmentEditor
                          caseId={c.id}
                          currentSegmento={
                            segInfo?.status === "validado"
                              ? segInfo.code
                              : typeof qualification.segmento_confirmado ===
                                  "string"
                                ? qualification.segmento_confirmado
                                : null
                          }
                          suggestedSegmento={
                            c.segmentoSugerido ??
                            (typeof qualification.segmento_sugerido ===
                            "string"
                              ? qualification.segmento_sugerido
                              : segInfo?.status === "sugerido"
                                ? segInfo.code
                                : null)
                          }
                          suggestedLabel={
                            typeof qualification.segmento_label === "string"
                              ? qualification.segmento_label
                              : null
                          }
                        />
                        <RegionEditor
                          caseId={c.id}
                          currentRegion={currentRegion}
                        />
                      </div>
                    ) : null}
                  </div>
                  )}

                  <DiagnosticoEnrichmentPanel
                    qualification={qualification}
                    landingSource={c.landingSource}
                    segmentoSugerido={
                      c.segmentoSugerido ??
                      (typeof qualification.segmento_sugerido === "string"
                        ? qualification.segmento_sugerido
                        : segInfo?.status === "sugerido"
                          ? segInfo.code
                          : null)
                    }
                  />

                  {isConsultoria ? (
                    <>
                      <div className="panel" style={{ marginTop: "1rem" }}>
                        <p className="panel-kicker">Temperatura</p>
                        <h3>Temperatura comercial</h3>
                        <p className="lede" style={{ marginTop: "0.35rem" }}>
                          Momentum del deal. Opcional — actualizalo cuando
                          cambie.
                        </p>
                        <div style={{ marginTop: "0.75rem" }}>
                          <ClosingScoreEditor
                            caseId={c.id}
                            currentClosingScore={currentClosingScore}
                          />
                        </div>
                      </div>
                      <div className="panel" style={{ marginTop: "1rem" }}>
                        <p className="panel-kicker">Fit</p>
                        <h3>Calificación del deal</h3>
                        <p className="lede" style={{ marginTop: "0.35rem" }}>
                          Qué tan bueno es el proyecto para nosotros.
                          Independiente de la temperatura.
                        </p>
                        <div style={{ marginTop: "0.75rem" }}>
                          <DealFitEditor
                            caseId={c.id}
                            currentDealFit={currentDealFit}
                          />
                        </div>
                      </div>
                    </>
                  ) : null}

                  {Object.keys(extras).length > 0 ? (
                    <details className="panel" style={{ marginTop: "1rem" }}>
                      <summary
                        className="panel-kicker"
                        style={{ cursor: "pointer" }}
                      >
                        Origen / tracking
                      </summary>
                      <div style={{ marginTop: "0.65rem" }}>
                        <OpportunityExtras extras={extras} />
                        <p
                          className="lede mono"
                          style={{ marginTop: "0.5rem" }}
                        >
                          id {c.id}
                        </p>
                        <p className="lede mono">path {canonical}</p>
                      </div>
                    </details>
                  ) : (
                    <section className="panel" style={{ marginTop: "1rem" }}>
                      <p className="panel-kicker">Referencias</p>
                      <p className="lede mono">id {c.id}</p>
                    </section>
                  )}
                </>
              }
              products={
                <div className="panel">
                  <p className="panel-kicker">Catálogo</p>
                  <h3>Productos de esta oportunidad</h3>
                  <p className="lede" style={{ marginTop: "0.35rem" }}>
                    {creditClp > 0
                      ? "Al agregar, el precio parte con el descuento del diagnóstico. Podés ajustarlo: solo cambia en esta oportunidad."
                      : "Buscá y agregá. El precio se puede ajustar y solo cambia en esta oportunidad."}
                  </p>
                  <div style={{ marginTop: "0.85rem" }}>
                    <ProductEditor
                      caseId={c.id}
                      lines={quotedLines}
                      options={productOptions}
                      creditClp={creditClp}
                    />
                  </div>
                </div>
              }
              notes={
                <div className="panel">
                  <p className="panel-kicker">Consultor</p>
                  <h3>Notas</h3>
                  <p className="lede" style={{ marginTop: "0.35rem" }}>
                    Apuntes internos de esta oportunidad. Editables y
                    eliminables.
                  </p>
                  <div style={{ marginTop: "0.85rem" }}>
                    <OpportunityNotes caseId={c.id} initialNotes={notes} />
                  </div>
                </div>
              }
              emails={
                <div className="panel">
                  <p className="panel-kicker">Gmail · hablemos@</p>
                  <h3>Correos</h3>
                  <p className="lede" style={{ marginTop: "0.35rem" }}>
                    Cadenas consultor–cliente sincronizadas desde el buzón
                    compartido (solo lectura).
                  </p>
                  <div style={{ marginTop: "0.85rem" }}>
                    <CaseEmailThreads
                      threads={emailThreads}
                      sync={gmailSync}
                    />
                  </div>
                </div>
              }
              timeline={
                <div className="panel">
                  <p className="panel-kicker">Historia</p>
                  <h3>Timeline</h3>
                  <div style={{ marginTop: "0.85rem" }}>
                    <EventTimeline events={events} />
                  </div>
                </div>
              }
            />
          </div>

          <div>
            <section className="panel">
              <p className="panel-kicker">Proceso</p>
              <h3>Etapa actual</h3>
              <div style={{ marginTop: "0.9rem" }}>
                <StageRail
                  stages={stages}
                  currentStageId={c.currentStageId}
                  showEffects={false}
                />
              </div>
            </section>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
