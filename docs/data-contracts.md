# Data Contracts — Triaje y Analítica Operativa

> Contratos de datos compartidos por los 4 módulos. Fuente de verdad: `.kiro/specs/triaje-analitica-operativa/design.md` y `requirements.md`.
> Todos los campos en inglés. Timestamps en UTC ISO 8601 con la hora del servidor (`2026-12-13T20:15:30.000Z`). Zona horaria: la efectiva del usuario (por defecto `America/Bogota`), usada para delimitar la jornada (día local) y para el gráfico horario.
> Identidad de demo: `userId = "demo-user-001"` (sin autenticación).

## Case (produce P1 · consume P4, P3)

```json
{
  "caseId": "case-0a12",
  "userId": "demo-user-001",
  "note": "Cliente reporta cobro duplicado",
  "status": "open",
  "priority": "High",
  "subtasks": [ { "id": "st-1", "text": "Verificar transacción", "done": false } ],
  "triageResult": { "priority": "High", "subtasks": [], "customerUpdateDraft": "..." },
  "createdAt": "2026-12-13T20:00:00Z",
  "updatedAt": "2026-12-13T20:10:00Z"
}
```

- `status`: `open` | `resolved` (se puede reabrir con `open`).
- `note`: obligatoria, máx. 4000 caracteres. `caseId`: `case-<…>` (`[A-Za-z0-9_-]`, máx. 100); derivado de `Idempotency-Key` cuando se envía.
- `priority`: `High` | `Medium` | `Low` | `null` (null antes del triaje).
- `subtasks` y `triageResult` van EMBEBIDOS en el Case (sin ítems separados, sin joins).

## Subtask (crea P2 vía triaje · actualiza P1 · consume P4)

```json
{ "id": "st-1", "text": "Verificar transacción en pasarela", "done": false }
```

- Vive dentro de `Case.subtasks`.
- Marcar `done: true` actualiza el Case (y su `updatedAt`) Y emite `subtask_completed`, ambas escrituras de forma ATÓMICA con `TransactWriteItems` (todo-o-nada). Una subtarea nunca queda completada sin su evento. Una subtarea completada no se puede desmarcar.

## Activity_Event (ver `event-contract.md`)

Tres tipos, todos producidos por el BACKEND: `case_created` (al crear caso), `subtask_completed` (en el PATCH que marca done) y `context_switch` (en `POST /cases/{caseId}/focus`, solo si cambia el caso activo). Consume `analyticsModule`. Hasta la etapa 2 de endurecimiento `context_switch` lo producía el frontend vía `POST /events` (retirado; ver ADR-001).

## FocusState (estado interno del backend, no expuesto como recurso)

Item `PK=USER#<userId>`, `SK=STATE#focus`: `{ userId, activeCaseId, activeSince, version }`. `activeSince` es el instante del último `context_switch` (o de la primera creación si aún no hubo ninguno); crear un caso cambia `activeCaseId` pero no `activeSince`. Lo escriben `POST /cases` (el caso creado pasa a ser el activo) y `POST /cases/{caseId}/focus`. `POST /cases/{caseId}/focus` devuelve `{ activeCaseId, activeSince, switched }`.

## Triage_Result (produce P2 · consume P4, P1)

```json
{ "priority": "High", "subtasks": [ { "id": "st-1", "text": "...", "done": false } ], "customerUpdateDraft": "Hola, estamos revisando..." }
```

- Se persiste embebido en el Case. Se REUTILIZA; no se reinvoca Bedrock si ya existe.

## Analytics_Indicators (produce P3 · consume P4)

```json
{
  "contextSwitches": { "value": 2, "insufficientData": false },
  "focusIndex": { "focusBlocks": 1, "subtasksInBlocks": 3, "insufficientData": false },
  "resolvedVsStalled": { "resolved": 4, "stalled": 2, "thresholdMinutes": 20 },
  "hourlyChart": [ { "hourLocal": 21, "count": 3 }, { "hourLocal": 22, "count": 1 } ],
  "bottlenecks": {
    "status": "pressure_observed",
    "totalContextSwitches": 3,
    "activeHours": 1,
    "interruptionsByHour": [ { "hourLocal": 21, "count": 3 } ],
    "peakHours": [ { "hourLocal": 21, "count": 3 } ],
    "peakConcentrationPct": 100,
    "stalledCaseCount": 2,
    "pressureNote": "Este indicador identifica la coexistencia de cambios de contexto y casos estancados; no demuestra causalidad ni correlacion estadistica."
  },
  "displayTimezone": "America/Bogota"
}
```

- `contextSwitches.value` (contrato E7): conteo de ventanas de 20 min con más de 3 `caseId` distintos en eventos `context_switch` (NO cuenta `case_created`). Una ventana por instante de inicio distinto (`occurredAt` único); pertenencia por `occurredAt` en `[inicio, inicio+20min]`. `insufficientData: true` solo si no hay ningún `context_switch`; con 1 o más, `value: 0` es un resultado válido.
- `bottlenecks` (aditivo, P3): `status` ∈ `insufficient_data` (sin eventos) · `pressure_observed` (estancados y cambios de contexto) · `inconclusive` (estancados sin cambios de contexto) · `no_pressure_observed` (eventos y cero estancados). Es un patrón observado, no causalidad.
- `displayTimezone`: zona efectiva del usuario (default `America/Bogota`); `hourlyChart` y la ventana del día se calculan en esa zona.
- `focusIndex`: bloques de 2+ `subtask_completed` consecutivos del mismo `caseId` sin `context_switch` intermedio. Nunca minutos inferidos.
- `resolvedVsStalled.resolved`: todos los casos `resolved` del historial (no solo de hoy).
- `resolvedVsStalled.stalled`: casos `open` con `updatedAt` anterior a `now - thresholdMinutes`. Cálculo bajo demanda.
- `contextSwitches`, `focusIndex`, `hourlyChart` y `bottlenecks` usan solo los eventos de la jornada (día local del usuario).
- `hourlyChart.hourLocal`: 0–23 en `displayTimezone`.
- `focusIndex.insufficientData: true` cuando la jornada tiene menos de 2 eventos `subtask_completed` o `context_switch` en total.

## Numeric_Summary (produce P3 · consume P2)

Solo números, sin texto libre. Alimenta las recomendaciones de IA.

```json
{ "contextSwitches": 2, "focusBlocks": 1, "subtasksInBlocks": 3, "resolved": 4, "stalled": 2, "openCases": 6, "thresholdMinutes": 20 }
```
