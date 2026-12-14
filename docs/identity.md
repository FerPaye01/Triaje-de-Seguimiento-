# Identidad, cambios de contexto y publicación

## Estado actual: identidad demo compartida

- No hay autenticación. Todas las solicitudes se atribuyen a **una sola identidad**: `ctx.demoUserId` (variable `DEMO_USER_ID`, por defecto `demo-user-001`).
- Por eso **todos los casos, eventos y cambios de contexto pertenecen a esa identidad compartida**. Dos personas que usen la app a la vez comparten el mismo caso activo: lo que abre una cuenta como cambio de contexto de la otra, y los indicadores mezclan la actividad de ambas.
- Cualquiera que conozca la URL de la API puede leer y modificar todos los casos y generar cambios de contexto (`POST /cases/{caseId}/focus`) a nombre de esa identidad.

**La API no está preparada para publicación pública.** Antes de exponerla fuera de una demo controlada hace falta autenticación y autorización por usuario (además de los puntos de costo de `aws-audit.md`).

## Por qué la arquitectura no dificulta añadir autenticación

| Aspecto | Situación |
|---|---|
| Origen del `userId` | Un solo punto: `getContext()` → `ctx.demoUserId`. Ningún módulo lo toma del body, de cabeceras ni de la ruta. Lo comprueba, por ejemplo, `focus: el body no puede fijar eventId, occurredAt, eventType ni caseId del evento` (un `userId` en el body se ignora) |
| Aislamiento de datos | Todas las claves están particionadas por usuario: `PK = USER#<userId>` para casos, eventos y estado de foco. Todas las operaciones del store actúan sobre un `userId` concreto (como argumento o como campo del item que escriben) |
| Caso activo | `STATE#focus` es por usuario. Con usuarios reales cada persona tiene su propio caso activo; sus pestañas y dispositivos se comportan como hoy las pestañas |
| Idempotencia | El `caseId` derivado de `Idempotency-Key` incluye el `userId` en el hash: dos usuarios con la misma clave no colisionan |
| Eventos | Solo los genera el backend, con el `userId` del contexto: no hay forma de que un cliente escriba eventos de otro usuario |

## Cambio mínimo previsto al introducir autenticación (no implementado)

1. Autorizador JWT en API Gateway (p. ej. Cognito) en todas las rutas salvo `GET /health`.
2. En `handler.js`, tomar la identidad del claim verificado (`event.requestContext.authorizer.jwt.claims.sub`) y ponerla en el contexto de la solicitud en lugar de `DEMO_USER_ID`. Conviene renombrar `ctx.demoUserId` a `ctx.userId` en ese momento.
3. Si falta la identidad: `401` antes de llegar a los módulos.
4. Restringir CORS al origen del frontend y enviar el token desde `api.ts`.
5. Datos existentes: pertenecen a `demo-user-001`; decidir si se migran o se descartan.
