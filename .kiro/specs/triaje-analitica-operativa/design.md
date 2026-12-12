# Design Document

## Overview

Sistema de Triaje y Analítica Operativa desplegado como una arquitectura serverless mínima en AWS. El objetivo es una demo funcional de extremo a extremo construida por 4 principiantes en ~1.5 días, con USD 100 en créditos a controlar. El diseño prioriza **la menor cantidad de piezas móviles posible**.

**Decisión rectora de arquitectura: monolito ligero.** En lugar de una Lambda por servicio lógico (Case_Service, Triage_Service, etc.), se usa **una sola Lambda `api`** detrás de un API Gateway HTTP API. Esa Lambda contiene **módulos internos** (`casesModule`, `eventsModule`, `analyticsModule`, `triageModule`, `recommendationModule`) y un router interno que despacha por método + path.

Por qué el monolito ligero es la mejor opción para este equipo y plazo:

- **Menos IAM:** un único rol de ejecución con permisos mínimos, en vez de 5 roles que debuggear por separado.
- **Menos despliegues:** se empaqueta y publica una sola función; no hay que coordinar versiones entre servicios.
- **Menos puntos de fallo de integración:** las llamadas entre módulos son llamadas a funciones en memoria, no invocaciones Lambda-a-Lambda ni colas; nada que "no se conectó".
- **Debugging en un solo lugar:** un único grupo de logs en CloudWatch y un único cold start que entender.
- **Paralelismo del equipo preservado:** cada persona desarrolla su módulo como un archivo aislado con una interfaz clara; el router solo los conecta.

**Contrapartida (aceptada):** acoplamiento en el mismo artefacto de despliegue — un error en un módulo puede afectar el empaquetado común y todos comparten memoria/timeout. Para una demo con pocos usuarios y pocos casos, es un costo aceptable frente al tiempo que ahorra. Si en el futuro un módulo (p. ej. triaje con Bedrock) necesitara escalar o aislarse, se extrae a su propia Lambda sin cambiar los contratos de API.

Los servicios lógicos nombrados en los requisitos (Case_Service, Triage_Service, Analytics_Service, etc.) se mapean 1:1 a módulos internos; los contratos del Requisito 11 se mantienen idénticos.

## Architecture

```mermaid
flowchart LR
  U[Operador] --> CF[CloudFront]
  CF --> S3[(S3: frontend estatico)]
  U -->|HTTPS JSON| AG[API Gateway HTTP API]
  AG --> L[Lambda api - monolito ligero]
  subgraph L[Lambda api]
    R[router interno]
    R --> CM[casesModule]
    R --> EM[eventsModule]
    R --> AM[analyticsModule]
    R --> TM[triageModule]
    R --> RM[recommendationModule]
  end
  CM --> DDB[(DynamoDB triage_app On-Demand)]
  EM --> DDB
  AM --> DDB
  TM --> DDB
  TM --> BR[Bedrock runtime]
  RM --> AM
  RM --> BR
  L --> CW[CloudWatch Logs]
```

**Flujo de una petición:** CloudFront sirve el frontend estático desde S3. El frontend llama por HTTPS al HTTP API. API Gateway invoca la Lambda `api`. El router interno lee `method` + `rawPath`, delega al módulo correspondiente, y el módulo responde con la envoltura `{ data }` / `{ error }` (Requisito 11). DynamoDB es el único almacén. Bedrock se invoca solo desde `triageModule` y `recommendationModule`, siempre bajo demanda.

**Router interno (esqueleto que arma P1):** una tabla de rutas `(method, pathPattern) -> handler(module)`. Cada persona exporta su handler; P1 los importa y registra. Ejemplo conceptual:

```
POST   /cases                     -> casesModule.create
GET    /cases                     -> casesModule.list
GET    /cases/{caseId}            -> casesModule.get
PATCH  /cases/{caseId}            -> casesModule.update
POST   /cases/{caseId}/triage     -> triageModule.triage
POST   /events                    -> eventsModule.ingest
GET    /analytics                 -> analyticsModule.compute
POST   /recommendations           -> recommendationModule.generate
```

## Components and Interfaces

Cada módulo interno mapea a un servicio lógico de los requisitos y a una Persona responsable.

| Módulo interno | Servicio lógico (requisitos) | Persona | Responsabilidad |
|---|---|---|---|
| Esqueleto Lambda + router + tabla DynamoDB + infra base | — | **P1** | Arma el handler de la Lambda, el router, el acceso DynamoDB compartido y despliega la base. Los demás aportan sus módulos sobre este esqueleto. |
| `casesModule` | Case_Service | **P1** | Crear/listar/obtener/actualizar casos; emite `case_created` al crear y `subtask_completed` al confirmar `done: true` en el PATCH, usando el `store` compartido. |
| `triageModule` | Triage_Service | **P2** | Invoca Bedrock para triaje; persiste y reutiliza Triage_Result. |
| `recommendationModule` | Recommendation_Service | **P2** | Construye prompt desde Numeric_Summary; invoca Bedrock; exige exactamente 3 recomendaciones. |
| `eventsModule` | Event_Service | **P3** | Valida y persiste Activity_Events; idempotencia por `eventId`. |
| `analyticsModule` | Analytics_Service | **P3** | Calcula los indicadores de Req 5/6/7/8 y arma Analytics_Indicators + Numeric_Summary (lógica pura, testeable sin AWS). |
| Frontend + deploy (S3/CloudFront) | Frontend | **P4** | SPA que consume la API, emite solo `context_switch` (el backend emite `case_created` y `subtask_completed`), muestra indicadores y recomendaciones; empaqueta y publica. |

**Interfaz compartida de acceso a datos (la provee P1):** un pequeño módulo `store` con funciones `putCase`, `getCase`, `queryCases`, `putEvent`, `queryEvents`. Todos los módulos lo usan; nadie habla directamente al SDK de DynamoDB por su cuenta, para mantener consistentes PK/SK y nombres de campo (Requisito 11.2).

El `store` expone además `completeSubtaskAtomic(caseId, subtaskId, event)` para la ruta PATCH que marca una subtarea como `done: true`. Esta función usa DynamoDB `TransactWriteItems` para aplicar, en **una sola transacción (todo o nada)**:

- **Update** del item Case (`SK = CASE#<caseId>`): marca la subtarea como `done: true` y actualiza `updatedAt`.
- **Put** del item Event `subtask_completed` (`SK = EVENT#<eventId>`) con `ConditionExpression: attribute_not_exists(SK)`, donde `eventId` es determinista (derivado de `caseId` + `subtaskId`) para garantizar idempotencia.

Si la transacción falla, **ninguna** de las dos escrituras se aplica, de modo que una subtarea nunca queda completada sin su evento. Si la escritura del evento falla la condición porque el evento ya existe (`ConditionalCheckFailed`), se interpreta como **éxito idempotente**: la subtarea ya fue completada y su evento ya existe (un reintento de la misma subtarea no duplica el evento). Cualquier otro fallo de la transacción se propaga como error, sin dejar estado parcial.

**Contrato de ejecución del módulo:** cada handler recibe `(event, store, ctx)` y devuelve `{ statusCode, body }` ya con la envoltura. `ctx` lleva configuración (nombre de tabla, `BEDROCK_MODEL_ID`, `AWS_REGION`, `STALLED_THRESHOLD_MINUTES`, `DISPLAY_TIMEZONE`).

## Data Models

### Decisión: tabla única `triage_app` (On-Demand)

Una sola tabla DynamoDB con patrón PK/SK (single-table design **simple**, sin GSI en el MVP). Evita múltiples tablas, múltiples permisos y consultas cruzadas. El nombre de la tabla es configurable (variable `TABLE_NAME`).

- **PK** (partition key): `string`
- **SK** (sort key): `string`

### Items

| Entidad | PK | SK | Atributos principales |
|---|---|---|---|
| Case | `USER#demo-user-001` | `CASE#<caseId>` | `caseId`, `userId`, `note`, `status` (`open`/`resolved`), `priority`, `createdAt`, `updatedAt`, `subtasks` (lista embebida), `triageResult` (objeto embebido) |
| Event | `USER#demo-user-001` | `EVENT#<eventId>` | `eventId`, `eventType`, `userId`, `caseId`, `sessionId?`, `occurredAt` |

**Subtasks: embebidas en el item Case** (lista `subtasks: [{ id, text, done }]`). Justificación: evita un segundo tipo de item y cualquier "join". Un caso se lee o se escribe de una sola operación (`GetItem`/`PutItem`). Para la demo, una subtarea nunca se consulta sin su caso, así que no hay motivo para separarlas. Marcar una subtarea como completada es una actualización del item Case.

**Triage_Result: embebido en el item Case** (objeto `triageResult: { priority, subtasks, customerUpdateDraft }`). Justificación: evita un item extra y hace que "¿este caso ya tiene triaje?" sea una simple comprobación de presencia de atributo (Requisito 2.3, reutilización sin reinvocar Bedrock). `priority` del caso se sincroniza con `triageResult.priority`.

### Cómo se consulta (sin GSI, sin consultas complejas)

- **Listar casos del usuario:** `Query` con `PK = USER#demo-user-001` y `begins_with(SK, "CASE#")`.
- **Obtener un caso:** `GetItem` con `PK = USER#demo-user-001`, `SK = CASE#<caseId>`.
- **Listar eventos del usuario:** `Query` con `PK = USER#demo-user-001` y `begins_with(SK, "EVENT#")`. Como el SK ahora es `EVENT#<eventId>` (ya no empieza por `occurredAt`), el `Query` por prefijo **no** devuelve los eventos en orden cronológico. El **orden cronológico se resuelve en memoria** tras la lectura, ordenando por `occurredAt` ascendente (desempate por `eventId`, Req 6.1). Esto es coherente con el Analytics Flow, que ya ordena en memoria.

Pocos ítems por partición en una demo → un `Query` por prefijo basta. **No se usa GSI en el MVP.** Si algún acceso futuro lo requiriera (p. ej. consultar por `caseId` sin conocer el usuario), se señalaría aquí, pero se prefiere evitarlo: en la demo el `userId` es fijo (`demo-user-001`), así que siempre se conoce la PK.

### Fechas y zona horaria

- Todos los timestamps se **almacenan en UTC ISO 8601** (`occurredAt`, `createdAt`, `updatedAt`), p. ej. `2026-12-13T20:15:30Z`.
- La conversión a `America/Bogota` (UTC-5, `DISPLAY_TIMEZONE`) ocurre **solo en el cálculo/visualización del gráfico horario** (Requisito 8). Ningún otro cálculo depende de la zona local.

### Idempotencia de eventos (mecanismo concreto)

Al persistir un evento (`eventsModule.ingest`):

- La unicidad depende **solo de `eventId`**. El SK es `EVENT#<eventId>`.
- Se escribe con `PutItem` y `ConditionExpression: attribute_not_exists(SK)` (con `SK = EVENT#<eventId>`).
- Un reintento con el mismo `eventId` **sin importar `occurredAt`** falla la condición (`ConditionalCheckFailedException`).
- Ese fallo se interpreta como **éxito idempotente**: no se crea un segundo registro y la API responde 200 (Requisito 4.3). Cualquier otro error se propaga.

Para `subtask_completed`, la escritura del evento ocurre **dentro de la transacción `TransactWriteItems`** junto al Update del Case (ver PATCH `/cases/{caseId}`); la de-dup por `attribute_not_exists(SK)` se aplica igual dentro de la transacción.

> Nota: al depender la de-dup únicamente de `eventId`, se cierra el hueco anterior donde un mismo `eventId` con distinto `occurredAt` creaba un duplicado. Ahora dos escrituras con el mismo `eventId` colapsan en un único registro de forma determinista.

## Correctness Properties

*Una propiedad es una característica o comportamiento que debe cumplirse en todas las ejecuciones válidas de un sistema: una afirmación formal sobre lo que el sistema debe hacer. Las propiedades son el puente entre la especificación legible por humanos y las garantías de corrección verificables por máquina.*

El foco de las pruebas por propiedades es `analyticsModule` (las fórmulas de Req 5/6/7/8 son funciones puras y deterministas sobre listas de eventos/casos, testeables sin AWS con datos simulados — Requisito 13.4), más la idempotencia de eventos (Req 4.3), la reutilización de triaje (Req 2.3) y la validación de salida de Bedrock (Req 9.2). Toda la lógica se prueba con un `store` en memoria y un reloj/Bedrock inyectados.

### Property 1: Reutilización de triaje no reinvoca Bedrock

*Para todo* Case que ya tiene un `triageResult` persistido, invocar el triaje de nuevo devuelve el mismo `triageResult` existente y no invoca Bedrock.

**Validates: Requirements 2.3**

### Property 2: Ingesta de eventos es idempotente por `eventId`

*Para todo* Activity_Event válido, ingerirlo cualquier número de veces (1 o más) deja exactamente un registro persistido con ese `eventId` y todas las respuestas son éxito.

**Validates: Requirements 4.3**

### Property 3: Dispersión es el conteo de ventanas con más de 3 casos distintos

*Para toda* lista de eventos `context_switch`, el indicador de dispersión es un entero no negativo igual al número de ventanas deslizantes de 20 minutos (sobre `occurredAt`) en las que aparecen más de 3 `caseId` distintos.

**Validates: Requirements 5.1, 5.3**

### Property 4: `case_created` no afecta la dispersión

*Para toda* lista de eventos, agregar cualquier cantidad de eventos `case_created` arbitrarios no cambia el valor del indicador de dispersión.

**Validates: Requirements 5.2**

### Property 5: Índice de enfoque es independiente del orden de entrada y acotado

*Para toda* lista de eventos, el cálculo del Índice de Enfoque produce el mismo resultado sin importar el orden en que llegan los eventos (se reordenan internamente por `occurredAt`, desempate por `eventId`), y el total de `subtasksInBlocks` nunca supera el total de eventos `subtask_completed` del conjunto.

**Validates: Requirements 6.1, 6.2**

### Property 6: Resueltos y estancados se cuentan correctamente

*Para toda* lista de Cases y un instante `now` dado, `resolved` es el número de Cases con `status = resolved`, `stalled` es el número de Cases con `status = open` cuyo `updatedAt` es anterior a `now - umbral`, y ningún Case `resolved` se cuenta como estancado.

**Validates: Requirements 7.1, 7.2**

### Property 7: El gráfico horario conserva el total y usa horas locales válidas

*Para toda* lista de Activity_Events, la suma de los `count` del `hourlyChart` es igual al número de eventos agrupados, cada `hourLocal` está en el rango 0–23 (tras convertir `occurredAt` UTC a `America/Bogota`), y recalcular sobre el mismo conjunto produce un `hourlyChart` idéntico.

**Validates: Requirements 8.1, 8.3**

### Property 8: Solo se acepta una salida de recomendaciones con exactamente 3 ítems

*Para toda* salida simulada de Bedrock, el validador de recomendaciones la acepta si y solo si contiene exactamente 3 recomendaciones con el formato esperado; en cualquier otro caso responde con un error de IA (502) y no presenta datos inválidos como válidos.

**Validates: Requirements 9.2, 9.3**

## API Contracts

Todas las respuestas usan la envoltura del Requisito 11: éxito `{ "data": ... }`, error `{ "error": { "code", "message", "field"? } }`. Códigos: **201** creación, **200** éxito, **400** validación, **404** no encontrado, **429** throttling, **502** error de IA.

### POST /cases — crear caso (P1)
Crea un caso y emite `case_created` internamente (el frontend NO llama a `/events` para este tipo).

Request:
```json
{ "note": "Cliente reporta cobro duplicado" }
```
Response `201`:
```json
{ "data": { "caseId": "case-0a12", "userId": "demo-user-001", "note": "Cliente reporta cobro duplicado", "status": "open", "priority": null, "subtasks": [], "createdAt": "2026-12-13T20:00:00Z", "updatedAt": "2026-12-13T20:00:00Z" } }
```
Error `400` si `note` vacía o ausente (incluye solo-espacios): `{ "error": { "code": "VALIDATION_ERROR", "message": "note is required", "field": "note" } }`.

### GET /cases — listar casos del demo user (P1)
Response `200`:
```json
{ "data": [ { "caseId": "case-0a12", "status": "open", "priority": "High", "note": "...", "updatedAt": "2026-12-13T20:10:00Z" } ] }
```

### GET /cases/{caseId} — detalle (P1)
Response `200`: objeto Case completo con `subtasks` y `triageResult` si existe. Error `404` si no existe.

### POST /cases/{caseId}/triage — triaje (P2)
Sin body. Si el caso ya tiene `triageResult`, lo devuelve sin invocar Bedrock (Req 2.3).
Response `200`:
```json
{ "data": { "priority": "High", "subtasks": [ { "id": "st-1", "text": "Verificar transacción en pasarela", "done": false } ], "customerUpdateDraft": "Hola, estamos revisando el cobro..." } }
```
Error `502` si la salida de Bedrock no cumple el formato: `{ "error": { "code": "AI_ERROR", "message": "triage output invalid" } }`.

### PATCH /cases/{caseId} — actualizar status / subtarea (P1)
Actualiza `status` y/o marca una subtarea; actualiza `updatedAt`. Cuando el PATCH marca una subtarea como `done: true`, **el backend (`casesModule`) emite y persiste `subtask_completed` internamente en la misma operación lógica** (mismo `store`, mismo Lambda), con un `eventId` determinista/idempotente (p. ej. derivado de `caseId` + `subtaskId`). El **frontend NO debe** enviar `subtask_completed` por `POST /events` para evitar doble conteo. Marcar dos veces la misma subtarea no crea dos eventos (idempotencia por `eventId`).

> **Atomicidad:** la actualización de la subtarea (Update del Case) y la emisión de `subtask_completed` (Put del Event) se realizan **atómicamente con `TransactWriteItems` (una sola transacción, todo o nada)** mediante `store.completeSubtaskAtomic`. La idempotencia por `eventId` se mantiene dentro de la transacción: ante `ConditionalCheckFailed` por evento ya existente, se interpreta como que la subtarea ya fue completada y su evento ya existe, respondiendo de forma **idempotente** (200) sin duplicar el evento.

Request (ejemplos):
```json
{ "status": "resolved" }
```
```json
{ "subtaskId": "st-1", "done": true }
```
Response `200`: Case actualizado. Error `404` si no existe; `400` si el cuerpo es inválido.

### POST /events — registrar evento (P3)
Desde el frontend solo se envía `context_switch`. El endpoint puede seguir aceptando técnicamente `subtask_completed` y `case_created`, pero esos los emite el **backend** internamente; el frontend no debe enviarlos para no duplicar el conteo. Idempotente por `eventId` (Req 4.3).
Request:
```json
{ "eventId": "evt-002", "eventType": "context_switch", "userId": "demo-user-001", "caseId": "case-0b55", "occurredAt": "2026-12-13T20:16:00Z" }
```
Response `200` (incluye duplicado idempotente):
```json
{ "data": { "accepted": true, "duplicate": false } }
```
Error `400` si falta un campo obligatorio: `{ "error": { "code": "VALIDATION_ERROR", "message": "caseId is required for context_switch", "field": "caseId" } }`.

### GET /analytics — indicadores bajo demanda (P3)
Response `200` (forma del Requisito 12):
```json
{ "data": {
  "contextSwitches": { "value": 2, "insufficientData": false },
  "focusIndex": { "focusBlocks": 1, "subtasksInBlocks": 3, "insufficientData": false },
  "resolvedVsStalled": { "resolved": 4, "stalled": 2, "thresholdMinutes": 20 },
  "hourlyChart": [ { "hourLocal": 21, "count": 3 }, { "hourLocal": 22, "count": 1 } ],
  "displayTimezone": "America/Bogota"
} }
```

### POST /recommendations — exactamente 3 recomendaciones (P2)
Sin body. `recommendationModule` pide a `analyticsModule` el Numeric_Summary (solo números), invoca Bedrock y exige 3 ítems.
Response `200`:
```json
{ "data": { "recommendations": [ "Agrupa los casos similares...", "Reduce cambios de contexto...", "Cierra los 2 casos estancados..." ], "disclaimer": "Sugerencias generadas por IA" } }
```
Error `502` si no hay exactamente 3 o el formato falla (Req 9.3).

## Events Contract

Tres tipos. `case_created` lo emite el **backend** (`casesModule`) al crear un caso. `subtask_completed` lo emite el **backend** (`casesModule`) al confirmar `done: true` en el PATCH. `context_switch` lo emite el **frontend** a `POST /events`. El frontend NO envía `case_created` ni `subtask_completed`.

| eventType | caseId | occurredAt | eventId | userId | sessionId | Emitido por |
|---|---|---|---|---|---|---|
| `case_created` | obligatorio | obligatorio | obligatorio | obligatorio | opcional | Backend (casesModule) al crear el caso |
| `context_switch` | obligatorio (caso destino) | obligatorio | obligatorio | obligatorio | opcional | Frontend |
| `subtask_completed` | obligatorio | obligatorio | obligatorio | obligatorio | opcional | Backend (casesModule) al confirmar `done: true` |

Ejemplo `context_switch` (frontend):
```json
{ "eventId": "evt-7c1a", "eventType": "context_switch", "userId": "demo-user-001", "caseId": "case-0b55", "occurredAt": "2026-12-13T20:16:00Z" }
```
Ejemplo `subtask_completed` (emitido por el backend en el PATCH, con `eventId` determinista):
```json
{ "eventId": "evt-9d2f", "eventType": "subtask_completed", "userId": "demo-user-001", "caseId": "case-0a12", "sessionId": "sess-01", "occurredAt": "2026-12-13T20:15:30Z" }
```

## End-to-End Case Flow

```mermaid
sequenceDiagram
  participant F as Frontend (P4)
  participant API as Lambda api
  participant DB as DynamoDB
  participant BR as Bedrock
  F->>API: POST /cases {note}
  API->>DB: putCase + putEvent(case_created)
  API-->>F: 201 Case
  F->>API: POST /cases/{id}/triage
  API->>BR: InvokeModel (prompt triaje)
  BR-->>API: JSON {priority, subtasks, draft}
  API->>DB: update Case.triageResult
  API-->>F: 200 Triage_Result
  F->>API: GET /cases/{id}
  API-->>F: 200 detalle
  F->>API: PATCH /cases/{id} {subtaskId, done}
  API->>DB: TransactWriteItems (update subtask + updatedAt, putEvent subtask_completed)
  F->>API: POST /events {context_switch} (al cambiar de caso)
  F->>API: GET /analytics
  API->>DB: query eventos + casos
  API-->>F: 200 Analytics_Indicators
  F->>API: POST /recommendations
  API->>BR: InvokeModel (Numeric_Summary)
  BR-->>API: 3 recomendaciones
  API-->>F: 200 recommendations
  F->>API: GET /analytics (ver estancados bajo demanda)
  API-->>F: 200 resolvedVsStalled
```

## Analytics Flow

```mermaid
flowchart TD
  A[GET /analytics] --> B[Query DynamoDB: casos y eventos de USER#demo-user-001]
  B --> C[Ordenar eventos por occurredAt, desempate eventId]
  C --> D[Req5: ventanas 20min con mas de 3 caseId distintos en context_switch]
  C --> E[Req6: bloques de subtask_completed consecutivos mismo caseId]
  C --> F[Req8: convertir UTC a America/Bogota y agrupar por hora local]
  B --> G[Req7: resolved vs stalled con now inyectado y umbral]
  D --> H[Analytics_Indicators]
  E --> H
  F --> H
  G --> H
  H --> I[Numeric_Summary - solo numeros - para recommendationModule]
```

`analyticsModule` lee casos y eventos con un único patrón de `Query` por PK y prefijo de SK. Ordena los eventos en memoria (`occurredAt` asc, desempate `eventId`), aplica las fórmulas de Req 5/6/7/8 y arma `Analytics_Indicators`. El `Numeric_Summary` (Req 12.2) se deriva de esos mismos valores y solo contiene números; es lo que consume `recommendationModule`.

## Bedrock Integration

- **Cliente:** SDK `bedrock-runtime`, método `InvokeModel`. Modelo configurable vía `BEDROCK_MODEL_ID`; región vía `AWS_REGION`. Nada hardcodeado (Req 16.2).
- **Prompt de triaje:** instruye salida **JSON estricto** con `priority` (enum `High`/`Medium`/`Low`), `subtasks` (lista) y `customerUpdateDraft` (string). Prompt acotado, sin texto libre del operador más allá de la nota del caso.
- **Prompt de recomendaciones:** recibe el `Numeric_Summary` (solo números) y exige **exactamente 3** recomendaciones accionables.
- **Validación de salida:** parsear JSON; verificar `priority` contra el enum; verificar que haya 3 recomendaciones. Si algo falla → log del error (sin secretos) y respuesta **502 AI_ERROR** sin persistir resultado inválido (Req 2.4, 9.3, 17.7).
- **Reutilización:** el triaje se persiste embebido en el Case y se reutiliza; nunca se reinvoca Bedrock para un caso ya triado (Req 2.3).
- **Primera comprobación técnica de P2:** verificar acceso/habilitación del modelo en la región antes de integrar. **No bloquea el diseño**: si el modelo no está disponible, el sistema degrada con un error de IA claro (Req 17.1).
- **Límite de invocaciones:** solo bajo demanda (triaje y recomendaciones), **nunca en bucles** ni en el cálculo de analítica.
- **Control de solicitudes (protección de la API pública y del presupuesto):** la primera barrera para **toda** la API pública es el **throttling de la stage del API Gateway HTTP API** (límites de *rate* y *burst* configurados en la stage, sin código extra — recomendación principal). Las rutas que invocan Bedrock (`POST /cases/{caseId}/triage`, `POST /recommendations`) quedan además protegidas por la **reutilización de triaje** (ya descrita). Si se superan los límites, la API responde **429 TOO_MANY_REQUESTS**. Esto reduce invocaciones innecesarias a Bedrock (menos tokens) y se alinea con AWS Budgets como alerta de costo. Un contador propio por ventana de tiempo es **opcional**; se prefiere no implementarlo en el MVP para mantenerlo simple.

## Error Handling

| Código interno | HTTP | Cuándo |
|---|---|---|
| `VALIDATION_ERROR` | 400 | Entrada inválida: nota vacía, campo de evento faltante, body de PATCH inválido |
| `NOT_FOUND` | 404 | `caseId` inexistente |
| `TOO_MANY_REQUESTS` | 429 | Throttling de la API pública (límites de *rate*/*burst* de la stage del API Gateway); protege el presupuesto y evita invocaciones innecesarias a Bedrock |
| `AI_ERROR` | 502 | Salida de Bedrock no parseable, enum inválido, o número de recomendaciones ≠ 3 |

- **Validación de entrada por ruta:** cada handler valida su contrato antes de tocar el store (nota no vacía; campos obligatorios de evento según tipo; body de PATCH).
- **Validación de salida de Bedrock:** descrita en la sección anterior; nunca se persiste ni se presenta salida inválida.
- **Transacción de completar subtarea (`TransactWriteItems`):** un fallo de la transacción distinto de la condición idempotente (p. ej. error de servicio o conflicto) se propaga como error y **no deja estado parcial** (ni el Update del Case ni el Put del Event se aplican). El único "fallo" tratado como éxito es el `ConditionalCheckFailed` por evento ya existente, que se responde de forma idempotente (ver PATCH `/cases/{caseId}`).
- **Logging:** errores a CloudWatch con contexto suficiente para diagnóstico, **sin secretos ni credenciales** (Req 17.3) y sin volcar la nota completa si no es necesario.

## Security and Costs

### IAM de permiso mínimo

La Lambda `api` usa **un único rol** con exactamente:

- `dynamodb:PutItem`, `GetItem`, `Query`, `UpdateItem` **restringido al ARN de la tabla `triage_app`**.
- `bedrock:InvokeModel` **restringido al ARN del modelo configurado** (`BEDROCK_MODEL_ID`).
- `logs:CreateLogGroup`, `CreateLogStream`, `PutLogEvents` para su grupo de logs.

Nada de permisos administrativos (Req 17.2). API Gateway tiene permiso para invocar la Lambda. El frontend solo hace HTTPS a la API, **sin credenciales** (Req 19.3).

### Throttling de la API pública (protección de costo)

Como la API es pública y sin autenticación, se configura **throttling en la stage del API Gateway HTTP API** (límites de *rate* y *burst*) como primera barrera para toda la API. Al superarse, la API responde **429 TOO_MANY_REQUESTS**. Esto limita el abuso, reduce invocaciones innecesarias a Bedrock (menos tokens, menor costo) y se alinea con AWS Budgets como alerta. Es **solo configuración de stage**, sin código adicional; un contador propio por ventana es opcional y se omite en el MVP por simplicidad.

### Servicios AWS

| Servicio | Propósito | Config mínima | Dependencias | Permisos IAM | Riesgos de config | Factores de costo | Prueba mínima | Evitar costos residuales |
|---|---|---|---|---|---|---|---|---|
| DynamoDB | Almacén único (casos, eventos, triaje) | Tabla `triage_app`, On-Demand, PK+SK | — | CRUD sobre ARN de tabla | PK/SK mal diseñados → consultas caras | Por request On-Demand y almacenamiento | PutItem/Query de prueba | Borrar la tabla al terminar |
| Lambda | Monolito `api` | Runtime, handler, memoria baja, timeout ~10s | DynamoDB, Bedrock | ejecución + los de arriba | Timeout corto en llamada Bedrock | Por invocación y GB-s | Invocar con evento de prueba | Borrar función y rol |
| API Gateway HTTP API | Exponer la API | Rutas → Lambda, CORS | Lambda | invoca Lambda | CORS mal configurado bloquea frontend | Por solicitud | `curl` a cada ruta | Borrar la API |
| Bedrock | Triaje y recomendaciones | Modelo habilitado en región | IAM InvokeModel | InvokeModel sobre modelo | Modelo no habilitado en región | Por tokens de entrada/salida | 1 invocación de triaje | No requiere apagado; controlar invocaciones |
| S3 | Hospedar frontend estático | Bucket privado para origen | — | (acceso vía CloudFront OAC) | Bucket público por error | Almacenamiento + requests | Subir y servir index | Vaciar y borrar bucket |
| CloudFront | Distribuir frontend | Distribución con origen S3 (OAC) | S3 | — | Caché sirviendo versión vieja | Transferencia de datos de salida | Abrir URL de distribución | Deshabilitar y borrar distribución |
| CloudWatch Logs | Diagnóstico | Grupo de logs de la Lambda | Lambda | PutLogEvents | Logs con datos sensibles | Ingesta + retención | Ver un log de prueba | Borrar grupo de logs |
| AWS Budgets | Alertas de costo | Presupuesto con alertas | — | — | No es freno automático | Sin costo relevante | Confirmar alertas | Dejar o borrar al final |
| EventBridge *(opcional)* | Revisión programada de estancados (Req 20) | Regla schedule → Lambda | Lambda | invocar Lambda | Fuera de MVP | Por invocación | — | Borrar regla |

- **No se inventan precios.** Factores de costo nombrados: Bedrock por **tokens de entrada/salida**, DynamoDB por **request On-Demand**, CloudFront por **transferencia de datos**, Lambda por **invocaciones y GB-s**.
- **AWS Budgets** configurado con alertas en **USD 10 y USD 25**, entendidas como **alerta, no freno automático** (Req 17.5).
- **Región única** vía `AWS_REGION` (Req 16.1).

### Apagado y limpieza al terminar

Para evitar costos residuales (Req 17.9): borrar el stack/función Lambda y su rol, borrar la tabla DynamoDB, **vaciar y borrar** el bucket S3, **deshabilitar y borrar** la distribución CloudFront, borrar el grupo de logs de CloudWatch, y verificar que no queden distribuciones activas ni logs acumulándose.

## Testing Strategy

Prioridad por plazo: **primero y obligatorio** pruebas unitarias deterministas; las pruebas por propiedades quedan **opcionales**. La infraestructura de PBT **no debe retrasar** la implementación funcional.

### Pruebas unitarias deterministas (camino principal — OBLIGATORIO)
Pruebas por ejemplo/tabla, sin aleatoriedad, con `store` en memoria, reloj `now` inyectado y Bedrock mockeado (Req 13.4). Cubren:
- **Fórmulas de `analyticsModule` (Req 5/6/7/8):** los ejemplos y casos límite indicados en los requisitos:
  - Req 5: 4 casos distintos en 18 min (≥1 ventana), 3 casos en 10 min (0), 5 eventos del mismo caso (0), solo `case_created` (0).
  - Req 6: AAA → 1 bloque/3 subtareas, A-switch-A → 0, A-B → 0.
  - Req 7: open 25 min atrás (estancado), open 5 min (no), resolved 60 min (resuelto).
  - Req 8: `02:30Z` → franja local 21; 3 eventos 21:00–21:59 local → franja 21 count 3.
- **Idempotencia de eventos (Req 4.3):** reenviar el mismo `eventId` → un solo registro.
- **Reutilización de triaje (Req 2.3):** segundo `POST /triage` no invoca Bedrock.
- **Validación de salida de Bedrock (Req 9.2):** exactamente 3 recomendaciones y enum de `priority` válido; en otro caso → 502 sin persistir.
- Contrato de API con cliente HTTP: envoltura `{ data }`/`{ error }` por ruta; códigos 201/200/400/404/429/502.
- Edge cases: nota solo-espacios → 400; `caseId` inexistente → 404; dataset vacío/mínimo → `insufficientData: true`.

### Pruebas por propiedades (OPCIONAL — solo si sobra tiempo)
La sección **Correctness Properties** se conserva como referencia. Implementarlas es **opcional** y nunca debe retrasar lo funcional. Si se implementan:
- Librería de property-based testing del lenguaje objetivo (p. ej. `fast-check` para JS/TS o `hypothesis` para Python). **No implementar PBT desde cero.**
- Cada propiedad (1–8) se implementa con **un único test por propiedad**, mínimo **100 iteraciones**.
- Etiqueta por test: `Feature: triaje-analitica-operativa, Property {n}: {texto}`.
- Mismo arnés que las unitarias: `analyticsModule` sin AWS, `store` en memoria, `now` inyectado, Bedrock mockeado.

### Prueba manual end-to-end
Recorrido completo (crear → triaje → detalle → completar subtareas → cambiar de caso → analítica → recomendaciones → estancados) contra la URL de CloudFront, antes de la demo.

### Smoke (infra)
Verificación manual: URL de CloudFront accesible, Budgets configurados, modelo Bedrock habilitado en la región.

### Propiedades candidatas opcionales (mejora, no obligatorio dado el plazo)
- "El total de `subtasksInBlocks` nunca supera el número de eventos `subtask_completed`" (ya incluida en Property 5).
- "Convertir UTC→Bogota y agrupar por hora es idempotente" (ya incluida en Property 7).

## Technical Decisions and Known Limitations

- **Monolito Lambda ligero:** una sola función con módulos internos. Acoplamiento en el artefacto de despliegue **aceptado** a cambio de menos IAM, despliegues y fallos de integración.
- **Tabla única DynamoDB:** menos flexible para accesos no previstos, pero suficiente; el `userId` fijo hace que siempre se conozca la PK. Sin GSI en el MVP.
- **Sin autenticación:** `userId` fijo `demo-user-001` (Req 15).
- **`pause_detected` descartado:** no se infiere inactividad ni pausas (Req 14).
- **EventBridge / SES fuera del MVP:** el seguimiento de estancados es bajo demanda (Req 7/20); EventBridge queda como opcional.
- **Zona de visualización:** `America/Bogota` (UTC-5), aplicada solo al gráfico horario; almacenamiento siempre en UTC.
- **Honestidad de datos:** el Índice de Enfoque se expresa por conteo de subtareas consecutivas, nunca por minutos inferidos (Req 6).
- **`subtask_completed` lo emite el backend en el PATCH** para garantizar atomicidad lógica evento+estado; el frontend solo emite `context_switch`.
- La transición de subtarea a completada y su evento `subtask_completed` se escriben con `TransactWriteItems` (atomicidad todo-o-nada), eliminando el estado inconsistente de subtarea completada sin evento. Contrapartida: una transacción cuesta un poco más y exige que ambos ítems estén en la misma tabla (lo están).
- **Stack de frontend PENDIENTE de confirmar (Req 16.4):** valor provisional propuesto **HTML + JS vanilla** por simplicidad y cero build, servido en S3/CloudFront. Si el equipo prefiere un framework liviano, es una configuración a decidir al inicio **sin bloquear** el resto del diseño; los contratos de API no cambian según el stack elegido.
- **Modelo Bedrock y región:** configurables por variables de entorno; su habilitación es la primera comprobación de P2 y no bloquea el diseño.
