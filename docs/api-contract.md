# API Contract — Triaje y Analítica Operativa

> API Gateway HTTP API → una sola Lambda `api` (monolito ligero, router interno).
> Envoltura: éxito `{ "data": ... }` · error `{ "error": { "code", "message", "field"? } }`.
> Códigos: 201 creación · 200 éxito · 400 validación · 404 no encontrado · 429 throttling · 500 error interno · 502 error de IA.

## Rutas

| Método | Ruta | Módulo (Persona) | Propósito |
|---|---|---|---|
| POST | `/cases` | casesModule (P1) | Crear caso; emite `case_created` interno |
| GET | `/cases` | casesModule (P1) | Listar casos del demo user |
| GET | `/cases/{caseId}` | casesModule (P1) | Detalle del caso |
| PATCH | `/cases/{caseId}` | casesModule (P1) | Actualizar status / subtarea; emite `subtask_completed` interno al marcar done |
| POST | `/cases/{caseId}/triage` | triageModule (P2) | Triaje (reutiliza si ya existe) |
| POST | `/events` | eventsModule (P3) | Registrar `context_switch` (frontend) |
| GET | `/health` | router | `{ "data": { "ok": true } }` |
| GET | `/analytics` | analyticsModule (P3) | Indicadores bajo demanda |
| POST | `/recommendations` | recommendationModule (P2) | Exactamente 3 recomendaciones |

## Detalle de request/response

### POST /cases
Request: `{ "note": "Cliente reporta cobro duplicado" }`
`201` → `{ "data": { Case } }` · `400` si `note` vacía/ausente. Emite `case_created` internamente.

### GET /cases
`200` → `{ "data": [ { caseId, status, priority, note, updatedAt } ] }`

### GET /cases/{caseId}
`200` → `{ "data": { Case completo con subtasks y triageResult } }` · `404` si no existe.

### PATCH /cases/{caseId}
Request: `{ "status": "resolved" }` o `{ "subtaskId": "st-1", "done": true }`
`200` → `{ "data": { Case actualizado } }` · `404` / `400`.
**Importante:** al marcar una subtarea como `done: true`, el BACKEND actualiza el Case y emite/persiste `subtask_completed` de forma ATÓMICA con `TransactWriteItems` (una sola transacción, todo-o-nada), con `eventId` determinista e idempotente. Si el evento ya existe (reintento), la condición falla y se responde de forma idempotente (200) sin duplicar. El frontend NO envía ese evento.

### POST /cases/{caseId}/triage
Sin body. Si ya hay `triageResult`, lo devuelve sin invocar Bedrock.
`200` → `{ "data": { priority, subtasks, customerUpdateDraft } }` · `502` `AI_ERROR` si la salida de Bedrock es inválida.

### POST /events
Desde el frontend solo se envía `context_switch`. Idempotente por `eventId`. Ver `event-contract.md`.
Request: `{ eventId, eventType, userId, caseId, sessionId?, occurredAt }` (`occurredAt` ISO 8601 UTC con `Z`).
`200` → `{ "data": { "accepted": true, "duplicate": false } }` (reenvío del mismo `eventId` → `duplicate: true`, sin segundo registro)
· `400` `VALIDATION_ERROR` con `field` (campo faltante o inválido, `userId` distinto del demo user, `eventType` desconocido)
· `404` `NOT_FOUND` si `caseId` no existe.
**Nota:** por diseño (design.md, POST /events) el endpoint también acepta técnicamente `case_created` y `subtask_completed`, aunque solo los emite el backend. Ver riesgo R-EV en `aws-audit.md`.

### GET /analytics
`200` → `{ "data": { Analytics_Indicators } }` con `contextSwitches`, `focusIndex`, `resolvedVsStalled`, `hourlyChart`, `bottlenecks` (aditivo) y `displayTimezone` (ver `data-contracts.md`).

### POST /recommendations
Sin body. Usa Numeric_Summary (solo números).
`200` → `{ "data": { "recommendations": ["...","...","..."], "disclaimer": "Sugerencias generadas por IA" } }` · `502` si no hay exactamente 3.

## Errores

| code | HTTP | Cuándo |
|---|---|---|
| `VALIDATION_ERROR` | 400 | Entrada inválida |
| `NOT_FOUND` | 404 | `caseId` inexistente |
| `INTERNAL_ERROR` | 500 | Fallo no previsto del backend (p. ej. respuesta interna de analytics inválida en `/recommendations`); mensaje genérico, sin llamar a Bedrock |
| `TOO_MANY_REQUESTS` | 429 | Throttling de la API pública (rate/burst de la stage de API Gateway); protege presupuesto y evita invocaciones innecesarias a Bedrock. **La respuesta la genera API Gateway, no la Lambda**, así que su body no usa la envoltura `{ error }`; el frontend la identifica por el status 429 |
| `AI_ERROR` | 502 | Salida de Bedrock vacía, truncada o filtrada (`stopReason` distinto de `end_turn`/`stop_sequence`) o no parseable / enum inválido / recomendaciones ≠ 3 |

## Notas de integración
- CORS: el template declara `AllowOrigins: ['*']`, métodos `GET, POST, PATCH, OPTIONS` y cabeceras `Content-Type, x-session-id`. Aún no existe origen de CloudFront al que restringirlo (ver `aws-audit.md`).
- **Throttling** configurado en la stage del HTTP API (rate 5 / burst 10) como barrera principal para toda la API pública; responde 429 al exceder.
- El frontend no lleva credenciales; en producción debe apuntar a la URL HTTPS de la API (`VITE_API_BASE_URL`, fijada en build).
- Config por variables: `AWS_REGION`, `BEDROCK_MODEL_ID`, `TABLE_NAME`, `STALLED_THRESHOLD_MINUTES` (default 20), `DEFAULT_TIME_ZONE`/`DISPLAY_TIMEZONE` (America/Bogota), `DEMO_USER_ID`.
- Verificado en local: el frontend en modo `real` consume todas las rutas anteriores contra `dev-server.js` (mismo router, `memoryStore`, Bedrock simulado).

