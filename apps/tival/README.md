# Tival (apps/tival)

Sistema operativo comercial. La UI expresa el modelo conceptual (aunque parte sea fake).

## Glosario

| Término | Qué es |
|---------|--------|
| **Playbook** | Plantilla: etapas + triggers + efectos · `compatibleTypes` |
| **Tipo** | Familia de iniciativa (guía, webinar, agenda…) + playbook default + entry |
| **Iniciativa** | Oferta concreta: tipo + playbook + config canal |
| **Oportunidad** | Persona/empresa en una iniciativa, en una etapa |
| **Trigger / Efecto / Evento** | Entrada → trabajo → historia |
| **Miembro / Rol** | Persona del workspace (`ops`, `consultor`) · distinto del actor de etapa |
| **Asignación** | Consultor dueño de la opp (`assigned_consultant_id`) · warning si falta |
| **Usuario / Sesión** | Login email+password · cookie `tival_session` · seed Bigin |

### Auth (V1)

- `/login` — email + password (default seed: `tival`, override `SEED_DEFAULT_PASSWORD`)
- Tablas: `users`, `workspace_members`, `sessions`
- Seed: Heber (ops) + consultores Nico, Marcelo, Cristian, Aylin, Walter
- Middleware protege la app; webhooks y `/api/payments` siguen públicos con su key

```
Tipo webinar → playbook Captación webinar (default)
Tipo guia/form → playbook Captación guía (mismas etapas)
Tipo agenda → playbook Consultoría
```

## Arquitectura multi-workspace

Tival es **genérico**. La lógica de una organización vive en un **workspace pack**:

```
src/lib/workspace/     # tipos + registry (core)
src/workspaces/
  alfondo/             # segmentos, Q&A Calendly, aliases UTM, MP prefix…
  # futuro: otra-org/
```

| Qué | Dónde |
|-----|--------|
| Adapters (Calendly webhook, MP, pagos) | core genérico |
| Q&A Calendly, segmentos S1–S3, `diag_` | `workspaces/alfondo` |
| Defaults de instancia | `DEFAULT_WORKSPACE_SLUG` en `.env` |

Plantillas de playbook reutilizables (consultoría, captación) pueden vivir como catálogo compartido; el pack de la org elige/configura cuáles usa.

Para otro cliente: crear `src/workspaces/<slug>/pack.ts`, registrarlo en `lib/workspace/registry.ts`, y apuntar `DEFAULT_WORKSPACE_SLUG` (o resolver por host/sesión).

## Integraciones (multi-tenant)

Credenciales viven **por workspace** en `integration_connections` (cifradas), no en `.env` compartido.

| Pieza | Rol |
|-------|-----|
| UI `/integraciones` | Calendly (webhook) + Google (OAuth Drive + Calendar + Meet) |
| `POST /api/webhooks/calendly/{token}` | Trigger scoped al workspace de esa conexión |
| `GET /api/integrations/google-drive/start` | OAuth Google → callback guarda refresh_token |
| `INTEGRATIONS_ENCRYPTION_KEY` | Llave de plataforma para cifrar secrets at-rest |
| `GOOGLE_CLIENT_ID` / `SECRET` | App OAuth (tokens por workspace en DB) |

Tras `invitee.created` / reschedule, Inngest corre `case/meet.enrich` (Calendly → Calendar) y guarda `meet_url` real + `meet_code` + `google_calendar_event_id`. En local (sin `INNGEST_ENABLED=1`) el enrich corre inline. Requiere PAT Calendly + Google OAuth Calendar.

```bash
npx tsx scripts/enrich-meet.ts --calendly=<scheduled_event_uuid>
npx tsx scripts/enrich-meet.ts --case=<case_uuid>
```

Al pagar (`markPaid` → etapa pagado) se crea la carpeta Drive bajo `config.rootFolderId` y se guarda `drive_folder_id` en el case.

### Inngest (Meet enrich + post-meet)

| Evento | Qué |
|--------|-----|
| `case/meet.enrich` | Meet real post-agenda (reemplaza fire-and-forget del webhook) |
| `case/post-meet.collect` | Tras la reunión: poll Meet API → mueve Notas/recording a Drive |

Post-meet espera ~**2 h** desde `scheduledAt` (override `POST_MEET_LOOK_AFTER_MINUTES`). Estado en `qualification.post_meet`.

Por defecto **solo encola** si `NEXT_PUBLIC_TIVAL_ENV=production` (evita duplicar jobs local+prod con DB compartida). En local:

- Sin flag: enrich Meet corre **inline** (sigue funcionando); post-meet no se encola.
- Con flag: flow completo vía Inngest Dev Server:

```bash
# .env.local: INNGEST_ENABLED=1
# Terminal 1: Next
npm run dev
# Terminal 2: bridge local ↔ Inngest Dev Server
npm run inngest:dev
```

Env Cloud (Vercel): `INNGEST_ENV`, `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY` del env production.

### Correos consultor–cliente (Gmail · hablemos@)

Sync readonly del buzón compartido vía **OAuth** (cuenta `hablemos@`, no cada consultor). Mismo `GOOGLE_CLIENT_ID` / `SECRET` que Drive. Inngest cron cada 15 min; al abrir la oportunidad se lee de DB. Match por `contacts.email`. Evidencia en `gmail_mailboxes`.

1. GCP OAuth client → redirect URI: `{APP_URL}/api/integrations/gmail/callback`
2. Consent screen → scope `gmail.readonly` (+ `userinfo.email`)
3. En Tival: **/integraciones/gmail** → Conectar con `hablemos@alfondo.cl`

```bash
# opcional
# GMAIL_SYNC_MAILBOX=hablemos@alfondo.cl
# GMAIL_SYNC_BOOTSTRAP_DAYS=30
npm run sync:gmail   # corrida manual
```

UI: tab **Correos** en la oportunidad.

### Propuesta (n8n)

Cuando post-meet mueve por primera vez un artifact `notes`, Tival hace `POST` al webhook n8n con el contexto del case (`caseId`, carpeta, `notesFileId`, consultor, etc.). n8n redacta el correo, lo envía al consultor y avisa en Slack `#novedades`.

```bash
# .env.local / Vercel
N8N_PROPOSAL_WEBHOOK_URL=https://<n8n>/webhook/tival-proposal-draft
# opcional (si el webhook exige header)
# N8N_PROPOSAL_WEBHOOK_SECRET=...
```

Sin `N8N_PROPOSAL_WEBHOOK_URL` el disparo se omite (`proposal_n8n_skipped`). Eventos: `proposal_n8n_triggered` / `proposal_n8n_failed` / `proposal_n8n_skipped`.

Al confirmar el pago (`markPaid`, transferencia o Mercado Pago) Tival avisa en Slack `#novedades` vía otro webhook. No se repite si el case ya estaba pagado.

```bash
N8N_PAID_SLACK_WEBHOOK_URL=https://<n8n>/webhook/tival-diagnostico-pagado
# Al asignar consultor (mención Slack <@U…>)
N8N_CONSULTANT_SLACK_WEBHOOK_URL=https://<n8n>/webhook/tival-consultor-asignado
# Al agendar Funder / Alfonsito (POST /api/booking/book)
N8N_FUNDER_BOOKED_SLACK_WEBHOOK_URL=https://primary-production-68327.up.railway.app/webhook/tival-funder-agendado
```

Mercado Pago, Slack y Bigin aparecen en el catálogo (próximos).

### Simular webhook Calendly (sin túnel)

```bash
npm run fake:calendly          # crea oportunidad en DB (handler directo)
npm run fake:pago-mp           # simula POST Alfondo MP approved (última opp sin pagar)
npm run fake:pago-mp -- --case=<uuid>
npm run fake:calendly -- --http   # POST al server local (debe estar up)
npm run fake:calendly -- --n8n-array  # envuelve como array (forma n8n)
```

### API de booking (sin Calendly — Alfonsito / Funder)

Contrato: [`docs/tival-booking-api.md`](../../docs/tival-booking-api.md). Requiere Google Drive+Calendar conectado en el workspace y `ALFONDO_API_KEY`.

```bash
npm run fake:booking              # availability → book → Meet
npm run fake:booking -- --http
npm run fake:booking -- --slots-only
```

Pago — referencia Alfondo: `external_reference = diag_{calendlyEventUuid}` → `POST /api/payments` con `action: payment_approved`.

Enrichment diagnóstico (wizard + segmento): tras Calendly, si hay `utm_content` (= `qualification_log_id`), Tival llama `GET {ALFONDO_BASE_URL}/api/diagnostico/log/:id` con `ALFONDO_API_KEY` (async / Inngest). Fallos no bloquean el lead.

```bash
# .env.local
ALFONDO_BASE_URL=https://alfondo.cl
ALFONDO_API_KEY=…   # mismo valor que alfondo TIVAL_API_KEY

npm run enrich:diagnostico -- --case=<uuid>
npm run enrich:diagnostico -- --log=bb1e915c-a05c-402d-8e46-f7bb15554fb9 --dry-api
```


Transfer — botón **Confirmar transferencia** en la ficha si `payment_status !== paid` (no depende de lo elegido en la web).

Cada ejecución de `fake:calendly` genera nombre, email, teléfono, RUT y proyecto distintos.

### Status de oportunidad (simplificado)

| Campo | Valores | Rol |
|-------|---------|-----|
| `current_stage_id` | lead → pago → … | Dónde está en el playbook |
| `status` | `open` · `cancelled` · `no_show` · `rescheduled_away` | Excepciones Calendly (fuera del canvas). Cierre comercial = etapa ganado/perdido |
| `payment_status` | `none` · `pending` · `paid` | Sub-estado de cobro |
| `lost_reason` | `no_pago` · `no_asistio` · `no_compra` · … | Motivo si etapa = Perdido |

Cierre ganado/perdido = **etapa** (`ganado` / `perdido`), no status.

**No-show / reagenda:** `No llegó · reagendar` pone `status=no_show` + `qualification.awaiting_reschedule` (TTL 14d). El link prefildado lleva `utm_campaign=tival_reagenda` + `utm_content=<caseId>`; el webhook mergea solo fecha/Meet/UUID al mismo case. `No llegó · perdido` → etapa Perdido + `no_asistio`.

## Nav

**Iniciativas (operar):** ◆ Diagnóstico  
**Operar:** Oportunidades  
**Configurar:** Iniciativas · Segmentos · Integraciones · Playbooks

## Rutas

| Ruta | Qué |
|------|-----|
| `/iniciativas` | Index |
| `/iniciativas/nueva` | Crear (localStorage) |
| `/iniciativas/[slug]` | Show |
| `/playbooks` | Index playbooks |
| `/playbooks/[slug]` | Show playbook |
| `/integraciones` | Conexiones por workspace (Calendly, …) |
| `/procesos/diagnostico` | Canvas de la iniciativa Diagnóstico |
| `/procesos/diagnostico-innovacion`, `/procesos/consultoria` | Redirect → diagnóstico |
