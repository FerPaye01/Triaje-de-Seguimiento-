# Requirements Document

## Introduction

Sistema de Triaje y Analítica Operativa para el Hackathon Código Facilito AWS (diciembre 2026). Aplicación web que permite registrar casos con notas operativas, aplicar triaje con IA (prioridad, subtareas, borrador de actualización al cliente), actualizar el trabajo, registrar eventos de actividad pasivos, calcular indicadores operativos y generar recomendaciones de jornada bajo demanda.

**Restricción rectora:** el equipo son 4 principiantes en AWS con ~1.5 días efectivos (cierre lunes 14 dic 2026, 23:59 UTC-6) y USD 100 en créditos a controlar. La prioridad ABSOLUTA es una solución pequeña funcional de extremo a extremo por encima de una completa sin terminar. NO se diseña para escalabilidad hipotética (demo con pocos usuarios y pocos casos).

Este documento distingue siempre tres categorías de dato y no las mezcla:
- **(a) Eventos registrados**: hechos que el backend registra a partir de las acciones del usuario (crear caso, completar subtarea, abrir otro caso) y persiste sin interpretación.
- **(b) Indicadores calculados**: métricas derivadas de los eventos mediante fórmulas verificables.
- **(c) Recomendaciones/interpretaciones de IA**: texto generado por Bedrock; se marca como sugerencia, nunca como hecho.

**Convención de lenguaje:** todo artefacto de código, UI, identificadores, nombres de campo y mensajes va en inglés. Este documento de requisitos va en español neutro profesional.

**Marcado de alcance:** cada requisito se marca como `[MVP]` (obligatorio para la demo) u `[OPCIONAL]` (mejora fuera del MVP).

**Trazabilidad de cambios:** los criterios modificados después de la versión inicial conservan el texto original en un bloque "Reemplazado" con la decisión que lo motivó. Decisiones: `docs/decisions/ADR-001-eventos-generados-por-backend.md` (eventos generados solo por el backend, etapa 2 de endurecimiento) y el resumen al final de este documento.

---

## Glossary

- **System**: la aplicación completa de Triaje y Analítica Operativa.
- **Frontend**: la interfaz web estática (SPA, React + Vite). Consumidor de la API. Informa al backend qué caso abre el usuario (foco); **no escribe eventos de actividad**.
  > Reemplazado (ADR-001): "Productor de eventos de actividad y consumidor de la API."
- **API**: la API HTTP (API Gateway HTTP API) que expone las operaciones del backend.
- **Case_Service**: lógica backend (`casesModule`) responsable de crear, consultar y actualizar casos y subtareas. Genera `case_created` y `subtask_completed`.
- **Triage_Service**: lógica backend (`triageModule`) que invoca Bedrock para producir y persistir el resultado de triaje.
- **Recommendation_Service**: lógica backend (`recommendationModule`) que invoca Bedrock para producir recomendaciones de jornada a partir de un resumen numérico.
- **Focus_Service**: lógica backend (`focusModule`) que recibe el foco del usuario (`POST /cases/{caseId}/focus`), mantiene el Active_Case y genera `context_switch` cuando este cambia.
- **Event_Service**: *retirado.* Validaba y persistía eventos enviados por clientes (`POST /events`). Sus responsabilidades pasaron a Case_Service y Focus_Service (ADR-001).
- **Analytics_Service**: lógica backend (`analyticsModule`) que calcula indicadores y datos del gráfico bajo demanda a partir de eventos y casos (módulo de Persona 3).
- **Data_Store**: tabla DynamoDB en modo On-Demand donde se persisten casos, subtareas, eventos, el estado de foco y resultados de IA.
- **Bedrock**: Amazon Bedrock, servicio de modelo de IA invocado bajo demanda.
- **Case**: unidad de trabajo con nota operativa, prioridad, estado y subtareas.
- **Subtask**: ítem de trabajo derivado del triaje, asociado a un Case.
- **Activity_Event**: hecho registrado del tipo `case_created`, `context_switch` o `subtask_completed`. **Los tres los genera el backend**: `case_created` al persistir un caso, `subtask_completed` al completar una subtarea y `context_switch` cuando cambia el Active_Case.
  > Reemplazado (ADR-001): "`case_created` lo produce el Backend al persistir un caso; `context_switch` y `subtask_completed` los produce el Frontend al ocurrir la acción."
- **Active_Case**: caso activo del usuario según el backend (estado de foco). Lo fijan la creación de un caso y el foco sobre un caso distinto.
- **Triage_Result**: salida persistida del triaje (prioridad, subtareas, borrador).
- **Analytics_Indicators**: los tres indicadores calculados, los datos del gráfico por franja horaria y el bloque aditivo `bottlenecks` (presión operativa).
- **Numeric_Summary**: resumen numérico de eventos e indicadores que alimenta a Recommendation_Service (no incluye texto libre).
- **Stalled_Case**: Case abierto cuyo `updatedAt` supera el umbral de minutos configurado, calculado bajo demanda.
- **Demo_User_Id**: identificador de usuario fijo de demostración, valor `demo-user-001` (ver Requisito 15).
- **Display_Timezone**: zona de visualización para agrupaciones horarias y para delimitar la jornada. Se resuelve por usuario; mientras no haya preferencia de usuario se usa la zona por defecto `DEFAULT_TIME_ZONE` (por defecto `America/Bogota`, UTC-5). La respuesta de analítica informa la zona aplicada en `displayTimezone`.
- **Jornada**: día local del usuario en Display_Timezone, intervalo `[00:00, 24:00)`. Delimita los eventos que usan los Requisitos 5, 6 y 8.
- **ISO 8601 UTC**: formato de fecha-hora de almacenamiento, p.ej. `2026-12-13T14:05:00Z` (se admiten milisegundos).

---

## Requirements

### Requirement 1: Crear y persistir un caso `[MVP]`

**User Story:** Como operador, quiero registrar un caso con una nota operativa, para dar seguimiento al trabajo.

#### Acceptance Criteria

1. WHEN el Frontend envía una solicitud de creación de caso con una nota operativa no vacía, THE Case_Service SHALL persistir un Case en el Data_Store con `caseId`, `userId`, `note`, `status` igual a `open`, `createdAt` y `updatedAt` en ISO 8601 UTC.
2. WHEN se crea un Case, THE Case_Service SHALL generar un `caseId` único. WHERE la solicitud incluye la cabecera `Idempotency-Key`, THE Case_Service SHALL derivar el `caseId` de esa clave de modo que repetir la misma solicitud devuelva el mismo caso sin duplicarlo, y responder 409 si la clave se reutiliza con otra nota.
3. IF la nota operativa está vacía, ausente o supera 4000 caracteres, THEN THE API SHALL responder con un error de validación con código HTTP 400 y un cuerpo de error (ver Requisito 11).
4. WHEN un Case se persiste correctamente, THE API SHALL responder con código HTTP 201 y el objeto Case creado.
5. WHEN un Case se persiste, THE Case_Service SHALL fijarlo como Active_Case del usuario en la misma operación atómica, sin registrar `context_switch` (ver Requisito 4).

### Requirement 2: Triaje con Bedrock y reutilización de resultado `[MVP]`

**User Story:** Como operador, quiero que un caso reciba prioridad, subtareas y un borrador de actualización al cliente, para actuar sin redactar desde cero.

#### Acceptance Criteria

1. WHEN el Frontend solicita el triaje de un Case que aún no tiene Triage_Result, THE Triage_Service SHALL invocar Bedrock y producir un Triage_Result con `priority` (uno de `High`, `Medium`, `Low`), una lista de `subtasks` y un `customerUpdateDraft`.
2. WHEN un Triage_Result se genera, THE Triage_Service SHALL persistirlo en el Data_Store asociado al `caseId` solo si el Case todavía no tiene uno; si dos triajes concurren, se conserva el primero y ambos responden con él.
3. WHEN el Frontend solicita el triaje de un Case que ya tiene un Triage_Result persistido, THE Triage_Service SHALL devolver el Triage_Result existente sin invocar Bedrock.
4. IF la salida de Bedrock no cumple el formato esperado de Triage_Result, THEN THE Triage_Service SHALL registrar el error en logs y responder con un error de IA (ver Requisito 11) sin persistir un resultado inválido.
5. WHEN se crea un Case (Requisito 1), THE Case_Service SHALL registrar un Activity_Event de tipo `case_created` en la misma operación atómica que el Case (ver Requisito 4).

### Requirement 3: Consultar y actualizar caso y subtareas `[MVP]`

**User Story:** Como operador, quiero consultar un caso y actualizar sus subtareas y estado, para reflejar el avance real.

#### Acceptance Criteria

1. WHEN el Frontend solicita un Case por `caseId`, THE Case_Service SHALL devolver el Case con sus Subtasks, estado y Triage_Result si existe.
2. WHEN el Frontend marca una Subtask como completada, THE Case_Service SHALL actualizar el estado de la Subtask y actualizar `updatedAt` del Case en ISO 8601 UTC.
3. WHEN el Frontend cambia el `status` de un Case a `resolved` (o lo reabre con `open`), THE Case_Service SHALL persistir el nuevo estado y actualizar `updatedAt`.
4. IF se solicita un `caseId` inexistente, THEN THE API SHALL responder con código HTTP 404 y un cuerpo de error.
5. WHEN una Subtask se marca como completada, THE Case_Service SHALL registrar el Activity_Event `subtask_completed` en la misma operación atómica que la Subtask, con `eventId` determinista; repetir la operación SHALL responder éxito sin un segundo evento.
   > Reemplazado (ADR-001; la emisión por el backend ya regía desde el diseño): "WHEN una Subtask se marca como completada, THE Frontend SHALL emitir un Activity_Event de tipo `subtask_completed` (ver Requisito 4)."

### Requirement 4: Registro de eventos de actividad pasivos `[MVP]`

**User Story:** Como Persona 3, quiero registrar eventos de actividad de forma pasiva, para calcular indicadores operativos a partir de hechos reales.

#### Acceptance Criteria

1. THE System SHALL registrar Activity_Events de los tipos `case_created`, `context_switch` y `subtask_completed`, generados exclusivamente por el backend: Case_Service genera `case_created` y `subtask_completed`; Focus_Service genera `context_switch`. THE API SHALL NOT ofrecer ninguna ruta para que un cliente escriba eventos.
   > Reemplazado (ADR-001): "THE Event_Service SHALL aceptar y persistir Activity_Events de los tipos `case_created`, `context_switch` y `subtask_completed`. THE Backend (Case_Service) SHALL emitir `case_created` al persistir un caso; THE Frontend SHALL emitir `context_switch` y `subtask_completed` al ocurrir la acción."
2. WHEN el Frontend informa que el usuario abrió un Case (`POST /cases/{caseId}/focus`), THE Focus_Service SHALL registrar un `context_switch` hacia ese Case solo si es distinto del Active_Case, y fijarlo como Active_Case en la misma operación atómica. IF el Case ya es el Active_Case, THEN THE Focus_Service SHALL responder éxito sin escribir nada.
   > Reemplazado (ADR-001): "WHEN el Frontend emite un Activity_Event, THE Event_Service SHALL validar que contenga los campos obligatorios `eventId`, `eventType`, `userId`, `occurredAt` (ISO 8601 UTC) y, cuando aplique al tipo, `caseId` (ver Requisito 10 para obligatoriedad por tipo)."
3. THE System SHALL evitar eventos duplicados: `case_created` y `subtask_completed` usan `eventId` determinista; `context_switch` se registra una sola vez por cambio de Active_Case aunque la solicitud se repita o llegue desde varias pestañas.
   > Reemplazado (ADR-001): "IF un Activity_Event llega con un `eventId` ya persistido, THEN THE Event_Service SHALL descartar la escritura duplicada y responder como éxito idempotente sin crear un segundo registro."
4. IF la solicitud de foco tiene un `caseId` con formato inválido, un `sessionId` inválido o un cuerpo inválido, THEN THE API SHALL responder 400 con el campo inválido; IF el Case no existe, THEN 404.
   > Reemplazado (ADR-001): "IF un Activity_Event no cumple las reglas de validación de su tipo, THEN THE Event_Service SHALL responder con código HTTP 400 y un cuerpo de error indicando el campo inválido."
5. WHEN se registra un Activity_Event, THE System SHALL fijar `occurredAt` con la hora del servidor en ISO 8601 UTC. Para `context_switch`, `occurredAt` SHALL ser estrictamente posterior al `context_switch` anterior del mismo usuario, aunque el reloj de la instancia vaya atrasado.
   > Reemplazado (ADR-001): "WHEN un Activity_Event se persiste, THE Event_Service SHALL almacenar `occurredAt` en ISO 8601 UTC y conservar el valor exacto recibido del Frontend." Motivo: con hora del cliente se podían falsear la jornada y los indicadores.

### Requirement 5: Indicador Dispersión por Cambios de Contexto `[MVP]`

**User Story:** Como Persona 3, quiero medir episodios de dispersión basados en cambios de contexto, para señalar dispersión de la jornada.

**Definición (indicador calculado, categoría b):**
- **Fórmula:** se detecta un episodio de dispersión cuando el operador toca **más de 3 casos DISTINTOS** (`caseId` únicos) mediante eventos `context_switch` dentro de una **ventana de 20 minutos**. Hay una ventana por cada instante de inicio distinto (`occurredAt` único de un `context_switch`) y la pertenencia es `[inicio, inicio + 20 min]`. El indicador es el **conteo de ventanas con dispersión** basadas únicamente en `context_switch`.
- **Eventos requeridos:** únicamente `context_switch` (aporta el `caseId` de destino al conteo de casos distintos). `case_created` NO cuenta como cambio de contexto.
- **Alcance:** eventos de la Jornada.
- **Zona horaria:** las ventanas se calculan sobre instantes UTC; la zona solo delimita la Jornada.

#### Acceptance Criteria

1. WHEN el Frontend solicita Analytics_Indicators, THE Analytics_Service SHALL calcular el número de ventanas de 20 minutos en las que aparecen más de 3 `caseId` distintos entre los eventos `context_switch` de la Jornada del `userId`.
2. THE Analytics_Service SHALL excluir los eventos `case_created` del cálculo de este indicador.
3. THE Analytics_Service SHALL reportar el indicador Dispersión por Cambios de Contexto como un conteo entero no negativo.
4. IF no existe ningún evento `context_switch` en la Jornada, THEN THE Analytics_Service SHALL reportar el indicador con valor 0 y `insufficientData` igual a `true`. Con uno o más `context_switch`, `insufficientData` es `false` y el valor 0 es un resultado válido.
   > Reemplazado (decisión E7, contrato de analítica congelado): "IF no existen eventos `context_switch` suficientes para cubrir una ventana, THEN THE Analytics_Service SHALL reportar el indicador con valor 0 y marcar el indicador como `insufficientData` igual a `true`."

**Ejemplos de prueba:**
- 4 casos distintos tocados mediante `context_switch` en 18 min → al menos 1 ventana con dispersión (indicador ≥ 1).
- 3 casos distintos con `context_switch` en 10 min → sin dispersión (indicador 0).
- 5 eventos `context_switch` del mismo `caseId` en 5 min → sin dispersión (1 caso distinto). Con la arquitectura actual esta secuencia no se produce: re-enfocar el Active_Case no genera eventos.
- 4 eventos `case_created` de casos distintos en 10 min y ningún `context_switch` → sin dispersión (indicador 0; `case_created` no cuenta).

### Requirement 6: Indicador Índice de Enfoque `[MVP]`

**User Story:** Como Persona 3, quiero medir períodos de enfoque, para mostrar trabajo concentrado sin inventar duración real.

**Definición (indicador calculado, categoría b):**
- **Orden temporal:** los eventos se ordenan en orden ascendente por `occurredAt`, con desempate por `eventId`.
- **Fórmula:** un **bloque de enfoque** es una secuencia de 2 o más eventos `subtask_completed` consecutivos del **mismo `caseId`** sin un evento `context_switch` intermedio, evaluados en el orden temporal anterior. El Índice de Enfoque es el **conteo de bloques de enfoque** y el **número total de `subtask_completed` dentro de bloques**.
- **Eventos requeridos:** `subtask_completed` y `context_switch` de la Jornada.
- **HONESTIDAD DE DATOS:** NO se reporta "duración de enfoque en minutos" salvo que existan timestamps suficientes y una definición defendible. El indicador se expresa por conteo de subtareas consecutivas, no por tiempo inferido.

#### Acceptance Criteria

1. THE Analytics_Service SHALL ordenar los eventos en orden ascendente por `occurredAt`, con desempate por `eventId`, antes de calcular bloques de enfoque.
2. WHEN el Frontend solicita Analytics_Indicators, THE Analytics_Service SHALL calcular el número de bloques de enfoque y el total de `subtask_completed` contenidos en bloques, según la definición anterior.
3. THE Analytics_Service SHALL reportar el Índice de Enfoque sin inferir duración en minutos cuando no existan timestamps suficientes para una medida defendible.
4. IF no existen al menos dos eventos `subtask_completed` consecutivos del mismo `caseId` sin un `context_switch` intermedio, THEN THE Analytics_Service SHALL reportar 0 bloques de enfoque.

**Ejemplos de prueba:**
- `subtask_completed`(A), `subtask_completed`(A), `subtask_completed`(A) → 1 bloque, 3 subtareas.
- `subtask_completed`(A), `context_switch`(B), `subtask_completed`(A) → 0 bloques (interrupción rompe la secuencia).
- `subtask_completed`(A), `subtask_completed`(B) → 0 bloques (distinto `caseId`).

### Requirement 7: Indicador Casos Resueltos vs Estancados y casos estancados bajo demanda `[MVP]`

**User Story:** Como Persona 3, quiero ver casos resueltos frente a estancados, para detectar trabajo detenido sin infraestructura programada.

**Definición (indicador calculado, categoría b):**
- **Resueltos:** todos los Cases con `status` igual a `resolved`, de todo el historial (no solo de la Jornada). Decisión confirmada en la etapa 1 de endurecimiento; la interfaz lo indica en la definición del indicador.
- **Stalled_Case:** Case con `status` igual a `open` cuyo `updatedAt` es anterior a `(ahora - umbral)`.
- **Umbral:** 20 minutos por defecto, configurable vía variable de entorno (ver Requisito 16).
- **Cálculo:** BAJO DEMANDA al consultar el tablero; sin EventBridge Scheduler en el MVP (mejora opcional en Requisito 20).

#### Acceptance Criteria

1. WHEN el Frontend solicita Analytics_Indicators, THE Analytics_Service SHALL contar los Cases con `status` igual a `resolved` como resueltos.
2. WHEN el Frontend solicita Analytics_Indicators, THE Analytics_Service SHALL contar como Stalled_Case cada Case con `status` igual a `open` cuyo `updatedAt` sea anterior al instante actual menos el umbral configurado.
3. THE Analytics_Service SHALL exponer el umbral de minutos aplicado en la respuesta de Analytics_Indicators.
4. WHILE el cálculo de casos estancados se realiza bajo demanda, THE System SHALL operar sin EventBridge Scheduler ni Lambda revisora.

**Ejemplos de prueba (umbral = 20 min):**
- Case `open`, `updatedAt` hace 25 min → estancado.
- Case `open`, `updatedAt` hace 5 min → no estancado.
- Case `resolved`, `updatedAt` hace 60 min → resuelto, no estancado.

### Requirement 8: Gráfico por franja horaria `[MVP]`

**User Story:** Como Persona 3, quiero un gráfico de actividad por franja horaria, para visualizar la distribución de eventos en el día.

**Definición (indicador calculado, categoría b):**
- **Fórmula:** conteo de Activity_Events de la Jornada agrupados por hora local.
- **Zona horaria:** las horas se calculan convirtiendo `occurredAt` (UTC) a Display_Timezone de forma consistente.

#### Acceptance Criteria

1. WHEN el Frontend solicita Analytics_Indicators, THE Analytics_Service SHALL agrupar los Activity_Events de la Jornada del `userId` por hora local en Display_Timezone y devolver el conteo por cada franja horaria con actividad.
2. THE Analytics_Service SHALL representar cada franja horaria con su hora local de inicio (0–23) y el conteo de eventos de esa franja.
3. THE Analytics_Service SHALL aplicar la misma conversión de zona horaria (UTC a Display_Timezone) en todos los cálculos que agrupen por hora local o delimiten la Jornada.

**Ejemplos de prueba:**
- Evento `occurredAt` `2026-12-13T02:30:00Z` → hora local `2026-12-12T21:30` en America/Bogota (UTC-5) → franja local 21.
- 3 eventos entre `21:00` y `21:59` local → franja 21 con conteo 3.

### Requirement 9: Tres recomendaciones de jornada bajo demanda `[MVP]`

**User Story:** Como operador, quiero recibir exactamente tres recomendaciones de jornada, para ajustar mi forma de trabajar.

**Categoría:** interpretación de IA (categoría c). Se presentan como sugerencias, no como hechos.

#### Acceptance Criteria

1. WHEN el Frontend solicita recomendaciones, THE Recommendation_Service SHALL construir un Numeric_Summary a partir de los Analytics_Indicators y los Cases abiertos, sin incluir texto libre del operador.
2. WHEN se dispone del Numeric_Summary, THE Recommendation_Service SHALL invocar Bedrock y devolver exactamente 3 recomendaciones accionables.
3. IF la salida de Bedrock no contiene exactamente 3 recomendaciones o no cumple el formato esperado, THEN THE Recommendation_Service SHALL registrar el error en logs y responder con un error de IA (ver Requisito 11) sin presentar datos inválidos como válidos.
4. THE Frontend SHALL mostrar las recomendaciones etiquetadas como sugerencias generadas por IA, diferenciadas visualmente de los indicadores calculados, con el texto completo devuelto por el backend.

### Requirement 10: Contrato de eventos de Persona 3 `[MVP]`

**User Story:** Como Persona 3, quiero un contrato de eventos preciso y compartido, para que frontend y backend produzcan y consuman datos consistentes.

**Representación de identidad y tiempo:**
- `userId`: Demo_User_Id fijo en la demo (ver Requisito 15). Lo fija el backend; nunca se toma del cliente.
- `sessionId`: opcional; identifica una sesión de trabajo del frontend. El Frontend lo envía en el cuerpo de `POST /cases/{caseId}/focus` y el backend lo guarda en el `context_switch`.
- `caseId`: identifica el Case afectado.
- `occurredAt`: ISO 8601 UTC con la hora del servidor; la visualización usa Display_Timezone.
- `eventId`: identificador generado por el backend.

**Campos por tipo de evento:**

| eventType | caseId | occurredAt | eventId | userId | sessionId | Generado por |
|---|---|---|---|---|---|---|
| `case_created` | obligatorio | servidor | `evt-<caseId>-created` | obligatorio | opcional | Case_Service al persistir un caso |
| `context_switch` | obligatorio (caso destino) | servidor, creciente por usuario | `evt-switch-<uuid>` | obligatorio | opcional | Focus_Service cuando cambia el Active_Case |
| `subtask_completed` | obligatorio | servidor | `evt-<caseId>-<subtaskId>` | obligatorio | opcional | Case_Service al completar la subtarea |

> Reemplazado (ADR-001): la columna "Emitido por" asignaba `context_switch` y `subtask_completed` al Frontend ("Frontend al cambiar de caso activo", "Frontend al completar subtarea").

#### Acceptance Criteria

1. THE System SHALL registrar en todo Activity_Event `eventId`, `eventType`, `userId`, `caseId` y `occurredAt`, todos generados por el backend.
   > Reemplazado (ADR-001): "THE Event_Service SHALL exigir `eventId`, `eventType`, `userId` y `occurredAt` en todo Activity_Event, y `caseId` en los tipos `case_created`, `context_switch` y `subtask_completed`."
2. WHERE la solicitud de foco incluye `sessionId`, THE Focus_Service SHALL persistirlo en el `context_switch`.
   > Reemplazado (ADR-001): "WHERE un Activity_Event incluye `sessionId`, THE Event_Service SHALL persistirlo junto al evento."
3. THE Frontend SHALL informar el foco cada vez que el usuario abre un Case, en el orden en que lo hace, y SHALL NOT generar `eventId` ni `occurredAt`.
   > Reemplazado (ADR-001): "THE Frontend SHALL generar `eventId` idempotente y `occurredAt` en ISO 8601 UTC al momento de la acción del usuario para los eventos `context_switch` y `subtask_completed`."
4. WHEN el Backend (Case_Service) persiste un Case, THE Backend SHALL generar el Activity_Event `case_created` con `eventId` idempotente y `occurredAt` en ISO 8601 UTC.
5. THE backend SHALL generar, validar, de-duplicar y persistir los eventos; el Frontend SHALL limitarse a informar acciones y no realizar agregación en modo real.
   > Reemplazado (ADR-001): "THE Event_Service SHALL procesar validación, de-duplicación y persistencia; el emisor (Frontend o Backend según el tipo) SHALL emitir el evento y no realizar agregación."

**Ejemplo JSON de Activity_Event (`subtask_completed`, generado en el PATCH):**
```json
{
  "eventId": "evt-case-0a12-st-1",
  "eventType": "subtask_completed",
  "userId": "demo-user-001",
  "caseId": "case-0a12",
  "sessionId": null,
  "occurredAt": "2026-12-13T20:15:30.000Z"
}
```

**Ejemplo de solicitud de foco inválida y respuesta de error:**
```json
POST /cases/case-0a12/focus   { "sessionId": "sesión inválida #1" }
```
```json
{ "error": { "code": "VALIDATION_ERROR", "message": "sessionId has an invalid format", "field": "sessionId" } }
```
> Reemplazado (ADR-001): el ejemplo inválido era un `context_switch` enviado a `POST /events` sin `caseId`.

### Requirement 11: Contratos de integración compartidos y manejo de errores `[MVP]`

**User Story:** Como equipo, quiero contratos de datos y errores compartidos y consistentes, para integrar módulos sin ambigüedad.

**Productor/consumidor de cada contrato:**

| Contrato | Productor | Consumidor |
|---|---|---|
| Case | Case_Service (P1) | Frontend (P4), Analytics_Service (P3) |
| Subtask | Triage_Service (P2) crea; Case_Service (P1) actualiza | Frontend (P4) |
| Activity_Event (`case_created`, `subtask_completed`) | Case_Service (P1) | Analytics_Service (P3) |
| Activity_Event (`context_switch`) | Focus_Service, a partir del foco informado por el Frontend (P4) | Analytics_Service (P3) |
| Triage_Result | Triage_Service (P2) | Frontend (P4), Case_Service (P1) |
| Analytics_Indicators | Analytics_Service (P3) | Frontend (P4) |
| Numeric_Summary | Analytics_Service (P3) | Recommendation_Service (P2) |
| API Response / API Error | cada servicio backend | Frontend (P4) |

> Reemplazado (ADR-001): "Activity_Event (`case_created`) — Backend / Case_Service (P1) → Event_Service (P3), Analytics_Service (P3)" y "Activity_Event (`context_switch`, `subtask_completed`) — Frontend (P4) → Event_Service (P3), Analytics_Service (P3)".

#### Acceptance Criteria

1. THE API SHALL devolver respuestas con una envoltura consistente que incluya los datos en caso de éxito y un objeto `error` con `code`, `message` y `field` opcional en caso de fallo.
2. THE System SHALL usar los mismos nombres de campo y tipos para cada contrato en todos los módulos que lo producen o consumen.
3. IF ocurre un error de validación, de recurso no encontrado, de conflicto, de tamaño o de IA, THEN THE API SHALL responder con el código HTTP correspondiente (400, 404, 409, 413, 502 para fallo de IA) y el objeto `error`. Los errores internos responden 500 con mensaje genérico. El 429 de throttling lo genera API Gateway, sin la envoltura `error`.
4. THE System SHALL identificar en la documentación de contratos el productor y el consumidor de cada dato listado arriba.

**Ejemplo de envoltura de éxito y de error:**
```json
{ "data": { "caseId": "case-0a12", "status": "open" } }
```
```json
{ "error": { "code": "NOT_FOUND", "message": "case not found" } }
```

### Requirement 12: Contrato de salida de Persona 3 hacia los demás módulos `[MVP]`

**User Story:** Como Persona 3, quiero entregar salidas con forma acordada a P1, P2 y P4, para que cada módulo consuma mis datos sin reinterpretarlos.

#### Acceptance Criteria

1. THE Analytics_Service SHALL exponer hacia el Frontend (P4) un objeto Analytics_Indicators con los tres indicadores calculados, los datos del gráfico por franja horaria, el bloque aditivo `bottlenecks` y `displayTimezone`.
2. THE Analytics_Service SHALL exponer hacia Recommendation_Service (P2) un Numeric_Summary compuesto solo por valores numéricos de indicadores y conteos de casos.
3. THE Analytics_Service SHALL consumir del Data_Store los Cases (con `updatedAt`/`status`) y los Activity_Events persistidos.
   > Reemplazado (ADR-001): "…y de Event_Service (P3) los Activity_Events persistidos."
4. THE Analytics_Indicators SHALL marcar cada indicador con `insufficientData` cuando los eventos disponibles no basten para un cálculo defendible.

**Ejemplo JSON de Analytics_Indicators (hacia P4; `bottlenecks` omitido, ver `docs/data-contracts.md`):**
```json
{
  "contextSwitches": { "value": 2, "insufficientData": false },
  "focusIndex": { "focusBlocks": 1, "subtasksInBlocks": 3, "insufficientData": false },
  "resolvedVsStalled": { "resolved": 4, "stalled": 2, "thresholdMinutes": 20 },
  "hourlyChart": [ { "hourLocal": 21, "count": 3 }, { "hourLocal": 22, "count": 1 } ],
  "displayTimezone": "America/Bogota"
}
```

**Ejemplo JSON de Numeric_Summary (hacia P2):**
```json
{
  "contextSwitches": 2,
  "focusBlocks": 1,
  "subtasksInBlocks": 3,
  "resolved": 4,
  "stalled": 2,
  "openCases": 6,
  "thresholdMinutes": 20
}
```

### Requirement 13: Dependencias y trabajo paralelo de Persona 3 `[MVP]`

**User Story:** Como Persona 3, quiero saber qué recibo, qué acuerdo y qué puedo desarrollar sola, para avanzar sin bloquear al equipo.

#### Acceptance Criteria

1. THE Analytics_Service SHALL depender de Case_Service (P1) para los Cases y de los Activity_Events que generan Case_Service y Focus_Service.
   > Reemplazado (ADR-001): "…y de Event_Service para los Activity_Events persistidos."
2. THE Analytics_Service SHALL acordar con Recommendation_Service (P2) la forma del Numeric_Summary antes de que P2 implemente las recomendaciones.
3. THE Analytics_Service SHALL acordar con el Frontend (P4) cuándo informa el Frontend el foco de un caso, según el Requisito 10.
   > Reemplazado (ADR-001): "…cuándo y cómo se emiten los Activity_Events según el contrato del Requisito 10."
4. WHERE las dependencias de P1 y P4 no están listas, THE Analytics_Service SHALL desarrollarse y probarse con datos simulados que cumplan los contratos (cálculos puros sobre eventos y casos de prueba).

### Requirement 14: Funcionalidad descartada — `pause_detected` `[DESCARTADO]`

**User Story:** Como equipo, quiero dejar registrado que `pause_detected` queda fuera de esta entrega, para no inferir pausas ni inactividad que no están respaldadas por eventos registrados.

#### Acceptance Criteria

1. THE System SHALL excluir `pause_detected` del alcance del MVP y SHALL NOT detectar inactividad ni pausas.
2. THE System SHALL limitar los tipos de Activity_Event del MVP a `case_created`, `context_switch` y `subtask_completed`.
3. THE Analytics_Service SHALL NOT inferir minutos de enfoque, productividad ni pausas que no estén respaldados por eventos registrados.

### Requirement 15: Identidad de usuario para la demo `[MVP]`

**User Story:** Como equipo, quiero una identidad de usuario fija, para ahorrar tiempo sin bloquear la telemetría.

**Decisión tomada:** NO se implementa autenticación. El sistema usa un Demo_User_Id fijo con valor `demo-user-001`.

**Consecuencia:** todos los casos, eventos y cambios de contexto pertenecen a esa identidad compartida; dos personas que usen la demo a la vez comparten el Active_Case y los indicadores. **La API no es apta para publicación pública** hasta añadir autenticación y autorización por usuario (ver `docs/identity.md`).

#### Acceptance Criteria

1. THE System SHALL usar el Demo_User_Id fijo con valor `demo-user-001` en lugar de autenticación de usuarios.
2. THE System SHALL asignar `userId` igual a `demo-user-001` en todo Case, Activity_Event y estado de foco de la demo, tomándolo de la configuración del backend y nunca de la solicitud.

### Requirement 16: Parámetros de infraestructura y umbrales `[MVP]`

**User Story:** Como equipo, quiero parámetros de configuración explícitos, para no asumirlos en el código de forma inconsistente.

#### Acceptance Criteria

1. THE System SHALL operar en una sola región AWS configurable vía la variable `AWS_REGION` (no hardcodear).
2. THE System SHALL depender de un modelo Bedrock explícito configurable vía variable de configuración (no hardcodear); la disponibilidad/habilitación del modelo es la PRIMERA comprobación técnica de Persona 2 y NO bloquea el diseño (ver Requisito 17).
3. THE Analytics_Service SHALL usar un umbral de minutos para Stalled_Case con valor por defecto 20, configurable vía variable de entorno.
4. THE Frontend SHALL construirse con React 19, Vite 8 y Tailwind CSS 4.
   > Reemplazado (stack confirmado): "…con un framework acordado por el equipo (stack PENDIENTE de confirmar)."
5. THE Frontend SHALL validar su configuración de API al construir: el build de producción exige modo `real` con URL https; el modo demo con datos simulados solo se obtiene con un build demo explícito; ninguna configuración incompleta degrada al modo demo en silencio.

### Requirement 17: Riesgos y consideraciones no funcionales `[MVP]`

**User Story:** Como equipo, quiero registrar riesgos y requisitos no funcionales, para proteger la demo, el costo y la seguridad.

#### Acceptance Criteria

1. THE System SHALL registrar como riesgo que el acceso al modelo Bedrock no está garantizado y puede requerir habilitación de modelo en la región; THE Triage_Service y Recommendation_Service SHALL degradar con un error de IA claro (Requisito 11) si el modelo no está disponible.
2. THE System SHALL usar roles IAM de permiso mínimo y SHALL NOT conceder permisos administrativos generales. El rol SHALL incluir cada acción de DynamoDB que use el backend, incluidas las de transacciones.
3. THE System SHALL evitar secretos y credenciales en el repositorio y en el Frontend.
4. THE System SHALL persistir datos en DynamoDB en modo On-Demand y SHALL NOT introducir Kubernetes, contenedores, bases de datos adicionales ni microservicios independientes.
5. THE System SHALL configurar alertas de AWS Budgets en USD 10 y USD 25 entendidas como ALERTA, no como freno automático del gasto. *Estado: pendiente; el template no crea Budgets (ver `docs/aws-audit.md`).*
6. THE System SHALL evitar eventos duplicados según el Requisito 4.3.
   > Reemplazado (ADR-001): "THE Event_Service SHALL de-duplicar eventos por `eventId` idempotente (Requisito 4.3)."
7. THE Triage_Service y Recommendation_Service SHALL validar el formato de la salida de Bedrock y manejar respuestas inesperadas o incompletas sin presentarlas como válidas.
8. THE System SHALL representar y almacenar fechas en ISO 8601 UTC y aplicar Display_Timezone de forma consistente en toda visualización por hora local.
9. THE System SHALL documentar los recursos AWS creados y evitar dejar recursos de prueba ejecutándose sin necesidad para contener costos residuales.

### Requirement 18: Justificación de servicios AWS `[MVP]`

**User Story:** Como equipo, quiero una justificación mínima de cada servicio AWS, para no agregar infraestructura sin motivo.

#### Acceptance Criteria

1. THE System SHALL usar DynamoDB On-Demand para persistir Cases, Subtasks, Activity_Events, el estado de foco y resultados de IA, justificado por simplicidad operativa y ausencia de aprovisionamiento de capacidad.
2. THE System SHALL usar una sola Lambda (monolito ligero con router interno) para la lógica de Case_Service, Triage_Service, Recommendation_Service, Focus_Service y Analytics_Service, justificado por ejecución sin servidores que administrar.
   > Reemplazado: "…para la lógica de Case_Service, Triage_Service, Recommendation_Service, Event_Service y Analytics_Service…" (Event_Service retirado por ADR-001; una sola Lambda por la decisión de monolito ligero de design.md).
3. THE System SHALL usar API Gateway HTTP API para exponer la API, justificado por integración directa con Lambda y menor costo que REST API.
4. THE System SHALL usar Bedrock para triaje y recomendaciones, justificado por ser la capacidad de IA requerida, invocado bajo demanda y con resultados reutilizados.
5. THE System SHALL usar S3 y CloudFront para publicar el Frontend estático, justificado por alojamiento estático de bajo costo y distribución.
6. THE System SHALL usar CloudWatch Logs para diagnóstico y AWS Budgets para alertas de costo.

### Requirement 19: Publicación del frontend en S3 y CloudFront `[MVP]`

**User Story:** Como equipo, quiero publicar el frontend en una URL accesible, para demostrar el recorrido completo.

*Estado: no implementado. No existen recursos ni script de publicación (riesgo R-FE de `docs/aws-audit.md`).*

#### Acceptance Criteria

1. THE Frontend SHALL publicarse como aplicación estática en un bucket S3 y distribuirse mediante CloudFront.
2. WHEN el Frontend se despliega, THE System SHALL ofrecer una URL de CloudFront accesible para la demostración.
3. THE Frontend SHALL consumir la API mediante HTTPS y SHALL NOT incluir credenciales ni secretos en el código distribuido.

### Requirement 20: Seguimiento programado de casos estancados `[OPCIONAL]`

**User Story:** Como equipo, quiero una revisión programada de casos estancados, para evaluar una mejora más allá del cálculo bajo demanda.

#### Acceptance Criteria

1. WHERE el equipo decide implementar la mejora opcional, THE System SHALL usar EventBridge Scheduler con una Lambda revisora que identifique Stalled_Cases periódicamente.
2. IF la mejora opcional no se implementa, THEN THE System SHALL depender únicamente del cálculo bajo demanda del Requisito 7 sin degradar el MVP.
3. WHERE se detecta un Stalled_Case por la vía programada, THE System SHALL registrar o mostrar una alerta; la notificación externa por SES es OPCIONAL y, si no se implementa, THE System SHALL mostrar la alerta en la aplicación o en logs y documentar la limitación.

---

## Resumen de cambios respecto a la versión inicial

| Criterio | Cambio | Motivo |
|---|---|---|
| Glosario (Frontend, Event_Service, Activity_Event), 3.5, 4.1–4.5, 10 (tabla y 10.1–10.5), 11 (tabla), 12.3, 13.1, 13.3, 17.6, 18.2 | Eventos generados solo por el backend; `POST /events` retirado; nuevo Focus_Service y Active_Case | ADR-001 (etapa 2): eventos y `occurredAt` falsificables desde el cliente |
| 1.2, 1.3, 1.5, 2.2, 2.5, 3.3 | `Idempotency-Key`, límite de nota, caso creado como activo, triaje sin sobrescritura, reapertura | Etapa 1 (integridad e idempotencia) y ADR-001 |
| 5 (alcance, ventanas), 5.4 | Ventana por instante de inicio; `insufficientData` solo sin `context_switch`; alcance Jornada | Decisión E7 (contrato de analítica congelado) |
| 7 (Resueltos) | Todo el historial | Confirmado en la etapa 1 |
| Glosario (Display_Timezone, Jornada), 8 | Zona por usuario con defecto configurable; alcance Jornada | Implementación de `resolveUserTimeZone` y del filtro diario |
| 11.3 | 409, 413, 500 y 429 de API Gateway | Contrato de errores implementado |
| 15 | Consecuencia de la identidad compartida | Etapa 2 (cierre) |
| 16.4, 16.5 | Stack confirmado; validación de build | Etapa 3 |
| 17.2, 17.5, 19 | IAM por acción; estado de Budgets y de la publicación | Auditoría (etapas 2–4) |
