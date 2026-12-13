# Coordinación pendiente con P4 (frontend)

> Estado: PENDIENTE de acordar con P4. **No se ha modificado el proyecto de P4.** Este documento
> solo registra los dos puntos que deben alinearse entre el backend integrado (rama `integration`)
> y el frontend (`feature/frontend`).

## 1. Dispersión (`contextSwitches`) — alinear al contrato congelado E7

**Situación.** El backend integrado implementa el indicador de dispersión según el contrato
congelado en esta integración (Req 5, decisión E7). El frontend tiene su propia copia de la
lógica en `src/utils/analytics.ts` (`computeContextSwitchesIndicator`), que difiere.

**Diferencias concretas a alinear en P4:**
- **Umbral `< 4`:** P4 marca `insufficientData` si hay menos de 4 `context_switch`. El contrato
  lo elimina: `insufficientData` solo si hay **cero** `context_switch` con `caseId`; con 1+, el
  valor puede ser 0 válido.
- **Una ventana por evento vs por instante:** P4 abre una ventana por cada evento. El contrato
  cuenta **una ventana por instante de inicio distinto** (`occurredAt` único), para que eventos
  simultáneos no inflen el indicador. Caso de referencia E7 → `value = 1`.
- **Pertenencia a la ventana:** por `occurredAt` en `[inicio, inicio+20min]` (borde derecho
  inclusivo), evaluando todos los eventos, no solo los posteriores en el array.

**Acción P4:** replicar exactamente el algoritmo del backend (o consumir siempre el valor del
backend en modo real y reservar la copia local solo para el mock). Ejemplos de contrato: E1–E7
en `tests/contextSwitches.test.js` del backend.

## 2. Campo nuevo `bottlenecks` en la respuesta de `/analytics`

**Situación.** El backend ahora devuelve un campo adicional `bottlenecks` en
`Analytics_Indicators`. Es **aditivo**: P4 no se rompe (TypeScript ignora campos extra en runtime,
y `unwrapEnvelope` solo extrae `data`). Pero P4 no lo tipa ni lo muestra todavía.

**Forma del campo:**
```json
"bottlenecks": {
  "status": "insufficient_data | no_pressure_observed | inconclusive | pressure_observed",
  "totalContextSwitches": 0,
  "activeHours": 0,
  "interruptionsByHour": [ { "hourLocal": 13, "count": 3 } ],
  "peakHours": [ { "hourLocal": 13, "count": 3 } ],
  "peakConcentrationPct": 75,
  "stalledCaseCount": 2,
  "pressureNote": "..."
}
```

**Acción P4 (si se decide mostrarlo):** añadir el tipo `Bottlenecks` a `src/types/triaje.ts` e
incorporarlo en `AnalyticsIndicators`, y una tarjeta/panel que represente el `status` y las
franjas pico. Presentarlo como **patrón observado**, no como causa (respetar `pressureNote`).

**Si no hay tiempo de UI:** dejar el campo sin consumir. No requiere cambios en P4 y no rompe nada.

## 3. Nota de contrato: `displayTimezone` ahora es por usuario

El valor de `displayTimezone` en la respuesta pasó de ser una constante global a la **zona
efectiva del usuario** (resuelta por `resolveUserTimeZone`). El nombre del campo no cambió, así
que P4 sigue leyéndolo igual; solo debe saber que el valor puede variar por usuario cuando exista
gestión de perfiles.
