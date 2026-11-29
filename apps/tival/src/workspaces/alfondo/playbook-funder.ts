/**
 * Playbook Funder — contratación vía booking (Alfonsito).
 *
 * reunión agendada → reunión confirmada → diagnóstico realizado
 * → propuesta enviada → ganado / perdido
 */
import type { stageActorEnum } from "@/db/schema";

type Actor = (typeof stageActorEnum.enumValues)[number];

export type FunderStageDef = {
  key: string;
  name: string;
  description: string;
  sortOrder: number;
  requiresPayment: boolean;
  requiresHuman: boolean;
  actor: Actor;
};

export const FUNDER_PLAYBOOK_SLUG = "funder";
export const FUNDER_INITIATIVE_SLUG = "contratacion";
/** Segmento fijo de la iniciativa Funder. */
export const FUNDER_SEGMENT_CODE = "S0";

export const ALFONDO_FUNDER_STAGES: FunderStageDef[] = [
  {
    key: "reunion_agendada",
    name: "Reunión agendada",
    description: "Reservó slot; Meet creado. Esperando la llamada.",
    sortOrder: 1,
    requiresPayment: false,
    requiresHuman: false,
    actor: "integracion",
  },
  {
    key: "reunion_confirmada",
    name: "Reunión confirmada",
    description: "La reunión ocurrió / quedó confirmada.",
    sortOrder: 2,
    requiresPayment: false,
    requiresHuman: true,
    actor: "humano",
  },
  {
    key: "diagnostico_realizado",
    name: "Diagnóstico realizado",
    description: "Se hizo el diagnóstico comercial Funder.",
    sortOrder: 3,
    requiresPayment: false,
    requiresHuman: true,
    actor: "humano",
  },
  {
    key: "propuesta_enviada",
    name: "Propuesta enviada",
    description: "Se envió la propuesta al cliente.",
    sortOrder: 4,
    requiresPayment: false,
    requiresHuman: true,
    actor: "humano",
  },
  {
    key: "ganado",
    name: "Ganado",
    description: "Cierre ganado de esta oportunidad.",
    sortOrder: 5,
    requiresPayment: false,
    requiresHuman: true,
    actor: "humano",
  },
  {
    key: "perdido",
    name: "Perdido",
    description: "Cierre no ganado. El motivo queda en lost_reason.",
    sortOrder: 6,
    requiresPayment: false,
    requiresHuman: true,
    actor: "humano",
  },
];

/** Desde cada etapa, a qué etapas se puede pasar a mano. */
export const FUNDER_MOVES: Record<string, string[]> = {
  reunion_agendada: ["reunion_confirmada", "perdido"],
  reunion_confirmada: ["diagnostico_realizado", "perdido"],
  diagnostico_realizado: ["propuesta_enviada", "perdido"],
  propuesta_enviada: ["ganado", "perdido"],
};
