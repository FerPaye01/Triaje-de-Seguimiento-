# Garantías de persistencia: qué está demostrado y qué no

> Estado al cierre de la etapa 4 de endurecimiento (rama `integration`; sin cambios de persistencia desde el cierre de la etapa 2). Este documento separa lo que
> las pruebas **demuestran** de lo que solo está **diseñado** y todavía no se ejecutó contra DynamoDB.
> Ninguna garantía de la columna "pendiente" debe presentarse como verificada.

## Niveles de evidencia

| Nivel | Qué ejecuta | Qué puede demostrar | Qué NO puede demostrar |
|---|---|---|---|
| **M — memoryStore** | Módulos reales + `src/store/memoryStore.js` (`tests/storeContract.memory.test.js`, `focusModule`, `casesIntegrity`, `triageConcurrency`, `e2eFlow`, `routesContract`, …) | La lógica de decisión de los módulos (cuándo hay evento, cuándo 200/404/409, idempotencia, validaciones) y que memoryStore cumple el contrato de la suite compartida | Concurrencia real: memoryStore no intercala solicitudes (no hay `await` entre lectura y escritura), así que las pruebas "concurrentes" con `Promise.all` se ejecutan en serie. Tampoco demuestra la semántica de las expresiones de DynamoDB |
| **C — comandos con docClient simulado** | `dynamoStore` real con un `docClient` falso (`tests/dynamoStoreCommands.test.js`, `tests/dynamoStoreAtomic.test.js`) | Qué comandos se envían (condiciones, alias, `ConsistentRead`, orden de `TransactItems`) y cómo reacciona el código a cada respuesta de error **programada** (cancelaciones, `TransactionConflict`, reintentos, agotamiento) | Que DynamoDB evalúe esas condiciones como esperamos ni que devuelva esas respuestas en esas situaciones |
| **S — SDK real contra servidor HTTP falso** | `@aws-sdk/client-dynamodb` real contra `127.0.0.1` (`tests/dynamoSdkIdempotency.test.js`) | El SDK envía `ClientRequestToken` en `TransactWriteItems` y lo **reutiliza** en su reintento automático; comandos distintos llevan tokens distintos | Que el servidor respete el token |
| **I — integración HTTP/UI** | Router real vía `dev-server.js` + navegador headless (`node e2e/run.mjs`: 54 comprobaciones de recorrido y 30 de estados) | Que frontend, contrato HTTP, CORS local, router y módulos funcionan juntos; foco con dos pestañas reales | Nada sobre DynamoDB: el dev-server usa memoryStore |
| **L — DynamoDB Local** | `tests/storeContract.dynamodbLocal.test.js` (misma suite que M) con `DYNAMODB_LOCAL_ENDPOINT` | Semántica de condiciones y transacciones | **No ejecutado**: DynamoDB Local no está instalado (requiere Java o Docker; no se instala solo para esta prueba). La prueba se omite |
| **R — DynamoDB real** | Cuenta AWS | Permisos IAM, concurrencia real, latencias, throttling | **No ejecutado** (sin operaciones AWS en esta etapa) |

## Matriz por garantía

| Garantía | Demostrado (nivel) | Pendiente L | Pendiente R |
|---|---|---|---|
| Crear caso escribe caso + `case_created` + caso activo juntos o nada | Lógica (M); 3 operaciones en una transacción y su orden (C) | Que una condición fallida cancele las tres escrituras | — |
| Repetir creación con la misma `Idempotency-Key` no duplica; otra nota → 409 | M; manejo de `[ConditionalCheckFailed, …]` (C) | Que `attribute_not_exists(SK)` falle sobre el caso existente y `CancellationReasons` venga en el orden de `TransactItems` | — |
| Completar subtarea: subtarea + `subtask_completed` (+ `status`) todo o nada; repetición = 200 sin segundo evento | M; comandos y las tres ramas de cancelación (C) | Evaluación de `#subtasks[i].#id = :subtaskId` y `(attribute_not_exists(#subtasks[i].#done) OR #subtasks[i].#done <> :done)` sobre listas | Carrera real de dos PATCH a la misma subtarea |
| `eventId` ocupado con la subtarea pendiente → 409 sin cambios | M; C | Ídem | — |
| Triaje: solo el primero se guarda, no pisa subtareas completadas | M; C | `attribute_type(#tr, :nullType)` con `triageResult: null` serializado como `NULL` | Dos invocaciones reales de Bedrock en paralelo (costo) |
| Foco: `context_switch` solo si cambia el caso activo; re-foco sin escritura | M; C | `ConditionCheck` + `Put` condicionado por `version` + `Put` del evento en la misma transacción | — |
| Foco concurrente (dos pestañas): sin evento duplicado, caso activo = último evento | Lógica de reintento ante `version` cambiada y agotamiento → 409 (C). Con M las solicitudes van en serie | Interleaving real con dos clientes: la condición `#version = :expected` rechaza al segundo | Frecuencia de `TransactionConflict` y de 409 bajo carga real |
| `occurredAt` estrictamente creciente por usuario | M; C (`activeSince + 1 ms`) | — | Desfase real de reloj entre instancias Lambda (el algoritmo no depende de él, pero no se observó) |
| Creación y foco simultáneos | C (la creación incrementa `version` con `ADD`) | `ADD #version :one` sobre un item inexistente crea `version = 1`; foco y creación se serializan por la condición | — |
| Reintento automático del SDK tras commit con respuesta perdida no reaplica | Token presente y reutilizado (S) | Que DynamoDB devuelva éxito sin reaplicar para el mismo token | Comportamiento con timeouts reales de red |
| Hasta 3 intentos en total ante `TransactionConflict` y luego 409 | C | Que DynamoDB devuelva `TransactionConflict` (y no otro código) en conflictos | — |
| Lecturas fuertemente consistentes en rutas críticas y consultas | C (`ConsistentRead: true`) | — | Que la analítica refleje de inmediato un PATCH recién confirmado |
| `queryCases`/`queryEvents` no devuelven el estado de foco | M; prefijos `CASE#`/`EVENT#` (C) | `begins_with` sobre la tabla real | — |
| Permisos IAM suficientes para cada operación | Prueba estática: cada operación de `dynamoStore` tiene su acción en el rol (`deployInfraConsistency`) | — | Ejecutar cada ruta con el rol real (en particular `ConditionCheckItem`, añadido en esta etapa; sin él el foco fallaría con AccessDenied) |

## Escenarios de eventos duplicados o estados inconsistentes revisados

1. **Dos pestañas enfocan el mismo caso.** La segunda transacción falla por `version` → se relee → el caso ya es el activo → `switched: false`. Sin duplicado. Evidencia: C (rama de relectura). Pendiente: L.
2. **SDK reintenta un foco ya confirmado.** Mismo token → DynamoDB debería responder éxito sin reaplicar (S + pendiente L/R). Si DynamoDB no lo respetara, la condición de `version` cancelaría el segundo intento y la relectura daría `switched: false`. En ese caso el cliente recibiría `switched: false` para un cambio que sí ocurrió: el dato queda bien y solo la respuesta es imprecisa.
3. **El SDK agota sus reintentos después de un commit** (500 al cliente). Si el cliente reintenta la solicitud HTTP: creación con la misma clave → 201 con `idempotent-replayed`; PATCH de subtarea → 200 idempotente; foco → `switched: false`. **Creación sin `Idempotency-Key` → caso duplicado posible.** El frontend siempre envía la clave; otros clientes deben hacerlo.
4. **Subtarea guardada sin `done`** (datos cargados por otra vía). Antes quedaba imposible de completar en DynamoDB (`<>` contra atributo inexistente es falso → 409 permanente); corregido con `attribute_not_exists`. Evidencia: M y C. Pendiente: L.
5. **Eventos antiguos escritos por clientes** vía el `POST /events` retirado: no se migran. Pueden tener `occurredAt` arbitrario y, en teoría, ocupar un `eventId` determinista (→ 409 controlado, sin estado a medias).
6. **Estado de foco que apunta a un caso inexistente:** no ocurre porque no hay borrado de casos. Si se añade borrado, debe actualizar o limpiar `STATE#focus` en la misma transacción.

## Cómo cerrar lo pendiente

- **DynamoDB Local:** `DYNAMODB_LOCAL_ENDPOINT=http://127.0.0.1:8000 npm test` ejecuta la suite de contrato completa (incluidos los escenarios de foco y de subtarea sin `done`). Falta añadir una prueba de interleaving real (dos clientes que leen el mismo `version` antes de escribir), que la suite actual no cubre.
- **DynamoDB real (cuenta de prueba, autorizada por el propietario):** recorrer todas las rutas con el rol desplegado; repetir en paralelo `POST /cases/{id}/focus` y `PATCH` de la misma subtarea; revisar en CloudWatch los 409 y los `TransactionConflict`.
