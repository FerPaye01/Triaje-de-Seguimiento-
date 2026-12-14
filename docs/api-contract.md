# API Contract — Triaje y Analítica Operativa

> API Gateway HTTP API → una sola Lambda `api` (monolito ligero, router interno).
> Envoltura: éxito `{ "data": ... }` · error `{ "error": { "code", "message", "field"? } }`.
> Códigos: 201 creación · 200 éxito · 400 validación · 404 no encontrado · 409 conflicto · 413 body demasiado grande · 429 throttling · 500 error interno · 502 error de IA.

## Rutas

| Método | Ruta | Módulo (Persona) | Propósito |
|---|---|---|---|
| POST | `/cases` | casesModule (P1) | Crear caso; emite `case_created` interno |
| GET | `/cases` | casesModule (P1) | Listar casos del demo user |
| GET | `/cases/{caseId}` | casesModule (P1) | Detalle del caso |
| PATCH | `/cases/{caseId}` | casesModule (P1) | Actualizar status / subtarea; emite `subtask_completed` interno al marcar done |
| POST | `/cases/{caseId}/triage` | triageModule (P2) | Triaje (reutiliza si ya existe) |
| POST | `/cases/{caseId}/focus` | focusModule | Informar que el usuario abrió un caso; el backend registra `context_switch` si cambia el caso activo |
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

### POST /cases/{caseId}/focus
El frontend lo llama cada vez que el usuario abre un caso. El cliente **no** envía eventos: el backend compara `caseId` con el caso activo guardado para el usuario y, solo si es distinto, registra un `context_switch` con `eventId` y `occurredAt` generados en el servidor. Decisión y análisis: `docs/decisions/ADR-001-eventos-generados-por-backend.md`.
Request: body opcional `{ "sessionId": "sess-1a2b3c4d" }` (metadato del evento; `[A-Za-z0-9_-]`, máx. 100). Cualquier otro campo se ignora.
`200` → `{ "data": { "activeCaseId": "case-…", "activeSince": "2026-12-14T15:00:00.000Z", "switched": true } }`
- `switched: true`: hubo cambio real de caso activo y se registró `context_switch`.
- `switched: false`: el caso ya era el activo (reintento, recarga, segunda pestaña); no se escribe nada. Por eso la operación es idempotente sin clave de idempotencia.

Errores: `400` `VALIDATION_ERROR` (`field: "caseId"` con formato inválido o URI mal codificada; `field: "sessionId"`; JSON inválido) · `413` `PAYLOAD_TOO_LARGE` · `404` `NOT_FOUND` si el caso no existe · `409` `CONFLICT` si el caso activo cambia repetidamente durante la operación (reintentable).

### POST /events (retirado)
Retirado en la etapa 2 de endurecimiento: los clientes ya no escriben eventos y la ruta responde `404`. Los tres tipos los genera el backend (`case_created` en `POST /cases`, `subtask_completed` en `PATCH /cases/{caseId}`, `context_switch` en `POST /cases/{caseId}/focus`). Esto cierra el riesgo R-EV de `aws-audit.md` (eventos falsificados y `occurredAt` arbitrario).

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
| `CONFLICT` | 409 | Colisión de idempotencia o escritura concurrente que no se pudo resolver; ver cada ruta |
| `PAYLOAD_TOO_LARGE` | 413 | Body mayor de 16 KB |
| `INTERNAL_ERROR` | 500 | Fallo no previsto del backend (p. ej. respuesta interna de analytics inválida en `/recommendations`); mensaje genérico, sin llamar a Bedrock |
| `TOO_MANY_REQUESTS` | 429 | Throttling de la API pública (rate/burst de la stage de API Gateway); protege presupuesto y evita invocaciones innecesarias a Bedrock. **La respuesta la genera API Gateway, no la Lambda**, así que su body no usa la envoltura `{ error }`; el frontend la identifica por el status 429 |
| `AI_ERROR` | 502 | Salida de Bedrock vacía, truncada o filtrada (`stopReason` distinto de `end_turn`/`stop_sequence`) o no parseable / enum inválido / recomendaciones ≠ 3 |

## Notas de integración
- CORS: el template declara `AllowOrigins: ['*']`, métodos `GET, POST, PATCH, OPTIONS` y cabeceras `Content-Type, x-session-id`. Aún no existe origen de CloudFront al que restringirlo (ver `aws-audit.md`).
- **Throttling** configurado en la stage del HTTP API (rate 5 / burst 10) como barrera principal para toda la API pública; responde 429 al exceder.
- El frontend no lleva credenciales; en producción debe apuntar a la URL HTTPS de la API (`VITE_API_BASE_URL`, fijada en build).
- Config por variables: `AWS_REGION`, `BEDROCK_MODEL_ID`, `TABLE_NAME`, `STALLED_THRESHOLD_MINUTES` (default 20), `DEFAULT_TIME_ZONE`/`DISPLAY_TIMEZONE` (America/Bogota), `DEMO_USER_ID`.
- Verificado en local: el frontend en modo `real` consume todas las rutas anteriores contra `dev-server.js` (mismo router, `memoryStore`, Bedrock simulado).

