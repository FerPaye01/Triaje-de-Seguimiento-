# Data Contracts — Triaje y Analítica Operativa

> Contratos de datos compartidos por los 4 módulos. Fuente de verdad: `.kiro/specs/triaje-analitica-operativa/design.md` y `requirements.md`.
> Todos los campos en inglés. Timestamps en UTC ISO 8601 (`2026-12-13T20:15:30Z`). Zona de visualización: `America/Bogota` (UTC-5), solo para el gráfico horario.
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

- `status`: `open` | `resolved`.
- `priority`: `High` | `Medium` | `Low` | `null` (null antes del triaje).
- `subtasks` y `triageResult` van EMBEBIDOS en el Case (sin ítems separados, sin joins).

## Subtask (crea P2 vía triaje · actualiza P1 · consume P4)

```json
{ "id": "st-1", "text": "Verificar transacción en pasarela", "done": false }
```

- Vive dentro de `Case.subtasks`.
- Marcar `done: true` actualiza el Case (y su `updatedAt`) Y emite `subtask_completed`, ambas escrituras de forma ATÓMICA con `TransactWriteItems` (todo-o-nada). Una subtarea nunca queda completada sin su evento.

## Activity_Event (ver `event-contract.md`)

Tres tipos: `case_created` (produce BACKEND al crear caso), `subtask_completed` (produce BACKEND en el PATCH que marca done), `context_switch` (produce FRONTEND). Consume P3 (eventsModule / analyticsModule).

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
  "displayTimezone": "America/Bogota"
}
```

- `contextSwitches.value`: conteo de ventanas de 20 min con más de 3 `caseId` distintos en eventos `context_switch` (NO cuenta `case_created`).
- `focusIndex`: bloques de 2+ `subtask_completed` consecutivos del mismo `caseId` sin `context_switch` intermedio. Nunca minutos inferidos.
- `resolvedVsStalled.stalled`: casos `open` con `updatedAt` anterior a `now - thresholdMinutes`. Cálculo bajo demanda.
- `hourlyChart.hourLocal`: 0–23 en `America/Bogota`.
- `insufficientData: true` cuando no hay eventos suficientes para un cálculo defendible.

## Numeric_Summary (produce P3 · consume P2)

Solo números, sin texto libre. Alimenta las recomendaciones de IA.

```json
{ "contextSwitches": 2, "focusBlocks": 1, "subtasksInBlocks": 3, "resolved": 4, "stalled": 2, "openCases": 6, "thresholdMinutes": 20 }
```
