# API de booking (Tival)

API intermedia S2S para agendar reuniones **sin Calendly**: disponibilidad + crear evento Google Calendar/Meet + persistir booking.

- **Workspace:** `alfondo` (reutiliza OAuth Google de `hablemos@alfondo.cl`).
- **MVP:** `source=alfonsito` (perfil Funder). Calendly del funnel diagnóstico **no se toca**.
- **Fuera de MVP:** crear case/oportunidad, cancel/reschedule, UI en Tival, migración de alfondo-app.

Auth y estilo de respuesta alineados con `POST /api/integrations/alfondo/noviembre-startup`.

---

## Auth

Server-to-server. El browser **nunca** ve la key.

```
Cliente (browser) → BFF del front → Tival /api/booking/*
                         ↑
              header x-tival-api-key
           (o Authorization: Bearer …)
```

Misma clave que Alfondo ↔ Tival:

| En Tival | En Alfondo / Alfonsito BFF |
|----------|----------------------------|
| `ALFONDO_API_KEY` (fallback `TIVAL_API_KEY`) | `TIVAL_API_KEY` |

Si falta la key en Tival → `500`. Si no coincide → `401`.

Rutas públicas en middleware (auth propia por API key): `/api/booking/*`.

---

## Perfiles de calendario

Configurados en código (`src/lib/booking/profiles.ts`), no hardcodeados en el endpoint.

| Profile id | Source | Horario | Duración | Buffer | Horizonte | Estado |
|------------|--------|---------|----------|--------|-----------|--------|
| `funder` | `alfonsito` | lun–vie 15:00–18:00 `America/Santiago` | 15 min | 5 min | 7 días | **implementado** |
| `diagnostico-stub` | `alfondo-app` | (placeholder) | 30 min | 0 | 14 días | **501** hasta migrar |

Resolución: `calendarProfile` explícito → `initiative_slug` → default por `source`.

**Alfonsito / Funder:** usar `source=alfonsito`. Opcional: `initiative_slug=contratacion` (mapea al mismo perfil). Calendario host: `primary` de la cuenta Google conectada en el workspace (esperado: `hablemos@alfondo.cl`).

Slots: inicios cada `duration + buffer` (20 min). Último inicio válido: meeting termina ≤ 18:00 (ej. 17:40).

---

## Endpoints

### `GET /api/booking/availability`

**Query**

| Param | Req | Notas |
|-------|-----|-------|
| `source` | sí | `alfonsito` \| `alfondo-app` |
| `from` | no | ISO; default = ahora |
| `to` | no | ISO; default = ahora + horizon del perfil |
| `timezone` | no | default del perfil |
| `durationMinutes` | no | override (raro) |
| `bufferMinutes` | no | override |
| `initiativeSlug` / `initiative_slug` | no | |
| `calendarProfile` / `calendar_profile` | no | |

**200**

```json
{
  "ok": true,
  "profile": "funder",
  "timezone": "America/Santiago",
  "durationMinutes": 15,
  "bufferMinutes": 5,
  "slots": [
    { "start": "2026-12-01T18:00:00.000Z", "end": "2026-12-01T18:15:00.000Z" }
  ]
}
```

Busy = eventos del Calendar host (`events.list`) + bookings `confirmed` locales (con buffer).

### `POST /api/booking/book`

**Body (`booking-v1`)**

Para `source=alfonsito`: `contact.phone` y `brief` son **obligatorios**.

```json
{
  "schema_version": "booking-v1",
  "source": "alfonsito",
  "initiative_slug": "contratacion",
  "idempotency_key": "6f1c2a4e-8d0b-4b7e-9a51-2f3c9e7d1a20",
  "slot": {
    "start": "2026-12-02T10:00:00-03:00",
    "end": "2026-12-02T10:15:00-03:00",
    "timezone": "America/Santiago"
  },
  "contact": {
    "full_name": "Ana Pérez",
    "email": "ana@empresa.cl",
    "phone": "+56912345678"
  },
  "brief": "Fabricamos snacks saludables en la RM; queremos postular a Crece para maquinaria.",
  "meta": {
    "alfonsito_lead_id": 12345,
    "deal_id": "brevo-deal-…",
    "region_id": 7,
    "region_nombre": "Región Metropolitana de Santiago",
    "fondos": ["crece", "semilla"],
    "campaign": "nacional_26_27"
  }
}
```

**Ficha oportunidad (playbook Funder):** brief, fecha reunión, Meet, región (mapeada desde `region_id` 1–16), fondos, campaña.  
**Panel Alfonsito + extras:** `alfonsito_lead_id`, `deal_id`, region_id.

Efectos (orden) para `source=alfonsito`:

1. Replay si ya existe `(workspace, idempotency_key)` → **200** mismo booking.
2. Validar que el slot sigue libre.
3. Crear evento Calendar + Meet (cuenta host).
4. Crear oportunidad (playbook **funder**, etapa **reunión agendada**, segmento **S0**, `landing_source=contratacion`).
5. Insertar fila en `bookings` con `case_id`. Si falla → **borra** el evento (compensación).
6. Aviso Slack `#novedades` vía n8n (`N8N_FUNDER_BOOKED_SLACK_WEBHOOK_URL`) — solo si el case es nuevo; no bloquea el book.

Iniciativa UI: `/iniciativas/contratacion` · opp: `/iniciativas/contratacion/oportunidades/{case_id}`.

**201 / 200**

```json
{
  "ok": true,
  "booking_id": "…",
  "case_id": "…",
  "source": "alfonsito",
  "initiative_slug": "contratacion",
  "calendar_profile": "funder",
  "status": "confirmed",
  "meet_url": "https://meet.google.com/xxx-xxxx-xxx",
  "meet_code": "xxx-xxxx-xxx",
  "scheduled_at": "2026-12-01T18:00:00.000Z",
  "slot_end": "2026-12-01T18:15:00.000Z",
  "timezone": "America/Santiago",
  "google_calendar_event_id": "…",
  "contact": { "full_name": "Ana Pérez", "email": "ana@ejemplo.cl", "phone": "+56911112222" },
  "created_at": "…"
}
```

`case_id` apunta a la oportunidad Funder (etapa reunión agendada).

### `GET /api/booking/:id`

Mismo shape que book (sin re-crear). **404** si no existe.

---

## Errores

| status | code (si aplica) | Cuándo |
|--------|------------------|--------|
| 400 | `invalid_*` | Body/query inválido |
| 401 | — | API key |
| 409 | `slot_unavailable` | Slot tomado |
| 501 | `source_not_implemented` | `alfondo-app` (stub) |
| 502 | `calendar_*` | Fallo Google |
| 503 | `google_not_connected` | Sin OAuth en workspace |

---

## Ejemplo Alfondo-app (futuro)

Mismo contrato; hoy responde **501**:

```json
{
  "schema_version": "booking-v1",
  "source": "alfondo-app",
  "idempotency_key": "…",
  "initiative_slug": "diagnostico",
  "slot": { "start": "…", "end": "…", "timezone": "America/Santiago" },
  "contact": { "full_name": "…", "email": "…" },
  "qualification": {
    "answers": {},
    "segmento_sugerido": "S2"
  },
  "meta": { "deal_id": null, "utm": {} }
}
```

Cuando se active: perfil horario propio + crear/actualizar case (sin tocar Meta/checkout/meet_logs del front).

---

## Smoke

```bash
# Requiere server up + Google conectado + ALFONDO_API_KEY
npm run fake:booking
npm run fake:booking -- --http
npm run fake:booking -- --slots-only   # solo genera slots en memoria (sin Google)
```

---

## Notas de producto

- Cancel / reschedule: **v2** (no documentado como ruta).
- No reemplaza el webhook Calendly.
- Para Alfondo diagnóstico seguir usando Calendly hasta migrar `source=alfondo-app`.
