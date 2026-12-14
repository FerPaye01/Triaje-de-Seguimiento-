# Event Contract — Telemetría (Persona 3)

> Contrato de eventos de actividad. **Todos los eventos los genera el backend**; ningún cliente escribe eventos.
> Timestamps en UTC ISO 8601, fijados por el servidor. `userId = "demo-user-001"`.
> Historial: hasta la etapa 2 de endurecimiento el frontend enviaba `context_switch` a `POST /events` con `eventId` y `occurredAt` propios. Esa ruta se retiró; ver `docs/decisions/ADR-001-eventos-generados-por-backend.md`.

## Tipos de evento (MVP: 3 tipos)

| eventType | Lo genera | Cuándo | eventId |
|---|---|---|---|
| `case_created` | `casesModule` | `POST /cases` crea el caso (misma transacción que el caso) | `evt-<caseId>-created` |
| `subtask_completed` | `casesModule` | `PATCH /cases/{caseId}` marca `done: true` (misma transacción que la subtarea) | `evt-<caseId>-<subtaskId>` |
| `context_switch` | `focusModule` | `POST /cases/{caseId}/focus` y el caso enfocado es distinto del caso activo | `evt-switch-<uuid>` |

Campos de todo evento: `eventId`, `eventType`, `userId`, `caseId`, `occurredAt`, `sessionId` (opcional, `null` si no se informa).

> `pause_detected` quedó DESCARTADO del MVP. No se detecta inactividad ni pausas.

## Caso activo y `context_switch`

- El backend guarda por usuario el **caso activo** (item `PK=USER#<userId>`, `SK=STATE#focus`, con `activeCaseId`, `activeSince`, `version`).
- `context_switch` se registra **solo cuando cambia el caso activo**. Re-abrir el caso activo (reintento, recarga, segunda pestaña) no genera evento.
- Crear un caso lo deja como caso activo **sin** `context_switch` (`case_created` ya registra ese momento y no cuenta como cambio de contexto, Req 5.2). Volver después al caso anterior sí es un cambio.
- El caso activo es **por usuario, no por pestaña**: si dos pestañas alternan entre A y B, cada alternancia es un cambio real y se registra.
- `occurredAt` = hora del servidor, pero nunca anterior ni igual al `context_switch` previo del usuario (`activeSince + 1 ms` si el reloj va atrasado). Así el orden por `occurredAt` de los `context_switch` coincide con el orden de confirmación aunque dos instancias Lambda tengan relojes desfasados. Una creación de caso cambia el caso activo pero no `activeSince`, de modo que una instancia con el reloj atrasado no puede retroceder esa base.
- El caso activo coincide con el `context_switch` más reciente, salvo después de crear un caso: entonces el activo es el caso creado (registrado por `case_created`).
- Concurrencia: lectura consistente del estado + transacción con `ConditionCheck` del caso, `Put` del estado condicionado a la `version` leída y `Put` del evento con `attribute_not_exists(SK)`. Si otra solicitud cambió el estado entretanto, se relee y se decide de nuevo (hasta 3 intentos en total; después `409`).
- El frontend serializa sus focos por pestaña (`frontend/src/services/focusQueue.ts`) para que dos clics rápidos lleguen en el orden en que se hicieron.

## Reglas

- **Nadie fuera del backend escribe eventos.** No existe ruta de escritura de eventos.
- **De-duplicación:** DynamoDB con `ConditionExpression attribute_not_exists(SK)` sobre el SK `EVENT#<eventId>`. `case_created` y `subtask_completed` tienen `eventId` determinista: repetir la operación no crea un segundo evento. `context_switch` no necesita `eventId` determinista porque el estado de foco ya impide registrar dos veces el mismo cambio.
- **Orden cronológico:** NO lo garantiza el SK. Se resuelve EN MEMORIA ordenando por `occurredAt` asc (desempate `eventId`) tras la lectura.
- **El backend procesa y agrega.** El frontend no calcula indicadores en modo real (en modo demo el mock reproduce las mismas reglas).

## Ejemplos

`context_switch` (generado por `POST /cases/case-0b55/focus`):
```json
{ "eventId": "evt-switch-4f6c1d2e-8a8b-4f7e-9c51-3e7d2a1b0c9f", "eventType": "context_switch", "userId": "demo-user-001", "caseId": "case-0b55", "sessionId": "sess-1a2b3c4d", "occurredAt": "2026-12-13T20:16:00.000Z" }
```

`subtask_completed` (generado en el PATCH, eventId determinista):
```json
{ "eventId": "evt-case-0a12-st-1", "eventType": "subtask_completed", "userId": "demo-user-001", "caseId": "case-0a12", "sessionId": null, "occurredAt": "2026-12-13T20:15:30.000Z" }
```

## Reglas de analítica que dependen de estos eventos

- **Dispersión (contextSwitches):** solo `context_switch`. Más de 3 `caseId` distintos en ventana deslizante de 20 min.
- **Índice de Enfoque:** `subtask_completed` consecutivos del mismo `caseId`, sin `context_switch` intermedio. Orden: `occurredAt` asc, desempate `eventId`.
- **Gráfico horario:** todos los eventos de la jornada, agrupados por hora local en la zona efectiva del usuario (por defecto `America/Bogota`).
- Las tres reglas usan solo los eventos de la jornada (día local del usuario).

Efecto de generar `context_switch` en el backend sobre estas reglas: los re-enfoques del mismo caso ya no producen eventos. Para la dispersión no cambia el conjunto de casos distintos de ninguna ventana, solo elimina ventanas que empezaban en un re-enfoque. Para el índice de enfoque, un re-enfoque del mismo caso ya no corta un bloque. En ambos casos el resultado se acerca más a la definición ("cambio de caso activo").
