# ADR-001 — Los eventos de actividad los genera solo el backend

- **Estado:** aceptada (etapa 2 de endurecimiento, rama `integration`).
- **Reemplaza:** el diseño en que el frontend enviaba `context_switch` a `POST /events` (requirements.md Req 4.1, 4.5, 10.3 y tabla de responsabilidades; design.md "POST /events"; tasks.md 4.1, 4.2 y 9.2). Esos textos se conservan y se anotan como reemplazados en la etapa 4.

## Contexto

`POST /events` aceptaba los tres tipos de evento, con `eventId` y `occurredAt` elegidos por el cliente. Sin autenticación, cualquier cliente podía:

- fabricar `case_created` o `subtask_completed` sin el cambio de negocio correspondiente;
- fijar `occurredAt` en cualquier instante y alterar la ventana del día, la dispersión y el índice de enfoque;
- ocupar un `eventId` que luego el backend necesitaba (colisión P2).

Se descartó limitar `POST /events` a `context_switch` con control de desfase de reloj: seguiría aceptando hora y contenido del cliente.

## Decisión

1. Se retira `POST /events` (router, `eventsModule`, ruta de API Gateway, cliente y mock).
2. Nueva ruta `POST /cases/{caseId}/focus`. El cliente solo informa qué caso abrió; el backend guarda el caso activo por usuario (`STATE#focus`) y registra `context_switch` **solo si el caso cambia**, con `eventId` y `occurredAt` del servidor.
3. `POST /cases` deja el caso creado como activo, sin `context_switch`.
4. Todas las marcas de tiempo de una solicitud salen de un solo reloj (`src/clock.js`).

## Verificación de la semántica del indicador

Antes del cambio, el frontend emitía `context_switch` cada vez que el caso seleccionado **en esa pestaña** cambiaba, incluida la primera selección tras recargar la página.

| Situación | Antes | Ahora | Valoración |
|---|---|---|---|
| A → B → A en una pestaña | 3 eventos | 3 eventos | igual |
| Re-abrir el caso ya abierto | sin evento | sin evento | igual |
| Recargar y abrir el mismo caso que estaba activo | 1 evento | sin evento | ahora correcto: no hubo cambio |
| Crear B estando en A y volver a A | 1 evento (A) | 1 evento (A) | igual (por eso la creación fija el caso activo) |
| Pestaña 1 en A, pestaña 2 abre B, pestaña 1 vuelve a hacer clic en A | 2 eventos (A, B): la pestaña 1 creía seguir en A | 3 eventos (A, B, A) | ahora correcto: el usuario volvió de B a A |
| Pestaña 1 en B, pestaña 2 abre B | 2 eventos (uno por pestaña) | 1 evento | ahora correcto: el usuario ya estaba en B |
| Reintento de red de un mismo cambio | sin duplicado (eventId reutilizado) | sin duplicado (estado ya actualizado) | igual |

Efecto sobre los indicadores (Req 5 y 6): solo desaparecen eventos de re-enfoque del mismo caso. Para la dispersión, ninguna ventana pierde un caso distinto: si el caso A estaba activo sin interrupción entre su `context_switch` previo y el re-enfoque, cualquier ventana que contenga el re-enfoque y empiece en otro evento contiene también el `context_switch` previo de A. Solo dejan de existir las ventanas que empezaban en el re-enfoque. Para el índice de enfoque, un re-enfoque del mismo caso ya no corta un bloque. Ambos efectos acercan el resultado a la definición de "cambio de caso activo".

## Concurrencia y varias pestañas

- El caso activo es por usuario. Dos pestañas que enfocan el mismo caso a la vez producen un solo `context_switch`. Evidencia: la lógica con `memoryStore` (prueba `focus: dos pestanas enfocan el mismo caso a la vez`, que en memoria se ejecuta en serie) y la rama de relectura de `dynamoStore` con respuestas simuladas; el intercalado real en DynamoDB está pendiente.
- Focos simultáneos a casos distintos: la transacción condiciona el estado a la `version` leída; si otra solicitud lo cambió, se relee y se decide otra vez (hasta 3 intentos en total, después `409 CONFLICT`). Cada cambio confirmado queda registrado y el caso activo final coincide con el `context_switch` más reciente (salvo que lo último haya sido crear un caso, que deja activo el caso creado).
- `occurredAt` nunca es anterior ni igual al `context_switch` previo (`activeSince + 1 ms` si el reloj de la instancia va atrasado), así el orden por tiempo coincide con el orden de confirmación. La creación de un caso no modifica `activeSince` (corrección de la etapa 4: antes lo sobrescribía con su propia hora, y una instancia con el reloj atrasado podía hacer retroceder esa base).
- Dentro de una pestaña, `focusQueue.ts` envía los focos en orden de clic; sin la cola, dos clics rápidos podrían llegar invertidos y dejar activo un caso que ya no está en pantalla.
- Límite conocido: entre pestañas el orden es el de llegada al servidor. Si dos pestañas enfocan casos distintos en el mismo instante, el que llega último queda activo; es la percepción correcta del servidor, pero no necesariamente la de la persona.

## Consecuencias

- Se cierra la falsificación de eventos y de `occurredAt` desde el cliente (riesgo R-EV, sondas P3–P5 de la auditoría).
- Riesgo residual sin autenticación: cualquiera con la URL puede llamar `POST /cases/{caseId}/focus` para casos existentes y generar cambios de contexto reales del usuario demo. Se resuelve con autenticación por usuario, requisito para cualquier publicación pública.
- Un stack ya desplegado conserva `POST /events` hasta que se actualice; al actualizarlo CloudFormation borra `EventsRoute` y crea `FocusRoute`. No se ejecutó ningún despliegue.
- Los eventos antiguos escritos por clientes permanecen en la tabla; no se migran.

## Pruebas

Qué demuestra cada nivel de prueba y qué queda pendiente de DynamoDB Local o real: `docs/store-guarantees.md`. Las pruebas con `memoryStore` no ejecutan solicitudes intercaladas; la concurrencia real en DynamoDB no está verificada.

- `tests/focusModule.test.js` (semántica, pestañas, reloj, validaciones, analítica).
- `tests/storeContract.shared.js` (mismos escenarios en memoria y, con `DYNAMODB_LOCAL_ENDPOINT`, en DynamoDB Local; esta última no se ejecutó porque DynamoDB Local no está instalado).
- `tests/dynamoStoreCommands.test.js` (comandos y manejo de cada cancelación de transacción).
- `frontend/src/services/api.test.ts`, `frontend/src/services/focusQueue.test.ts`.
- Recorrido en navegador (Edge headless contra `dev-server.js`): pasos 5.1–5.5, incluida una segunda pestaña.
