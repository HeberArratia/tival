import { AppShell, Topbar } from "@/components/AppShell";
import { ProcessBoard } from "@/components/ProcessBoard";
import { ensureFunderPlaybook } from "@/lib/booking/funder-case";
import { listCasesForPlaybook } from "@/lib/cases";
import { ALFONDO_FUNDER_STAGES } from "@/workspaces/alfondo/playbook-funder";

export const dynamic = "force-dynamic";

const HIDDEN_STATUSES = ["cancelled", "rescheduled_away"];
const FUNDER_KEYS = new Set(ALFONDO_FUNDER_STAGES.map((s) => s.key));

/** Tablero operativo de la iniciativa Funder (contratación / Alfonsito). */
export default async function FunderProcessPage() {
  let loadError: string | null = null;
  const ready = await ensureFunderPlaybook().catch((err: unknown) => {
    loadError =
      err instanceof Error ? err.message : "No se pudo cargar el playbook.";
    return null;
  });

  const stages = (ready?.stages ?? []).filter((s) => FUNDER_KEYS.has(s.key));

  const opportunities = ready
    ? (await listCasesForPlaybook(ready.playbookId).catch(() => [])).filter(
        (row) => !HIDDEN_STATUSES.includes(row.status)
      )
    : [];

  return (
    <AppShell active="funder">
      <Topbar
        title="Funder"
        subtitle="Contratación · Alfonsito · segmento S0"
      />
      <div className="content">
        {loadError ? (
          <div className="panel">
            <h3>Sin playbook</h3>
            <p className="lede">{loadError}</p>
          </div>
        ) : (
          <ProcessBoard
            stages={stages}
            opportunities={opportunities}
            title="Funder"
            quiet
            showPaymentRequest={false}
          />
        )}
      </div>
    </AppShell>
  );
}
