# Implementation Plan: Triaje y Analítica Operativa

## Overview

Entregar una demo funcional de extremo a extremo (crear caso → triaje IA → detalle/subtareas → eventos → analítica → recomendaciones IA) sobre una arquitectura serverless mínima (monolito ligero: una Lambda `api` con módulos internos + DynamoDB única + S3/CloudFront). Lenguaje de implementación: **Node.js (JavaScript)** en el backend y **React + Vite (TypeScript)** en el frontend (`frontend/`), con el SDK `bedrock-runtime` (API Converse) del diseño.

## Estado real (14 dic 2026, rama `integration`)

> Una casilla marcada significa **implementado y cubierto por pruebas en el repositorio**. Nada de lo
> marcado se ha validado contra AWS real desde el repositorio. Las tareas que requieren la cuenta AWS
> (setup, despliegue, Budgets, CloudFront) quedan sin marcar porque su estado solo lo puede confirmar
> el propietario de la cuenta.

| Bloque | Estado | Evidencia |
|---|---|---|
| 1.1–1.3, 1.5–1.7 (setup y recursos AWS) | Sin verificar desde el repo | Template en `scripts/deploy-infra.ps1`; ver `docs/aws-audit.md` |
| 1.4 Router + store | Hecho | `src/router.js`, `src/store/*`, `tests/storeAndRouter.test.js` |
| 3.x casesModule | Hecho | `tests/casesModule.test.js`, `robustness`, `dynamoStoreAtomic` |
| 4.1–4.2 eventsModule | **Reemplazadas** (ADR-001): `POST /events` y `eventsModule` retirados | Historial de git; `routesContract` comprueba que la ruta responde 404 |
| 4.3–4.4 focusModule (eventos generados por el backend) | Hecho | `tests/focusModule.test.js`, `storeContract.*`, `dynamoStoreCommands`, `e2eFlow` |
| Endurecimiento etapas 1–4 (integridad, eventos, build, consolidación) | Hecho en local | `docs/store-guarantees.md`, ADR-001, `npm test`, `npm run test:build`, `node e2e/run.mjs` |
| 5.x analyticsModule | Hecho (+ presión operativa) | `contextSwitches`, `focusIndex`, `analyticsDaily`, `bottlenecks` |
| 7.x triageModule | Hecho (Converse en vez de `InvokeModel`) | `triageModule`, `bedrock`, `bedrockConverse`, `aiModules` |
| 8.x recommendationModule | Hecho | `recommendationModule`, `recommendationModuleErrors` |
| 9.1–9.2 Frontend | Hecho; 9.2 validado contra el backend **local** | `node e2e/run.mjs` contra `dev-server.js` (54/54 recorrido y 30/30 estados) |
| 9.3, 12.3 S3 + CloudFront | **No implementado** | No hay recursos ni script |
| 10.x Integración | Validada **en local**; pendiente contra la API desplegada | idem 9.2 |
| 12.2 Seguridad/costos | Parcial: repo sin secretos versionados; IAM del template cubre cada operación de DynamoDB (prueba estática) | Budgets e IAM vivo: propietario AWS |
| 13, 14 Opcionales | No implementados | — |

## Ventana de tiempo real

- **Ahora:** tarde del sábado 12 dic 2026.
- **Cierre:** lunes 14 dic 2026, 23:59 UTC-6.
- **Tiempo efectivo:** ~1.5 días, 4 principiantes en AWS. Las estimaciones incluyen aprendizaje de AWS, configuración, pruebas, integración, despliegue y depuración — NO solo escribir código.
- **Prioridad ABSOLUTA:** camino E2E funcional antes que cualquier mejora individual.

## ⛔ PUNTO DE CORTE (decisión del equipo — propuesta)

> **Propuesta: domingo 14 dic a las 18:00 UTC-6 se DETIENE el desarrollo de features y se pasa a estabilizar + ensayar demo.**
> El equipo debe fijar la hora exacta al arrancar. Regla: todo lo que no esté integrado y funcionando al punto de corte NO entra a la demo; después del corte solo se corrigen errores que bloqueen el recorrido E2E, se publica la versión final y se ensaya.

## Clasificación de alcance

**MVP OBLIGATORIO (todo lo demás depende de esto):**
- Infra base: región única, tabla DynamoDB `triage_app` On-Demand, Lambda `api` + router + módulo `store`, HTTP API con CORS + throttling de stage (429), AWS Budgets 10/25 USD.
- `casesModule` (POST/GET/GET{id}/PATCH; emite `case_created` al crear y `subtask_completed` al confirmar `done:true`).
- `focusModule` (`POST /cases/{caseId}/focus`; el backend registra `context_switch` solo si cambia el caso activo). Reemplazado (ADR-001): "`eventsModule` (POST /events `context_switch`; idempotencia por `eventId`, SK `EVENT#<eventId>`)".
- `analyticsModule` (GET /analytics; 4 fórmulas Req 5/6/7/8; lógica pura testeable sin AWS).
- `triageModule` (POST /triage con Bedrock + reutilización).
- `recommendationModule` (POST /recommendations; exactamente 3; usa Numeric_Summary).
- Frontend (tablero, nota, detalle/subtareas, analítica con 3 indicadores + gráfico horario, recomendaciones etiquetadas como IA; informa el foco de cada caso abierto y no escribe eventos); publicado en S3/CloudFront. Reemplazado (ADR-001): "emite solo `context_switch`".
- **Pruebas unitarias deterministas OBLIGATORIAS** (ejemplos de Req 5/6/7/8, idempotencia, reutilización triaje, validación salida Bedrock).

**OPCIONAL (solo si sobra tiempo tras el E2E):**
- EventBridge Scheduler + Lambda revisora de estancados (Req 20).
- Notificación por SES (Req 20).
- Pruebas por propiedades (las 8 Correctness Properties del diseño).

**DESCARTADO (no implementar — fuera de alcance explícito):**
- `pause_detected` / inferencia de pausas o inactividad (Req 14).
- Autenticación (userId fijo `demo-user-001`, Req 15).
- Microservicios, contenedores/Kubernetes, bases de datos adicionales (Req 17.4).

---

## Qué puede ir EN PARALELO desde el inicio

- **P3 `analyticsModule`** con datos simulados (store en memoria), antes de que la API o P1 estén listos — _Req 13.4_.
- **P4 maquetación** del frontend con datos mock, antes de que la API esté lista.
- **P2 verificación de Bedrock** (habilitación de modelo en la región) — primera comprobación técnica, independiente del diseño.

---

## Tasks

- [ ] 1. FASE 0 — Setup compartido y desbloqueo (URGENTE: bloquea a todo el equipo)
  - [ ] 1.1 Setup de entorno de los 4 integrantes
    - Todos: acceso a la MISMA cuenta/región AWS, clonar repo, instalar Kiro, Node 22.12+ (ver README) y AWS CLI; confirmar `aws sts get-caller-identity`.
    - **Entregable:** cada integrante ejecuta un comando AWS CLI con éxito y tiene el repo clonado.
    - **Aceptación:** los 4 confirman acceso a la consola y CLI en la misma región.
    - **Dependencias:** ninguna.
    - **Estimación:** 2 h (incluye crear/verificar usuarios IAM o SSO y primeros tropiezos de credenciales).
    - ⚠️ _Riesgo:_ credenciales/permisos y región distinta por persona es la causa #1 de retraso inicial; resolver antes de cualquier otra cosa.

  - [ ] 1.2 (P2) Verificar habilitación/acceso al modelo Bedrock en la región (PRIMERA comprobación técnica)
    - Entrar a Bedrock → Model access en la región acordada; solicitar/confirmar acceso al modelo; invocar el modelo con un prompt mínimo desde CLI o un script Node (la app usa la API Converse; el permiso IAM es `bedrock:InvokeModel`).
    - Fijar `BEDROCK_MODEL_ID` provisional (configurable, no hardcodear).
    - **Entregable:** una invocación de prueba a Bedrock devuelve texto; `BEDROCK_MODEL_ID` anotado en docs/.
    - **Aceptación:** _Req 16.2, 17.1_ — modelo accesible o, si no, limitación documentada y plan de degradación (502 AI_ERROR).
    - **Dependencias:** 1.1.
    - **Estimación:** 2 h (la habilitación de modelo puede tardar y variar por región).
    - ⚠️ _Riesgo ALTO:_ si el modelo no está habilitado puede requerir aprobación; no bloquea el diseño pero condiciona triaje/recomendaciones. Arrancar esto el sábado.

  - [ ] 1.3 (P1) Acordar región y crear tabla DynamoDB `triage_app` On-Demand
    - Confirmar y documentar `AWS_REGION`; crear tabla `triage_app` con PK (string) + SK (string), modo On-Demand; `TABLE_NAME` configurable.
    - **Entregable:** tabla existe; `PutItem`/`Query` de prueba desde CLI.
    - **Aceptación:** _Req 16.1, 18.1_ — tabla On-Demand con PK/SK en la región acordada.
    - **Dependencias:** 1.1.
    - **Estimación:** 1.5 h.

  - [x] 1.4 (P1) Esqueleto de la Lambda `api` + router interno + módulo `store` compartido
    - Crear handler `api` que lee `method` + `rawPath` y despacha por tabla de rutas `(method, pathPattern) -> handler`; contrato de módulo `(event, store, ctx)` → `{ statusCode, body }` con envoltura `{data}`/`{error}`.
    - Implementar `store` compartido (PK `USER#demo-user-001`, SK `CASE#<caseId>` / `EVENT#<eventId>` / `STATE#focus`). Interfaz vigente: ver la tabla del `store` en design.md (operaciones atómicas de creación, subtarea, triaje y foco). Reemplazado: "`putCase`, `getCase`, `queryCases`, `putEvent`, `queryEvents`".
    - `ctx` con `TABLE_NAME`, `BEDROCK_MODEL_ID`, `AWS_REGION`, `STALLED_THRESHOLD_MINUTES` (default 20), `DEFAULT_TIME_ZONE` (alias `DISPLAY_TIMEZONE`, default `America/Bogota`), `DEMO_USER_ID`.
    - Registrar stubs de las rutas del diseño para que cada persona enchufe su módulo.
    - **Entregable:** repo con estructura de módulos y `store` funcional contra la tabla.
    - **Aceptación:** _Req 11.1, 11.2, 16.3_ — envoltura consistente y nombres de campo únicos vía `store`.
    - **Dependencias:** 1.3.
    - **Estimación:** 4 h (primera Lambda del equipo; routing y empaquetado).

  - [ ] 1.5 (P1) Desplegar API base con ruta de health + CORS + throttling de stage
    - Crear HTTP API apuntando a la Lambda `api`; ruta `GET /health` → `{ data: { ok: true } }`; configurar CORS para el origen del frontend; configurar throttling de stage (rate/burst) que devuelva **429 TOO_MANY_REQUESTS**.
    - **Entregable:** `curl https://.../health` responde 200; una ráfaga supera el límite y responde 429.
    - **Aceptación:** _Req 18.3, 11.3 (429), Throttling del diseño_ — health OK, CORS habilitado, 429 al exceder límites.
    - **Dependencias:** 1.4.
    - **Estimación:** 3 h.
    - ⚠️ _Riesgo:_ CORS mal configurado bloquea el frontend (error silencioso en el navegador); probar con el origen real de CloudFront/localhost.

  - [ ] 1.6 (P1) Configurar AWS Budgets e IAM de permiso mínimo
    - Budgets con alertas en **USD 10 y USD 25** (alerta, no freno); rol de ejecución Lambda con solo `dynamodb:{PutItem,GetItem,Query,UpdateItem,ConditionCheckItem}` sobre el ARN de la tabla, `bedrock:InvokeModel` sobre el perfil de inferencia y el modelo base, y logs. (`ConditionCheckItem` añadido en el cierre de la etapa 2: lo exige la transacción de foco; ya está en el template, falta verificarlo en AWS.)
    - **Entregable:** presupuesto creado con alertas; rol IAM restringido anexado a la Lambda.
    - **Aceptación:** _Req 17.2, 17.5_ — sin permisos administrativos; alertas configuradas.
    - **Dependencias:** 1.3, 1.4, 1.2.
    - **Estimación:** 2 h.

  - [ ] 1.7 Confirmar contratos en docs/ entre los 4 (entregable de fin de fase)
    - Revisar `docs/api-contract.md`, `docs/data-contracts.md`, `docs/event-contract.md` contra el diseño; dejar firmados Case, Subtask, Activity_Event, Triage_Result, Analytics_Indicators, Numeric_Summary y envoltura de error.
    - **Entregable de fase:** health responde, tabla existe, contratos confirmados por los 4.
    - **Aceptación:** _Req 11.4, 12.1–12.3_ — productor/consumidor de cada dato documentado.
    - **Dependencias:** 1.5.
    - **Estimación:** 1.5 h.

- [ ] 2. Checkpoint Fase 0
  - Ensure all tests pass, ask the user if questions arise. No avanzar a módulos hasta que health + tabla + contratos estén OK.

- [x] 3. (P1) casesModule — casos + emisión interna de eventos (camino E2E crítico)
  - [x] 3.1 Implementar POST /cases y GET /cases
    - `create`: validar `note` no vacía (incluye solo-espacios) → si inválida, 400 `VALIDATION_ERROR` field `note`; generar `caseId` único (o derivado de `Idempotency-Key`); persistir Case (`status:open`, `priority:null`, `subtasks:[]`, `createdAt`/`updatedAt` ISO 8601 UTC), **`case_created`** y el caso activo en una transacción (`store.createCaseWithEventAtomic`); responder 201 con el Case. Reemplazado (etapa 1): "con `putCase`; emitir y persistir `case_created` con `putEvent`" (dos escrituras independientes). `list`: `queryCases` → 200 con la lista.
    - **Entregable:** `curl` crea un caso (201) y lo lista (200); el evento `case_created` queda en la tabla.
    - **Aceptación:** _Req 1.1–1.4, 2.5, 10.4_.
    - **Dependencias:** `store` (1.4).
    - **Estimación:** 4 h.

  - [x] 3.2 Implementar GET /cases/{caseId}
    - `getCase`; devolver Case completo con `subtasks` y `triageResult` si existe; 404 `NOT_FOUND` si no existe.
    - **Entregable:** `curl` devuelve detalle (200) y 404 para id inexistente.
    - **Aceptación:** _Req 3.1, 3.4_.
    - **Dependencias:** 3.1.
    - **Estimación:** 1.5 h.

  - [x] 3.3 Implementar PATCH /cases/{caseId} (status / subtarea + emisión atómica de subtask_completed)
    - **Objetivo/alcance:** actualizar `status` y/o marcar subtarea; al marcar `done:true`, emitir `subtask_completed` de forma ATÓMICA con la actualización del Case.
    - **Módulos/archivos:** `casesModule` (handler PATCH) + `store.completeSubtaskAtomic(userId, caseId, subtaskId, event, updatedAt, extraFields)`.
    - Aceptar `{status:"resolved"|"open"}`, `{subtaskId, done:true}` o ambos; actualizar subtarea/estado y `updatedAt` (UTC). Cuando `done:true`, usar **`TransactWriteItems`** vía `store.completeSubtaskAtomic`: en UNA sola transacción (todo-o-nada) hace el Update del Case (subtarea done:true + updatedAt + `status` si viene, condicionado a que la subtarea siga pendiente) y el Put del Event `subtask_completed` con `ConditionExpression attribute_not_exists(SK)` y `eventId` determinista (`evt-<caseId>-<subtaskId>`). Si la transacción falla, NINGUNA escritura se aplica. Tras una cancelación se relee el caso: subtarea ya completada → éxito idempotente (200) sin duplicar; evento ocupado con la subtarea pendiente o escritura concurrente → 409. `done:false`, status desconocido o body inválido → 400; caso o subtarea inexistente → 404.
    - **Entregable:** `curl` marca subtarea `done` y aparece UN `subtask_completed`; reintento no duplica; una transacción forzada a fallar no deja ni subtarea done ni evento (todo-o-nada); cambiar a `resolved` persiste.
    - **Aceptación:** _Req 3.2, 3.3, 3.4, 3.5, 4.3; design (TransactWriteItems atómico; backend genera subtask_completed)_.
    - Reemplazado (etapa 1): "`ConditionalCheckFailed` por evento ya existente → éxito idempotente (200) sin duplicar" y "Aceptar `{status:"resolved"}` y/o `{subtaskId, done}`". Motivo: un evento existente no prueba que la subtarea esté completada, y `status` se perdía al venir junto con la subtarea.
    - **Dependencias:** 3.2, `store.completeSubtaskAtomic` (1.4), idempotencia alineada con 4.1.
    - **Estimación:** 4.5 h (la transacción añade algo de complejidad sobre un UpdateItem simple).
    - ⚠️ _Riesgo:_ TransactWriteItems exige ambos ítems en la misma tabla (lo están) y manejar el ConditionalCheckFailed como idempotente, no como error.

  - [x]* 3.4 Pruebas unitarias deterministas de casesModule
    - **Módulos/archivos:** tests de `casesModule` con `store` en memoria (transacción simulada).
    - Nota solo-espacios → 400; `caseId` inexistente → 404; `case_created` se emite al crear; `subtask_completed` se emite una sola vez aunque se repita el PATCH (idempotencia); **atomicidad: si la transacción falla, no queda ni la subtarea en done ni el evento** (todo-o-nada); `updatedAt` cambia al actualizar.
    - **Aceptación:** _Req 1.3, 3.4, 4.3; design (atomicidad TransactWriteItems)_.
    - **Dependencias:** 3.3.
    - **Estimación:** 3 h.

- [x] 4. Eventos de actividad (camino E2E crítico, alimenta analítica)
  > Las subtareas 4.1 y 4.2 se implementaron y después se **reemplazaron** por 4.3 y 4.4 (ADR-001): `eventsModule`, `POST /events` y sus pruebas se retiraron del código. Se conservan abajo como registro.
  - [x] 4.1 (REEMPLAZADA por 4.3) Implementar POST /events (context_switch desde frontend) con idempotencia por eventId
    - Validar campos obligatorios por tipo (`eventId`, `eventType`, `userId`, `occurredAt`, `caseId` donde aplique); si falta → 400 con `field`. Persistir con `PutItem` + `ConditionExpression: attribute_not_exists(SK)` sobre SK `EVENT#<eventId>`; `ConditionalCheckFailedException` → **éxito idempotente** `{accepted:true, duplicate:true}` (200), sin segundo registro. Conservar `occurredAt` exacto; persistir `sessionId` si viene.
    - **Entregable:** `curl` ingiere un `context_switch` (200); reenviar el mismo `eventId` deja un solo registro y responde 200; evento inválido → 400 con `field`.
    - **Aceptación:** _Req 4.1–4.5, 10.1–10.3, 10.5; design idempotencia SK EVENT#<eventId>_.
    - **Dependencias:** `store` (1.4).
    - **Estimación:** 4 h.

  - [x]* 4.2 (REEMPLAZADA por 4.4) Pruebas unitarias deterministas de eventsModule
    - Reenviar el mismo `eventId` N veces → un solo registro, todas éxito; `context_switch` sin `caseId` → 400 field `caseId`; falta `occurredAt` → 400.
    - **Aceptación:** _Req 4.3, 4.4, 10.1_.
    - **Dependencias:** 4.1.
    - **Estimación:** 2 h.

  - [x] 4.3 (ADR-001) Implementar POST /cases/{caseId}/focus y retirar POST /events
    - `focusModule` + `store.focusCaseAtomic`: si el caso es distinto del activo, una transacción con ConditionCheck del caso, Put del estado de foco condicionado a la `version` leída y Put del `context_switch` (`eventId` y `occurredAt` del servidor, `occurredAt` creciente por usuario); si ya es el activo, `switched: false` sin escribir. `POST /cases` fija el caso creado como activo sin `context_switch`. Retirar la ruta, `eventsModule`, `emitContextSwitch` y `mockApi.ingestEvent`; el frontend serializa sus focos por pestaña (`focusQueue`). Plantilla: `FocusRoute` en lugar de `EventsRoute` y `dynamodb:ConditionCheckItem` en el rol.
    - **Entregable:** abrir un caso distinto registra un `context_switch`; re-abrirlo, recargar o abrirlo en otra pestaña no; `POST /events` responde 404.
    - **Aceptación:** _Req 1.5, 4.1–4.5, 10.1–10.5, 15.2_.
    - **Dependencias:** 3.1, `store` (1.4).

  - [x]* 4.4 Pruebas del foco
    - Primer foco, re-foco, alternancia A→B→A, dos pestañas sobre el mismo caso, focos concurrentes a casos distintos, reloj atrasado, creación como caso activo, campos de evento ignorados en el body, validaciones (400/404/413), 409/500, efecto en la analítica; mismos escenarios en la suite de contrato de stores; comandos y cancelaciones de DynamoDB con cliente simulado; recorrido en navegador con segunda pestaña. Con `memoryStore` las solicitudes "concurrentes" se ejecutan en serie (ver `docs/store-guarantees.md`).
    - **Aceptación:** _Req 4.2, 4.3, 4.5_.
    - **Dependencias:** 4.3.

- [x] 5. (P3) analyticsModule — indicadores (PUEDE EMPEZAR EN PARALELO con datos simulados, Req 13.4)
  - [x] 5.1 Lógica pura de las 4 fórmulas sobre listas simuladas (sin AWS)
    - Ordenar eventos por `occurredAt` asc (desempate `eventId`). Implementar: Req5 ventanas deslizantes 20 min con >3 `caseId` distintos en `context_switch` (excluir `case_created`); Req6 bloques de `subtask_completed` consecutivos mismo `caseId` sin `context_switch` intermedio (focusBlocks + subtasksInBlocks); Req7 resolved vs stalled con `now` inyectado y umbral configurable (exponer `thresholdMinutes`); Req8 convertir UTC a la zona del usuario (por defecto `America/Bogota`) y agrupar por `hourLocal` (0–23) con conteo; los Req 5, 6 y 8 operan sobre la Jornada (día local). Marcar `insufficientData` cuando no basten los eventos.
    - **Entregable:** funciones puras que pasan los ejemplos de los requisitos con datos mock.
    - **Aceptación:** _Req 5.1–5.4, 6.1–6.4, 7.1–7.4, 8.1–8.3, 12.4_.
    - **Dependencias:** contratos de evento/caso (1.7); NO depende de P1 ni de la API.
    - **Estimación:** 6 h (lógica de ventanas/zona horaria es la más propensa a errores sutiles).
    - ⚠️ _Riesgo:_ conversión de zona horaria y bordes de ventana deslizante; apoyarse en los ejemplos del requisito como casos de prueba.

  - [x]* 5.2 Pruebas unitarias deterministas de las fórmulas (OBLIGATORIAS en espíritu; marcadas opcionales por ser sub-tarea de test)
    - Req5: 4 casos distintos en 18 min → ≥1; 3 casos en 10 min → 0; 5 eventos mismo caso → 0; solo `case_created` → 0. Req6: AAA → 1 bloque/3 subtareas; A-switch-A → 0; A-B → 0. Req7 (umbral 20): open 25 min → estancado; open 5 min → no; resolved 60 min → resuelto. Req8: `2026-12-13T02:30:00Z` → franja 21; 3 eventos 21:00–21:59 local → franja 21 count 3.
    - **Aceptación:** _Req 5/6/7/8 (ejemplos); 13.4_.
    - **Dependencias:** 5.1.
    - **Estimación:** 3 h.

  - [x] 5.3 Integrar GET /analytics con el store real (Analytics_Indicators + Numeric_Summary)
    - `queryCases` + `queryEvents`, ordenar en memoria, aplicar 5.1, devolver Analytics_Indicators con la forma del Req 12 (`displayTimezone`). Derivar `Numeric_Summary` (solo números) y exponerlo para `recommendationModule`.
    - **Entregable:** `curl /analytics` devuelve la forma del diseño con datos reales.
    - **Aceptación:** _Req 12.1–12.3, 7.3_.
    - **Dependencias:** 5.1, `store` (1.4), eventos de 3.x/4.1 existiendo en la tabla.
    - **Estimación:** 3 h.

- [ ] 6. Checkpoint — camino de datos (casos + eventos + analítica)
  - Ensure all tests pass, ask the user if questions arise. Verificar que crear casos y eventos produce indicadores coherentes en /analytics.

- [x] 7. (P2) triageModule — triaje con Bedrock y reutilización
  - [x] 7.1 Implementar POST /cases/{caseId}/triage (implementado con la API Converse de Bedrock y Nova 2 Lite)
    - Si el Case ya tiene `triageResult` → devolverlo SIN invocar Bedrock (200). Si no, invocar Bedrock (API Converse; el plan original decía `InvokeModel`; `BEDROCK_MODEL_ID`) con prompt; persistir solo si el caso aún no tiene triaje (`store.saveTriageResult`), con que exige JSON estricto `priority`(enum High/Medium/Low), `subtasks`, `customerUpdateDraft`; validar salida; persistir embebido en el Case y sincronizar `priority`. Salida inválida → log + 502 `AI_ERROR` sin persistir.
    - **Entregable:** primer triaje invoca Bedrock y persiste; segundo triaje del mismo caso NO invoca Bedrock; salida malformada → 502.
    - **Aceptación:** _Req 2.1–2.4, 17.1, 17.7_.
    - **Dependencias:** Bedrock habilitado (1.2), `casesModule`/`store` (3.1).
    - **Estimación:** 5 h (primera integración Bedrock + parseo/validación de JSON del modelo).
    - ⚠️ _Riesgo ALTO:_ el modelo puede devolver JSON imperfecto; invertir en validación robusta y en el prompt. Depende de 1.2.

  - [x]* 7.2 Pruebas unitarias deterministas de triageModule (Bedrock mockeado)
    - Segundo `POST /triage` no invoca Bedrock (reutilización); salida sin enum válido o no parseable → 502 sin persistir.
    - **Aceptación:** _Req 2.3, 2.4_.
    - **Dependencias:** 7.1.
    - **Estimación:** 2 h.

- [x] 8. (P2) recommendationModule — exactamente 3 recomendaciones
  - [x] 8.1 Implementar POST /recommendations
    - Pedir el `Numeric_Summary` a `analyticsModule` (solo números, sin texto del operador); invocar Bedrock exigiendo **exactamente 3** recomendaciones accionables; validar formato y cantidad; devolver `{recommendations:[3], disclaimer:"Sugerencias generadas por IA"}`. Si ≠3 o formato inválido → log + 502 `AI_ERROR`.
    - **Entregable:** `curl /recommendations` devuelve 3 ítems + disclaimer; salida con ≠3 → 502.
    - **Aceptación:** _Req 9.1–9.3_.
    - **Dependencias:** Bedrock (1.2), **`analyticsModule.Numeric_Summary` (5.3)** — dependencia cruzada explícita.
    - **Estimación:** 3.5 h.
    - ⚠️ _Riesgo:_ recomendaciones depende del Numeric_Summary de P3; acordar su forma antes (Req 13.2) para no re-trabajar.

  - [x]* 8.2 Pruebas unitarias deterministas de recommendationModule (Bedrock mockeado)
    - Exactamente 3 válidas → 200; 2 o 4 ítems, o formato inválido → 502 sin presentar datos inválidos.
    - **Aceptación:** _Req 9.2, 9.3_.
    - **Dependencias:** 8.1.
    - **Estimación:** 1.5 h.

- [ ] 9. (P4) Frontend — SPA + publicación (PUEDE MAQUETAR EN PARALELO con mocks)
  - [x] 9.1 Maquetar UI con datos mock (tablero, formulario nota, detalle/subtareas, panel analítica, recomendaciones)
    - Vistas: lista de casos, crear caso (nota), detalle con subtareas y botón de triaje, panel de analítica con los **3 indicadores + gráfico por franja horaria**, bloque de recomendaciones **etiquetado visualmente como sugerencias de IA** (diferenciado de indicadores calculados).
    - **Entregable:** SPA navegable con datos mock, sin API.
    - **Aceptación:** _Req 9.4 (etiqueta IA), 12.1 (muestra los 3 indicadores + gráfico)_.
    - **Dependencias:** contratos (1.7); NO depende de la API real.
    - **Estimación:** 6 h.

  - [x] 9.2 Conectar el frontend a la API real (incluye el foco de casos) — validado contra el backend local; falta la API desplegada
    - Reemplazar mocks por llamadas HTTPS: POST/GET/GET{id}/PATCH de casos, POST /triage, POST /cases/{id}/focus, GET /analytics, POST /recommendations. Al abrir un caso, informar el foco; el backend decide si hay `context_switch`. El cliente no escribe eventos. La creación envía `Idempotency-Key`. El build de producción exige API real (`npm run build`); la demo con datos simulados es `npm run build:demo`.
    - Reemplazado (ADR-001): "Al cambiar de caso activo, emitir **solo `context_switch`** a POST /events con `eventId` idempotente y `occurredAt` UTC."
    - **Entregable:** recorrido completo funcionando contra la API desplegada desde el navegador.
    - **Aceptación:** _Req 10.3, 16.5, 19.3_.
    - **Dependencias:** **API base (1.5)**, casesModule (3.x), focusModule (4.3), analytics (5.3), triage (7.1), recommendations (8.1) — dependencia cruzada con todos los endpoints.
    - **Estimación:** 5 h.
    - ⚠️ _Riesgo:_ CORS y formas de respuesta; validar contra el origen real.

  - [ ] 9.3 Publicar el frontend en S3 + CloudFront
    - Bucket S3 privado (origen) + distribución CloudFront con OAC; subir el build estático; obtener URL de CloudFront accesible por HTTPS; sin credenciales en el bundle.
    - **Entregable:** URL de CloudFront que carga la app y consume la API.
    - **Aceptación:** _Req 19.1–19.3_.
    - **Dependencias:** 9.2.
    - **Estimación:** 4 h.
    - ⚠️ _Riesgo ALTO:_ primera vez con CloudFront/OAC; la propagación de la distribución y la caché sirviendo versión vieja causan confusión. Dejar margen y empezar el deploy antes del punto de corte.

- [ ] 10. FASE DE INTEGRACIÓN — recorrido E2E con datos de prueba (al menos 2 puntos de integración)
  - [ ] 10.1 Integrar frontend ↔ API real + triaje ↔ persistencia
    - Verificar: crear caso (frontend → casesModule → DynamoDB, con `case_created`); triaje (frontend → triageModule → Bedrock → persistencia embebida y reutilización); detalle y PATCH de subtarea (con `subtask_completed` emitido por backend).
    - **Entregable:** recorrido crear → triaje → detalle → completar subtarea funcionando E2E.
    - **Aceptación:** _Req 1, 2, 3; punto de integración 1_.
    - **Dependencias:** 9.2, 7.1, 3.3.
    - **Estimación:** 3 h.

  - [ ] 10.2 Integrar eventos ↔ analítica + recomendaciones ↔ Numeric_Summary
    - Verificar: abrir casos desde el frontend genera `context_switch` en el backend (`focusModule`); /analytics refleja los indicadores sobre eventos reales; /recommendations consume el Numeric_Summary real y devuelve 3 ítems etiquetados como IA en la UI.
    - **Entregable:** recorrido analítica + recomendaciones E2E con datos sembrados.
    - **Aceptación:** _Req 5–9, 12; punto de integración 2_.
    - **Dependencias:** 9.2, 5.3, 8.1, 4.3.
    - **Estimación:** 3 h.

- [ ] 11. Checkpoint E2E (antes del punto de corte)
  - Ensure all tests pass, ask the user if questions arise. Confirmar recorrido completo contra la URL de CloudFront. Si algo del E2E no funciona, priorizar corregirlo ANTES del corte.

- [ ] 12. FASE DE ESTABILIZACIÓN Y DEMO (después del punto de corte)
  - [ ] 12.1 Prueba manual E2E final + corrección de errores que bloqueen la demo
    - Recorrido completo (crear → triaje → detalle → completar subtareas → cambiar de caso → analítica → recomendaciones → estancados bajo demanda) contra CloudFront. Corregir SOLO lo que bloquee la demo.
    - **Entregable:** recorrido completo sin errores bloqueantes grabado/ensayado.
    - **Aceptación:** _Testing Strategy (prueba manual E2E); Req 7 estancados bajo demanda_.
    - **Dependencias:** 10.1, 10.2.
    - **Estimación:** 3 h.

  - [ ] 12.2 Revisión de seguridad/costos (IAM, logs, secretos, Budgets)
    - Confirmar rol IAM de permiso mínimo; logs sin secretos ni volcado innecesario de notas; sin credenciales en el repo ni en el frontend; Budgets 10/25 activos.
    - **Entregable:** checklist de seguridad/costos marcado.
    - **Aceptación:** _Req 17.2, 17.3, 17.5, 19.3_.
    - **Dependencias:** 12.1.
    - **Estimación:** 1.5 h.

  - [ ] 12.3 Publicar versión final en CloudFront + invalidación de caché
    - Subir el build final; invalidar la caché de CloudFront para servir la última versión.
    - **Entregable:** URL final sirviendo la versión de demo.
    - **Aceptación:** _Req 19.1, 19.2_.
    - **Dependencias:** 12.1.
    - **Estimación:** 1 h.
    - ⚠️ _Riesgo:_ caché sirviendo versión vieja; invalidar explícitamente y verificar en ventana privada.

  - [ ] 12.4 Ensayar demo + documentar limitaciones conocidas
    - Guion de demo de ~5 min; documentar limitaciones (sin auth, estancados bajo demanda, PBT/EventBridge/SES opcionales no incluidos si aplica).
    - **Entregable:** guion + sección de limitaciones en README/docs.
    - **Aceptación:** _Req 20.3 (documentar limitación), Known Limitations del diseño_.
    - **Dependencias:** 12.1.
    - **Estimación:** 2 h.

  - [ ] 12.5 Checklist de apagado de recursos AWS post-demo
    - Tras la demo: borrar Lambda + rol; borrar tabla DynamoDB; vaciar y borrar bucket S3; deshabilitar y borrar distribución CloudFront; borrar grupo de logs; verificar que no queden distribuciones/logs acumulándose. (Ejecutar SOLO después de la entrega/demo final.)
    - **Entregable:** checklist de apagado ejecutado y confirmado.
    - **Aceptación:** _Req 17.9; sección "Apagado y limpieza" del diseño_.
    - **Dependencias:** 12.3 (tras la demo).
    - **Estimación:** 1 h.

---

## Tareas OPCIONALES (solo si sobra tiempo tras el E2E — NO implementar durante el MVP)

- [ ] 13. (OPCIONAL) Seguimiento programado de estancados — EventBridge Scheduler + Lambda revisora
  - [ ]* 13.1 EventBridge Scheduler + Lambda revisora de Stalled_Cases
    - Regla schedule → Lambda que identifica Stalled_Cases periódicamente y registra/muestra alerta. No debe degradar el MVP (el cálculo bajo demanda del Req 7 sigue siendo la fuente).
    - **Aceptación:** _Req 20.1, 20.2_.
    - **Dependencias:** 5.3 (lógica de estancados).
    - **Estimación:** 3 h.

  - [ ]* 13.2 Notificación por SES (opcional dentro de lo opcional)
    - Enviar alerta por SES cuando la vía programada detecta un Stalled_Case; si no se implementa, mostrar en app/logs y documentar.
    - **Aceptación:** _Req 20.3_.
    - **Dependencias:** 13.1.
    - **Estimación:** 2.5 h.

- [ ] 14. (OPCIONAL) Pruebas por propiedades — las 8 Correctness Properties del diseño
  - [ ]* 14.1 Property 1 — Reutilización de triaje no reinvoca Bedrock
    - **Property 1: Reutilización de triaje no reinvoca Bedrock**
    - **Validates: Requirements 2.3**
  - [ ]* 14.2 Property 2 — La generación de eventos no duplica
    - **Property 2: La generación de eventos no duplica** (reemplaza "Ingesta de eventos es idempotente por `eventId`", ADR-001)
    - **Validates: Requirements 4.2, 4.3**
  - [ ]* 14.3 Property 3 — Dispersión = conteo de ventanas con >3 casos distintos
    - **Property 3: Dispersión es el conteo de ventanas con más de 3 casos distintos**
    - **Validates: Requirements 5.1, 5.3**
  - [ ]* 14.4 Property 4 — `case_created` no afecta la dispersión
    - **Property 4: `case_created` no afecta la dispersión**
    - **Validates: Requirements 5.2**
  - [ ]* 14.5 Property 5 — Índice de enfoque independiente del orden y acotado
    - **Property 5: Índice de enfoque es independiente del orden de entrada y acotado**
    - **Validates: Requirements 6.1, 6.2**
  - [ ]* 14.6 Property 6 — Resueltos y estancados se cuentan correctamente
    - **Property 6: Resueltos y estancados se cuentan correctamente**
    - **Validates: Requirements 7.1, 7.2**
  - [ ]* 14.7 Property 7 — El gráfico horario conserva el total y usa horas locales válidas
    - **Property 7: El gráfico horario conserva el total y usa horas locales válidas**
    - **Validates: Requirements 8.1, 8.3**
  - [ ]* 14.8 Property 8 — Solo se acepta salida de recomendaciones con exactamente 3 ítems
    - **Property 8: Solo se acepta una salida de recomendaciones con exactamente 3 ítems**
    - **Validates: Requirements 9.2, 9.3**

---

## Notes

- Las tareas marcadas con `*` son sub-tareas de prueba/opcionales y pueden omitirse para acelerar el MVP; las **unitarias deterministas (3.4, 4.2, 5.2, 7.2, 8.2) son obligatorias en espíritu** según el diseño — marcadas con `*` solo por ser sub-tareas de test. El bloque 14 (PBT) es genuinamente opcional.
- Cada tarea referencia requisitos específicos para trazabilidad y declara su entregable verificable, criterios de aceptación y dependencias reales.
- **Dependencias cruzadas explícitas:** P4 integración real (9.2) depende de la API base (1.5) y de todos los endpoints; P2 recommendations (8.1) depende del Numeric_Summary de P3 (5.3); P2 triage (7.1) depende de Bedrock habilitado (1.2); analítica (5.3) depende de casos/eventos persistidos (3.x, 4.3).
- **Paralelismo desde el inicio:** P3 analytics (5.1) con mocks, P4 maquetación (9.1) con mocks, P2 verificación Bedrock (1.2) — independientes de la API.
- Las estimaciones incluyen aprendizaje de AWS, configuración, depuración e integración; no solo escribir código.
- No se agregan servicios AWS ni tareas fuera de requirements/design.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "1.3"] },
    { "id": 2, "tasks": ["1.4", "5.1", "9.1"] },
    { "id": 3, "tasks": ["1.5", "1.6", "5.2"] },
    { "id": 4, "tasks": ["1.7", "3.1", "4.1"] },
    { "id": 5, "tasks": ["3.2", "4.2", "4.3", "5.3"] },
    { "id": 6, "tasks": ["3.3", "7.1"] },
    { "id": 7, "tasks": ["3.4", "4.4", "7.2", "8.1"] },
    { "id": 8, "tasks": ["8.2", "9.2"] },
    { "id": 9, "tasks": ["9.3", "10.1"] },
    { "id": 10, "tasks": ["10.2"] },
    { "id": 11, "tasks": ["12.1"] },
    { "id": 12, "tasks": ["12.2", "12.3", "12.4"] },
    { "id": 13, "tasks": ["12.5", "13.1", "14.1", "14.2", "14.3", "14.4", "14.5", "14.6", "14.7", "14.8"] },
    { "id": 14, "tasks": ["13.2"] }
  ]
}
```
