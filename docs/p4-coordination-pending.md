# Coordinación con P4 (frontend) — CERRADA

> Estado: **resuelta en la rama `integration`.** El frontend de P4 (`feature/frontend`, último commit
> `9e38991`) se importó bajo `frontend/` en `8e2d2d0` y los tres puntos que estaban pendientes se
> implementaron sobre esa base. `feature/frontend` se conserva intacta como referencia; no requiere merge.
> Validado con un recorrido E2E en la UI contra el backend local (`dev-server.js`).

## 1. Dispersión (`contextSwitches`) alineada al contrato E7 — RESUELTO

- `frontend/src/utils/analytics.ts` (`computeContextSwitchesIndicator`) replica el algoritmo del backend
  (commit `3c38287`): `insufficientData` solo con cero `context_switch`; una ventana por instante de inicio
  distinto; pertenencia por `occurredAt` en `[inicio, inicio+20min]`.
- En modo real la UI muestra el valor del backend; la copia local solo se usa en modo mock.
- La pista de "Datos insuficientes" ya no cita la regla eliminada del mínimo de 4 cambios (`ceddb92`).

## 2. Campo `bottlenecks` en `/analytics` — RESUELTO

- Tipo `Bottlenecks` en `frontend/src/types/triaje.ts`, opcional en `AnalyticsIndicators` (aditivo).
- Panel "Presión operativa" (`BottlenecksPanel` en `AnalyticsSidePanels.tsx`, commit `bb139f2`) con estado,
  cambios de contexto, casos estancados, franjas pico y la `pressureNote` del backend (patrón observado,
  no causalidad). Pruebas en `frontend/src/utils/bottlenecks.test.ts`.

## 3. `displayTimezone` por usuario — SIN CAMBIOS REQUERIDOS

El nombre del campo no cambió; la UI muestra la zona que devuelve el backend (verificado en el recorrido
E2E y con una respuesta simulada `America/Lima`).
