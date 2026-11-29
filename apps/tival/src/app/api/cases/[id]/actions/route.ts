import { NextRequest, NextResponse } from "next/server";
import {
  addCompanyToCase,
  assignConsultant,
  cancelCase,
  markDiagnosticoRealizado,
  markLost,
  markNoShow,
  markNoShowAwaitingReschedule,
  markPaid,
  markPropuestaEnviada,
  markWon,
  setClosingScore,
  setDealFit,
  setPrimaryCompany,
  setProducts,
  setRegion,
  setSegmento,
  unlinkCompanyFromCase,
  updateCaseCompany,
} from "@/lib/cases";
import {
  addCaseNote,
  deleteCaseNote,
  updateCaseNote,
} from "@/lib/case-notes";
import { actorLabel, getSessionUser } from "@/lib/auth/session";
import { isChileRegion } from "@/lib/chile-regions";
import { isClosingScore } from "@/lib/closing-scores";
import { isDealFit } from "@/lib/deal-fits";
import { isLostReason } from "@/lib/lost-reasons";
import { isMemberId } from "@/lib/members-catalog";
import { parseProductLineInputs } from "@/lib/products";
import { moveFunderStage } from "@/lib/booking/funder-case";
import { moveVentaDirectaStage } from "@/lib/integrations/noviembre-startup";
import { retryN8nProposal } from "@/lib/integrations/n8n-proposal";
import {
  blockWhatsappUser,
  notifyNoPagoCancelledWhatsapp,
  requestPaymentProofWhatsapp,
} from "@/lib/integrations/kapso-whatsapp";

export const runtime = "nodejs";

/** `products` (key + precio) o, si no viene, `productKeys` / `productKey`. */
function productLinesFromBody(body: {
  products?: unknown;
  productKeys?: unknown;
  productKey?: unknown;
}) {
  const parsed = parseProductLineInputs(body?.products);
  if (parsed) return parsed;
  if (Array.isArray(body?.productKeys)) {
    return parseProductLineInputs(body.productKeys) ?? [];
  }
  if (typeof body?.productKey === "string" && body.productKey.trim()) {
    return [{ key: body.productKey.trim(), priceClp: null }];
  }
  return null;
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  try {
    const session = await getSessionUser();
    if (!session) {
      return NextResponse.json(
        { ok: false, error: "unauthorized" },
        { status: 401 }
      );
    }
    const actor = actorLabel(session);

    const body = await request.json();
    const action = body?.action as string;

    if (action === "confirm_transfer" || action === "confirm_mp") {
      const notifyWhatsapp = body?.notifyWhatsapp === true;
      const result = await markPaid({
        caseId: id,
        method: action === "confirm_mp" ? "mercadopago" : "transferencia",
        confirmedBy: actor,
        notifyWhatsapp,
      });
      return NextResponse.json({ ok: true, case: result.case });
    }

    if (action === "request_payment_whatsapp") {
      const result = await requestPaymentProofWhatsapp({
        caseId: id,
        actor,
      });
      if (!result.ok) {
        const status =
          result.error === "case_not_found"
            ? 404
            : result.error === "kapso_not_configured" ||
                result.error === "kapso_api_key_missing" ||
                result.error === "kapso_phone_number_id_missing"
              ? 503
              : 400;
        return NextResponse.json(
          { ok: false, error: result.error },
          { status }
        );
      }
      return NextResponse.json({
        ok: true,
        to: result.to,
        wamid: result.wamid,
      });
    }

    if (action === "block_whatsapp") {
      const result = await blockWhatsappUser({
        caseId: id,
        actor,
      });
      if (!result.ok) {
        const status =
          result.error === "case_not_found"
            ? 404
            : result.error === "kapso_not_configured" ||
                result.error === "kapso_api_key_missing" ||
                result.error === "kapso_phone_number_id_missing"
              ? 503
              : 400;
        return NextResponse.json(
          { ok: false, error: result.error },
          { status }
        );
      }
      return NextResponse.json({ ok: true, to: result.to });
    }

    if (action === "assign_consultant") {
      const consultantId =
        typeof body?.consultantId === "string" ? body.consultantId.trim() : "";
      if (!consultantId || !isMemberId(consultantId)) {
        return NextResponse.json(
          { ok: false, error: "invalid_consultant" },
          { status: 400 }
        );
      }
      const row = await assignConsultant({
        caseId: id,
        consultantId,
        actor,
      });
      return NextResponse.json({ ok: true, case: row });
    }

    if (action === "mark_lost") {
      const raw = typeof body?.reason === "string" ? body.reason : "no_pago";
      const reason = isLostReason(raw) ? raw : "no_pago";
      const notifyWhatsapp = body?.notifyWhatsapp === true;
      const row = await markLost({
        caseId: id,
        reason,
        actor,
      });
      let whatsapp: Awaited<
        ReturnType<typeof notifyNoPagoCancelledWhatsapp>
      > | null = null;
      if (notifyWhatsapp && reason === "no_pago") {
        whatsapp = await notifyNoPagoCancelledWhatsapp({
          caseId: id,
          actor,
        });
      }
      return NextResponse.json({ ok: true, case: row, whatsapp });
    }

    if (action === "mark_realizado") {
      const rawScore =
        typeof body?.closingScore === "string" ? body.closingScore : null;
      const closingScore = isClosingScore(rawScore) ? rawScore : null;
      const rawFit =
        typeof body?.dealFit === "string" ? body.dealFit : null;
      const dealFit = isDealFit(rawFit) ? rawFit : null;
      const rawRegion = typeof body?.region === "string" ? body.region : null;
      const region = isChileRegion(rawRegion) ? rawRegion : null;
      const products = productLinesFromBody(body);
      const segmento =
        typeof body?.segmento === "string" && body.segmento.trim()
          ? body.segmento.trim()
          : null;
      const row = await markDiagnosticoRealizado({
        caseId: id,
        actor,
        closingScore,
        dealFit,
        region,
        products,
        segmento,
      });
      return NextResponse.json({ ok: true, case: row });
    }

    if (action === "mark_propuesta_enviada") {
      const row = await markPropuestaEnviada({
        caseId: id,
        actor,
      });
      return NextResponse.json({ ok: true, case: row });
    }

    if (action === "mark_won") {
      const row = await markWon({
        caseId: id,
        actor,
      });
      return NextResponse.json({ ok: true, case: row });
    }

    if (action === "set_closing_score") {
      const raw = typeof body?.closingScore === "string" ? body.closingScore : null;
      const closingScore = isClosingScore(raw) ? raw : null;
      const row = await setClosingScore({
        caseId: id,
        closingScore,
        actor,
      });
      return NextResponse.json({ ok: true, case: row });
    }

    if (action === "set_deal_fit") {
      const raw = typeof body?.dealFit === "string" ? body.dealFit : null;
      const dealFit = isDealFit(raw) ? raw : null;
      const row = await setDealFit({
        caseId: id,
        dealFit,
        actor,
      });
      return NextResponse.json({ ok: true, case: row });
    }

    if (action === "set_region") {
      const raw = typeof body?.region === "string" ? body.region : null;
      const region = isChileRegion(raw) ? raw : null;
      const row = await setRegion({
        caseId: id,
        region,
        actor,
      });
      return NextResponse.json({ ok: true, case: row });
    }

    if (action === "set_segmento") {
      const segmento =
        body?.segmento === null || body?.segmento === ""
          ? null
          : typeof body?.segmento === "string"
            ? body.segmento.trim()
            : null;
      const row = await setSegmento({
        caseId: id,
        segmento,
        actor,
      });
      return NextResponse.json({ ok: true, case: row });
    }

    if (action === "set_primary_company") {
      const companyId =
        body?.companyId === null || body?.companyId === ""
          ? null
          : typeof body?.companyId === "string"
            ? body.companyId.trim()
            : null;
      if (body?.companyId != null && body.companyId !== "" && !companyId) {
        return NextResponse.json(
          { ok: false, error: "invalid_company" },
          { status: 400 }
        );
      }
      const row = await setPrimaryCompany({
        caseId: id,
        companyId,
        actor,
      });
      return NextResponse.json({ ok: true, case: row });
    }

    if (action === "add_company") {
      const rut = typeof body?.rut === "string" ? body.rut.trim() : "";
      const name =
        typeof body?.name === "string" ? body.name.trim() || null : null;
      if (!rut) {
        return NextResponse.json(
          { ok: false, error: "rut_required" },
          { status: 400 }
        );
      }
      const result = await addCompanyToCase({
        caseId: id,
        rut,
        name,
        actor,
      });
      return NextResponse.json({
        ok: true,
        case: result.case,
        company: result.company,
      });
    }

    if (action === "update_company") {
      const companyId =
        typeof body?.companyId === "string" ? body.companyId.trim() : "";
      if (!companyId) {
        return NextResponse.json(
          { ok: false, error: "invalid_company" },
          { status: 400 }
        );
      }
      const patch = {
        name:
          typeof body?.name === "string" || body?.name === null
            ? body.name
            : undefined,
        rut:
          typeof body?.rut === "string" || body?.rut === null
            ? body.rut
            : undefined,
        societyType:
          typeof body?.societyType === "string" || body?.societyType === null
            ? body.societyType
            : undefined,
        antiquity:
          typeof body?.antiquity === "string" || body?.antiquity === null
            ? body.antiquity
            : undefined,
        sales12m:
          typeof body?.sales12m === "string" || body?.sales12m === null
            ? body.sales12m
            : undefined,
        giro:
          typeof body?.giro === "string" || body?.giro === null
            ? body.giro
            : undefined,
      };
      const result = await updateCaseCompany({
        caseId: id,
        companyId,
        patch,
        actor,
      });
      return NextResponse.json({
        ok: true,
        case: result.case,
        company: result.company,
      });
    }

    if (action === "unlink_company") {
      const companyId =
        typeof body?.companyId === "string" ? body.companyId.trim() : "";
      if (!companyId) {
        return NextResponse.json(
          { ok: false, error: "invalid_company" },
          { status: 400 }
        );
      }
      const row = await unlinkCompanyFromCase({
        caseId: id,
        companyId,
        actor,
      });
      return NextResponse.json({ ok: true, case: row });
    }

    if (action === "set_products" || action === "set_product") {
      const row = await setProducts({
        caseId: id,
        lines: productLinesFromBody(body) ?? [],
        actor,
      });
      return NextResponse.json({ ok: true, case: row });
    }

    if (action === "generate_proposal") {
      const result = await retryN8nProposal(id);
      if (!result.ok) {
        return NextResponse.json(
          { ok: false, error: result.error },
          { status: 400 }
        );
      }
      return NextResponse.json({ ok: true, skipped: result.skipped ?? false });
    }

    if (action === "no_show") {
      const row = await markNoShow(id, actor);
      return NextResponse.json({ ok: true, case: row });
    }

    if (action === "no_show_reschedule") {
      const row = await markNoShowAwaitingReschedule(id, actor);
      return NextResponse.json({ ok: true, case: row });
    }

    if (action === "no_show_lost") {
      const row = await markLost({
        caseId: id,
        reason: "no_asistio",
        actor,
      });
      return NextResponse.json({ ok: true, case: row });
    }

    if (action === "cancel") {
      const reason =
        typeof body?.reason === "string" && body.reason.trim()
          ? body.reason.trim()
          : "superseded";
      const row = await cancelCase({
        caseId: id,
        reason,
        actor,
      });
      return NextResponse.json({ ok: true, case: row });
    }

    if (action === "add_note") {
      const noteBody = typeof body?.body === "string" ? body.body : "";
      try {
        const note = await addCaseNote({
          caseId: id,
          body: noteBody,
          authorUserId: session.id,
          authorName: actor,
        });
        return NextResponse.json({ ok: true, note });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "error";
        if (msg === "empty_note" || msg === "note_too_long") {
          return NextResponse.json({ ok: false, error: msg }, { status: 400 });
        }
        throw err;
      }
    }

    if (action === "update_note") {
      const noteId =
        typeof body?.noteId === "string" ? body.noteId.trim() : "";
      const noteBody = typeof body?.body === "string" ? body.body : "";
      if (!noteId) {
        return NextResponse.json(
          { ok: false, error: "invalid_note" },
          { status: 400 }
        );
      }
      try {
        const note = await updateCaseNote({
          caseId: id,
          noteId,
          body: noteBody,
          actor,
        });
        return NextResponse.json({ ok: true, note });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "error";
        if (msg === "empty_note" || msg === "note_too_long") {
          return NextResponse.json({ ok: false, error: msg }, { status: 400 });
        }
        if (msg === "Note not found") {
          return NextResponse.json({ ok: false, error: msg }, { status: 404 });
        }
        throw err;
      }
    }

    if (action === "move_venta_directa") {
      const stageKey = typeof body?.stageKey === "string" ? body.stageKey : "";
      const reason = typeof body?.reason === "string" ? body.reason : null;
      try {
        const row = await moveVentaDirectaStage({
          caseId: id,
          stageKey,
          reason,
          actor,
        });
        return NextResponse.json({ ok: true, case: row });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "error";
        const status = msg === "Oportunidad no encontrada." ? 404 : 400;
        return NextResponse.json({ ok: false, error: msg }, { status });
      }
    }

    if (action === "move_funder") {
      const stageKey = typeof body?.stageKey === "string" ? body.stageKey : "";
      const reason = typeof body?.reason === "string" ? body.reason : null;
      try {
        const row = await moveFunderStage({
          caseId: id,
          stageKey,
          reason,
          actor,
        });
        return NextResponse.json({ ok: true, case: row });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "error";
        const status = msg === "Oportunidad no encontrada." ? 404 : 400;
        return NextResponse.json({ ok: false, error: msg }, { status });
      }
    }

    if (action === "delete_note") {
      const noteId =
        typeof body?.noteId === "string" ? body.noteId.trim() : "";
      if (!noteId) {
        return NextResponse.json(
          { ok: false, error: "invalid_note" },
          { status: 400 }
        );
      }
      try {
        await deleteCaseNote({ caseId: id, noteId, actor });
        return NextResponse.json({ ok: true });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "error";
        if (msg === "Note not found") {
          return NextResponse.json({ ok: false, error: msg }, { status: 404 });
        }
        throw err;
      }
    }

    return NextResponse.json({ ok: false, error: "unknown_action" }, { status: 400 });
  } catch (error) {
    console.error("[cases.action]", error);
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "error" },
      { status: 500 }
    );
  }
}
