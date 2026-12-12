# Event Contract — Telemetría (Persona 3)

> Contrato de eventos de actividad. Lo acuerdan P3 (define) y P1 (emite case_created y subtask_completed desde backend). P4 emite solo context_switch desde el frontend.
> Timestamps en UTC ISO 8601. `userId = "demo-user-001"`.

## Tipos de evento (MVP: 3 tipos)

| eventType | caseId | occurredAt | eventId | userId | sessionId | Emitido por |
|---|---|---|---|---|---|---|
| `case_created` | obligatorio | obligatorio | obligatorio | obligatorio | opcional | **Backend** (casesModule) al crear el caso |
| `context_switch` | obligatorio (caso destino) | obligatorio | obligatorio | obligatorio | opcional | **Frontend** al cambiar de caso activo |
| `subtask_completed` | obligatorio | obligatorio | obligatorio | obligatorio | opcional | **Backend** (casesModule) al confirmar `done: true` en el PATCH |

> `pause_detected` quedó DESCARTADO del MVP. No se detecta inactividad ni pausas.

## Reglas

- **Quién emite qué:** el frontend SOLO envía `context_switch` a `POST /events`. El backend genera `case_created` (al crear el caso) y `subtask_completed` (en el PATCH que marca `done: true`) en la misma operación lógica, usando el `store` compartido. Esto garantiza que una subtarea nunca quede completada sin su evento registrado.
- **El frontend NO debe** enviar `case_created` ni `subtask_completed` (evita doble conteo).
- **eventId:** idempotente. Para `subtask_completed` el backend lo genera de forma determinista (p.ej. derivado de `caseId` + `subtaskId`), de modo que marcar dos veces la misma subtarea no crea dos eventos.
- **De-duplicación:** DynamoDB con `ConditionExpression attribute_not_exists(SK)` sobre el SK `EVENT#<eventId>`. La unicidad depende EXCLUSIVAMENTE de `eventId` (no de `occurredAt`).
- **Orden cronológico:** NO lo garantiza el SK. Se resuelve EN MEMORIA ordenando por `occurredAt` asc (desempate `eventId`) tras la lectura.
- **Validación:** `eventId`, `eventType`, `userId`, `occurredAt` siempre obligatorios; `caseId` obligatorio en los tres tipos del MVP. Falta de campo → 400 `VALIDATION_ERROR`.
- **El frontend emite, el backend procesa.** El frontend no agrega ni calcula indicadores.

## Ejemplos

`context_switch` (frontend):
```json
{ "eventId": "evt-7c1a", "eventType": "context_switch", "userId": "demo-user-001", "caseId": "case-0b55", "occurredAt": "2026-12-13T20:16:00Z" }
```

`subtask_completed` (emitido por el backend en el PATCH, eventId determinista):
```json
{ "eventId": "evt-9d2f", "eventType": "subtask_completed", "userId": "demo-user-001", "caseId": "case-0a12", "sessionId": "sess-01", "occurredAt": "2026-12-13T20:15:30Z" }
```

Evento inválido (falta `caseId`) → respuesta de error:
```json
{ "error": { "code": "VALIDATION_ERROR", "message": "caseId is required for context_switch", "field": "caseId" } }
```

## Reglas de analítica que dependen de estos eventos

- **Dispersión (contextSwitches):** solo `context_switch`. Más de 3 `caseId` distintos en ventana deslizante de 20 min.
- **Índice de Enfoque:** `subtask_completed` consecutivos del mismo `caseId`, sin `context_switch` intermedio. Orden: `occurredAt` asc, desempate `eventId`.
- **Gráfico horario:** todos los eventos, agrupados por hora local `America/Bogota`.
