const { ok, fail } = require('../http');
// date-fns-tz v3 API: fromZonedTime / toZonedTime (reemplazan a zonedTimeToUtc / utcToZonedTime de v2).
const { fromZonedTime, toZonedTime } = require('date-fns-tz');
const { isValid, parseISO, startOfDay, addDays } = require('date-fns');
const { resolveUserTimeZone } = require('../user/resolveUserTimeZone');

/**
 * Limites del dia local del usuario, expresados en UTC, para un instante `nowMs`.
 * Calcula el inicio del dia en la zona del usuario y suma 1 dia CALENDARIO (no 24h fijas),
 * de modo que dias de 23/25h por DST quedan cubiertos correctamente. Devuelve epoch ms.
 * Intervalo semiabierto previsto por el consumidor: [startUtcMs, endUtcMs).
 */
function dayBoundsUtcMs(nowMs, timeZone) {
  const localNow = toZonedTime(nowMs, timeZone);
  const localStart = startOfDay(localNow);
  const localNextStart = addDays(localStart, 1);
  return {
    startUtcMs: fromZonedTime(localStart, timeZone).getTime(),
    endUtcMs: fromZonedTime(localNextStart, timeZone).getTime(),
  };
}

async function compute(event, store, ctx) {
  try {
    const userId = ctx.demoUserId;

    // now inyectable: timestamp en milisegundos (epoch). En produccion usa Date.now();
    // en pruebas se inyecta ctx.now para resultados deterministas. Uso uniforme en todo el modulo.
    const nowMs = ctx.now != null ? ctx.now : Date.now();

    // Zona horaria EFECTIVA del usuario (no global). Una sola zona por request, usada en
    // el filtro diario y en el grafico horario para que representen el mismo periodo.
    const timeZone = resolveUserTimeZone(userId, ctx);

    // Obtener casos y eventos
    const cases = await store.queryCases(userId);
    const events = await store.queryEvents(userId);

    // Ordenar eventos por occurredAt ascendente, desempate por eventId
    // Defensivo: descartar eventos con occurredAt no parseable (datos antiguos o corruptos) y
    // comparar eventId como string. Antes, un solo eventId no-string tumbaba /analytics y
    // /recommendations con 500 de forma permanente.
    const sortedEvents = events
      .filter((e) => e && Number.isFinite(Date.parse(e.occurredAt)))
      .sort((a, b) => {
        const timeDiff = Date.parse(a.occurredAt) - Date.parse(b.occurredAt);
        if (timeDiff !== 0) return timeDiff;
        return String(a.eventId ?? '').localeCompare(String(b.eventId ?? ''));
      });

    // Ventana del DIA del usuario: limites calculados en SU zona horaria y convertidos a UTC.
    // Intervalo semiabierto [inicio, fin): un evento exactamente a las 00:00 del dia siguiente
    // local NO cuenta hoy. Todos los indicadores diarios usan el mismo recentEvents.
    const { startUtcMs, endUtcMs } = dayBoundsUtcMs(nowMs, timeZone);
    const recentEvents = sortedEvents.filter(e => {
      const t = Date.parse(e.occurredAt);
      return t >= startUtcMs && t < endUtcMs;
    });

    // Calcular indicadores (hourlyChart usa la zona efectiva explicita, no una global)
    const contextSwitches = calculateContextSwitches(recentEvents, ctx);
    const focusIndex = calculateFocusIndex(recentEvents, ctx);
    const resolvedVsStalled = calculateResolvedVsStalled(cases, ctx, nowMs);
    const hourlyChart = calculateHourlyChart(recentEvents, timeZone);
    // bottlenecks (P3): aditivo; usa recentEvents (dia) y el conteo de estancados ya calculado.
    const bottlenecks = computeBottlenecks(recentEvents, resolvedVsStalled.stalled, timeZone);

    return ok({
      contextSwitches,
      focusIndex,
      resolvedVsStalled,
      hourlyChart,
      bottlenecks,
      displayTimezone: timeZone,
    });
  } catch (err) {
    console.error('analyticsModule.compute error:', err);
    return fail(500, 'INTERNAL_ERROR', 'failed to compute analytics');
  }
}

function buildNumericSummary(analyticsIndicators, openCasesCount) {
  return {
    contextSwitches: analyticsIndicators.contextSwitches.value,
    focusBlocks: analyticsIndicators.focusIndex.focusBlocks,
    subtasksInBlocks: analyticsIndicators.focusIndex.subtasksInBlocks,
    resolved: analyticsIndicators.resolvedVsStalled.resolved,
    stalled: analyticsIndicators.resolvedVsStalled.stalled,
    openCases: openCasesCount,
    thresholdMinutes: analyticsIndicators.resolvedVsStalled.thresholdMinutes,
  };
}

// ============ Funciones de cálculo ============

/**
 * Bottlenecks — patron de presion operativa observado (aporte de P3; estaba en el plan original:
 * "cruzar casos estancados con la distribucion horaria de interrupciones").
 *
 * ALCANCE: opera sobre la ventana del DIA del usuario (recentEvents), igual que el resto de
 * indicadores diarios. "Interrupciones" = solo eventos context_switch. Analisis a nivel de
 * jornada: NO atribuye casos estancados a interrupciones concretas.
 *
 * HONESTIDAD: es un patron OBSERVADO, no causalidad ni correlacion estadistica demostrada.
 *
 * Cuatro estados (cascada, primer match gana):
 *   insufficient_data    -> no hay eventos en la ventana (nada que evaluar)
 *   pressure_observed    -> hay context_switch Y casos estancados
 *   inconclusive         -> hay casos estancados pero NINGUN context_switch (no se puede
 *                           evaluar coexistencia; el estancamiento sigue siendo real)
 *   no_pressure_observed -> hay eventos y no hay casos estancados
 *
 * @param {Array} recentEvents eventos ya filtrados a la ventana del dia (incluye todos los tipos)
 * @param {number} stalledCaseCount conteo de casos estancados (de resolvedVsStalled, mismo now/umbral)
 * @param {string} timeZone zona efectiva del usuario
 */
function computeBottlenecks(recentEvents, stalledCaseCount, timeZone) {
  const pressureNote =
    'Este indicador identifica la coexistencia de cambios de contexto y casos estancados; ' +
    'no demuestra causalidad ni correlacion estadistica.';

  // Interrupciones (context_switch) agrupadas por hora local.
  const byHour = new Map();
  for (const e of recentEvents) {
    if (e.eventType !== 'context_switch') continue;
    const h = toZonedTime(parseISO(e.occurredAt), timeZone).getHours();
    byHour.set(h, (byHour.get(h) || 0) + 1);
  }
  const interruptionsByHour = [...byHour.entries()]
    .map(([hourLocal, count]) => ({ hourLocal, count }))
    .sort((a, b) => a.hourLocal - b.hourLocal);
  const totalContextSwitches = interruptionsByHour.reduce((acc, x) => acc + x.count, 0);
  const activeHours = interruptionsByHour.length;

  // Franjas pico (todas las que comparten el maximo) y % concentrado en ellas.
  let peakHours = [];
  let peakConcentrationPct = 0;
  if (totalContextSwitches > 0) {
    const maxCount = Math.max(...interruptionsByHour.map((x) => x.count));
    peakHours = interruptionsByHour.filter((x) => x.count === maxCount);
    const peakTotal = peakHours.reduce((acc, x) => acc + x.count, 0);
    peakConcentrationPct = Math.round((peakTotal / totalContextSwitches) * 1000) / 10;
  }

  // Estado (cascada).
  let status;
  if (recentEvents.length === 0) {
    status = 'insufficient_data';
  } else if (stalledCaseCount > 0 && totalContextSwitches > 0) {
    status = 'pressure_observed';
  } else if (stalledCaseCount > 0 && totalContextSwitches === 0) {
    status = 'inconclusive';
  } else {
    status = 'no_pressure_observed';
  }

  return {
    status,
    totalContextSwitches,
    activeHours,
    interruptionsByHour,
    peakHours,
    peakConcentrationPct,
    stalledCaseCount,
    pressureNote,
  };
}

const CONTEXT_SWITCH_WINDOW_MS = 20 * 60 * 1000;

/**
 * Indicador de Dispersion por Cambios de Contexto. Contrato congelado (Req 5, decision E7):
 *  - Solo participan eventos context_switch con caseId. Otros tipos se excluyen.
 *  - Una ventana por cada INSTANTE DE INICIO DISTINTO (occurredAt unico), no por evento:
 *    varios eventos simultaneos abren UNA sola ventana (evita inflar por simultaneidad).
 *  - Pertenencia a la ventana [inicio, inicio + 20min] por occurredAt, con borde derecho
 *    inclusivo (<=), sin importar el orden del array. Los eventos simultaneos al inicio SI
 *    participan en el conteo de casos distintos de esa ventana.
 *  - Dispersion si la ventana tiene MAS DE 3 caseId distintos (>= 4). value = n.o de ventanas.
 *  - insufficientData: true solo si NO hay ningun context_switch (con caseId). Con 1+ eventos,
 *    insufficientData=false y value puede ser 0 (ausencia de dispersion observada, resultado valido).
 */
function calculateContextSwitches(events, ctx) {
  try {
    // Solo context_switch con caseId (Req 5.2: case_created y demas tipos no cuentan).
    const switches = (events || []).filter(
      (e) => e && e.eventType === 'context_switch' && e.caseId
    );

    if (switches.length === 0) {
      return { value: 0, insufficientData: true };
    }

    // Timestamps epoch (ms) de cada context_switch.
    const points = switches.map((e) => ({ t: Date.parse(e.occurredAt), caseId: e.caseId }));

    // Instantes de inicio DISTINTOS (una ventana por timestamp unico).
    const distinctStarts = [...new Set(points.map((p) => p.t))].sort((a, b) => a - b);

    let dispersionWindows = 0;
    for (const start of distinctStarts) {
      const end = start + CONTEXT_SWITCH_WINDOW_MS;
      const distinctCases = new Set();
      // Pertenencia por timestamp en [start, end] (borde derecho inclusivo), todos los eventos.
      for (const p of points) {
        if (p.t >= start && p.t <= end) {
          distinctCases.add(p.caseId);
        }
      }
      if (distinctCases.size > 3) {
        dispersionWindows += 1;
      }
    }

    return { value: dispersionWindows, insufficientData: false };
  } catch (err) {
    console.error('calculateContextSwitches error:', err);
    return { value: 0, insufficientData: true };
  }
}

function calculateFocusIndex(events, ctx) {
  try {
    // Filtrar eventos relevantes y ordenar
    const relevantEvents = events.filter(e => 
      e.eventType === 'subtask_completed' || e.eventType === 'context_switch'
    ).sort((a, b) => {
      const timeDiff = new Date(a.occurredAt) - new Date(b.occurredAt);
      if (timeDiff !== 0) return timeDiff;
      return (a.eventId || '').localeCompare(b.eventId || '');
    });

    let focusBlocks = 0;
    let subtasksInBlocks = 0;
    let currentBlock = [];
    let currentCaseId = null;

    for (const event of relevantEvents) {
      if (event.eventType === 'context_switch') {
        // Finalizar bloque actual si existe
        if (currentBlock.length >= 2) {
          focusBlocks++;
          subtasksInBlocks += currentBlock.length;
        }
        currentBlock = [];
        currentCaseId = event.caseId;
      } else if (event.eventType === 'subtask_completed') {
        if (currentCaseId === null || event.caseId === currentCaseId) {
          // Mismo caso, agregar al bloque
          currentBlock.push(event);
          currentCaseId = event.caseId;
        } else {
          // Caso diferente, finalizar bloque
          if (currentBlock.length >= 2) {
            focusBlocks++;
            subtasksInBlocks += currentBlock.length;
          }
          currentBlock = [event];
          currentCaseId = event.caseId;
        }
      }
    }

    // Verificar el último bloque
    if (currentBlock.length >= 2) {
      focusBlocks++;
      subtasksInBlocks += currentBlock.length;
    }

    return {
      focusBlocks,
      subtasksInBlocks,
      insufficientData: relevantEvents.length < 2,
    };
  } catch (err) {
    console.error('calculateFocusIndex error:', err);
    return { focusBlocks: 0, subtasksInBlocks: 0, insufficientData: true };
  }
}

function calculateResolvedVsStalled(cases, ctx, nowMs) {
  try {
    const now = new Date(nowMs != null ? nowMs : Date.now());
    const thresholdMs = ctx.stalledThresholdMinutes * 60000;

    let resolved = 0;
    let stalled = 0;

    for (const caseItem of cases) {
      if (caseItem.status === 'resolved') {
        resolved++;
      } else if (caseItem.status === 'open' && caseItem.updatedAt) {
        const updatedAt = new Date(caseItem.updatedAt);
        const ageMs = now - updatedAt;
        if (ageMs > thresholdMs) {
          stalled++;
        }
      }
    }

    return {
      resolved,
      stalled,
      thresholdMinutes: ctx.stalledThresholdMinutes,
    };
  } catch (err) {
    console.error('calculateResolvedVsStalled error:', err);
    return { resolved: 0, stalled: 0, thresholdMinutes: ctx.stalledThresholdMinutes };
  }
}

function calculateHourlyChart(events, timeZone) {
  try {
    const hourlyCounts = {};

    for (const event of events) {
      try {
        const utcDate = parseISO(event.occurredAt);
        if (!isValid(utcDate)) continue;

        const localDate = toZonedTime(utcDate, timeZone);
        const hourLocal = localDate.getHours();

        hourlyCounts[hourLocal] = (hourlyCounts[hourLocal] || 0) + 1;
      } catch (err) {
        console.warn('Error processing event for hourly chart:', err);
      }
    }

    // Convertir a array y ordenar por hora
    const chart = Object.entries(hourlyCounts)
      .map(([hourLocal, count]) => ({
        hourLocal: parseInt(hourLocal, 10),
        count,
      }))
      .sort((a, b) => a.hourLocal - b.hourLocal);

    return chart;
  } catch (err) {
    console.error('calculateHourlyChart error:', err);
    return [];
  }
}

module.exports = { compute, buildNumericSummary, calculateContextSwitches, calculateFocusIndex, computeBottlenecks };
