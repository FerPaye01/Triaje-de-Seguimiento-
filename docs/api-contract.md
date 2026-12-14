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
Request: `{ "note": "Cliente reporta cobro duplicado" }` · cabecera opcional `Idempotency-Key` (8–128 caracteres `[A-Za-z0-9_.:-]`; el frontend siempre la envía).
`201` → `{ "data": { Case } }`. En la misma transacción se escriben el Case, `case_created` y el caso activo del usuario (sin `context_switch`).
- Repetir con la misma clave y la misma nota → `201` con el caso ya creado y cabecera `idempotent-replayed: true`.
- Misma clave con otra nota → `409` `CONFLICT` (`field: "Idempotency-Key"`).
- `400` si `note` vacía/ausente/solo espacios o > 4000 caracteres (`field: "note"`), o clave inválida · `413` si el body supera 16 KB.
- Sin clave, un reintento HTTP tras una respuesta perdida puede crear un caso duplicado.

### GET /cases
`200` → `{ "data": [ { caseId, status, priority, note, updatedAt } ] }`

### GET /cases/{caseId}
`200` → `{ "data": { Case completo con subtasks y triageResult } }` · `404` si no existe.

> En todas las rutas con `{caseId}`: un `caseId` fuera de `[A-Za-z0-9_-]` o de más de 100 caracteres responde `400` con `field: "caseId"`; una URI mal codificada (`%E0%A4%A`) responde `400` sin `field`.
>
> Cabecera opcional `x-session-id` en `POST /cases` y `PATCH /cases/{caseId}`: se guarda como `sessionId` del evento que generan; si no cumple `[A-Za-z0-9_-]` (máx. 100) se guarda `null` sin rechazar la operación. El frontend no la envía.

### PATCH /cases/{caseId}
Request: `{ "status": "resolved" | "open" }`, `{ "subtaskId": "st-1", "done": true }` o ambos juntos.
`200` → `{ "data": { Case actualizado } }`.
**Importante:** al marcar una subtarea como `done: true`, el BACKEND actualiza el Case (y `status`, si viene) y registra `subtask_completed` en UNA transacción `TransactWriteItems` (todo-o-nada), con `eventId` determinista `evt-<caseId>-<subtaskId>`. Repetir el PATCH sobre una subtarea ya completada responde `200` sin un segundo evento (si trae un `status` distinto, se aplica). El frontend no envía eventos.
Errores: `400` (`done` distinto de `true`, `status` desconocido, `subtaskId` inválido, nada que actualizar) · `404` caso o subtarea inexistente · `409` si el `eventId` ya existe con la subtarea pendiente o el caso cambió durante la operación (nunca se responde éxito sin aplicar el cambio).

### POST /cases/{caseId}/triage
Sin body. Si ya hay `triageResult`, lo devuelve sin invocar Bedrock. Si dos triajes concurren, se guarda solo el primero y ambos responden con él (no se sobrescriben subtareas ya completadas).
`200` → `{ "data": { priority, subtasks, customerUpdateDraft } }` · `404` si el caso no existe · `400` `field: "note"` si la nota guardada supera 4000 caracteres (casos anteriores al límite) · `502` `AI_ERROR` si la salida de Bedrock es inválida, truncada o el modelo no está configurado.

### POST /cases/{caseId}/focus
El frontend lo llama cada vez que el usuario abre un caso. El cliente **no** envía eventos: el backend compara `caseId` con el caso activo guardado para el usuario y, solo si es distinto, registra un `context_switch` con `eventId` y `occurredAt` generados en el servidor. Decisión y análisis: `docs/decisions/ADR-001-eventos-generados-por-backend.md`.
Request: body opcional `{ "sessionId": "sess-1a2b3c4d" }` (metadato del evento; `[A-Za-z0-9_-]`, máx. 100). Cualquier otro campo se ignora.
`200` → `{ "data": { "activeCaseId": "case-…", "activeSince": "2026-12-14T15:00:00.000Z", "switched": true } }`
- `switched: true`: hubo cambio real de caso activo y se registró `context_switch`.
- `switched: false`: el caso ya era el activo (reintento, recarga, segunda pestaña); no se escribe nada. Por eso la operación es idempotente sin clave de idempotencia.

Errores: `400` `VALIDATION_ERROR` (`field: "caseId"` con formato inválido; URI mal codificada, sin `field`; `field: "sessionId"`; JSON inválido) · `413` `PAYLOAD_TOO_LARGE` · `404` `NOT_FOUND` si el caso no existe · `409` `CONFLICT` si el caso activo cambia repetidamente durante la operación (reintentable).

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
| `NOT_FOUND` | 404 | `caseId` o subtarea inexistente; ruta inexistente (incluida `POST /events`, retirada) |
| `CONFLICT` | 409 | Colisión de idempotencia o escritura concurrente que no se pudo resolver; ver cada ruta |
| `PAYLOAD_TOO_LARGE` | 413 | Body mayor de 16 KB |
| `INTERNAL_ERROR` | 500 | Fallo no previsto del backend (p. ej. respuesta interna de analytics inválida en `/recommendations`); mensaje genérico, sin llamar a Bedrock |
| `TOO_MANY_REQUESTS` | 429 | Throttling de la API pública (rate/burst de la stage de API Gateway); protege presupuesto y evita invocaciones innecesarias a Bedrock. **La respuesta la genera API Gateway, no la Lambda**, así que su body no usa la envoltura `{ error }`; el frontend la identifica por el status 429 |
| `AI_ERROR` | 502 | Salida de Bedrock vacía, truncada o filtrada (`stopReason` distinto de `end_turn`/`stop_sequence`) o no parseable / enum inválido / recomendaciones ≠ 3 |

## Notas de integración
- CORS: el template declara `AllowOrigins: ['*']`, métodos `GET, POST, PATCH, OPTIONS`, cabeceras `Content-Type, x-session-id, Idempotency-Key` y expone `Idempotent-Replayed` (igual que `dev-server.js`). Aún no existe origen de CloudFront al que restringirlo (ver `aws-audit.md`).
- Identidad: sin autenticación; todo pertenece a `demo-user-001` (ver `docs/identity.md`). La API no es apta para publicación pública.
- **Throttling** configurado en la stage del HTTP API (rate 5 / burst 10) como barrera principal para toda la API pública; responde 429 al exceder.
- El frontend no lleva credenciales; en producción debe apuntar a la URL HTTPS de la API (`VITE_API_BASE_URL`, fijada en build).
- Config por variables: `AWS_REGION`, `BEDROCK_MODEL_ID`, `TABLE_NAME`, `STALLED_THRESHOLD_MINUTES` (default 20), `DEFAULT_TIME_ZONE`/`DISPLAY_TIMEZONE` (America/Bogota), `DEMO_USER_ID`.
- Verificado en local: el frontend en modo `real` consume todas las rutas anteriores contra `dev-server.js` (mismo router, `memoryStore`, Bedrock simulado).

