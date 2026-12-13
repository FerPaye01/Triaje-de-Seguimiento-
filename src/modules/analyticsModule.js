const { ok, fail } = require('../http');
// date-fns-tz v3 API: fromZonedTime / toZonedTime (reemplazan a zonedTimeToUtc / utcToZonedTime de v2).
const { fromZonedTime, toZonedTime } = require('date-fns-tz');
const { isValid, parseISO, differenceInMinutes } = require('date-fns');

async function compute(event, store, ctx) {
  try {
    const userId = ctx.demoUserId;

    // now inyectable: timestamp en milisegundos (epoch). En produccion usa Date.now();
    // en pruebas se inyecta ctx.now para resultados deterministas. Uso uniforme en todo el modulo.
    const nowMs = ctx.now != null ? ctx.now : Date.now();

    // Obtener casos y eventos
    const cases = await store.queryCases(userId);
    const events = await store.queryEvents(userId);

    // Ordenar eventos por occurredAt ascendente, desempate por eventId
    const sortedEvents = [...events].sort((a, b) => {
      const timeDiff = new Date(a.occurredAt) - new Date(b.occurredAt);
      if (timeDiff !== 0) return timeDiff;
      return (a.eventId || '').localeCompare(b.eventId || '');
    });

    // Filtrar solo eventos de hoy para el calculo.
    // NOTA (Etapa 2 / D1): el corte de dia se calcula aqui con la hora LOCAL DEL SERVIDOR,
    // no con la zona del usuario. Esto se corrige en la Etapa 2 (limites diarios en zona del
    // usuario). En Etapa 1 solo hacemos now inyectable y el fix de imports (D6).
    const nowDate = new Date(nowMs);
    const todayStart = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate());
    const recentEvents = sortedEvents.filter(e => new Date(e.occurredAt) >= todayStart);

    // Calcular indicadores
    const contextSwitches = calculateContextSwitches(recentEvents, ctx);
    const focusIndex = calculateFocusIndex(recentEvents, ctx);
    const resolvedVsStalled = calculateResolvedVsStalled(cases, ctx, nowMs);
    const hourlyChart = calculateHourlyChart(recentEvents, ctx);

    return ok({
      contextSwitches,
      focusIndex,
      resolvedVsStalled,
      hourlyChart,
      displayTimezone: ctx.displayTimezone,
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

function calculateContextSwitches(events, ctx) {
  try {
    const contextSwitchEvents = events.filter(e => e.eventType === 'context_switch');
    
    if (contextSwitchEvents.length < 4) {
      return { value: 0, insufficientData: true };
    }

    // Ordenar por occurredAt
    const sorted = [...contextSwitchEvents].sort((a, b) => 
      new Date(a.occurredAt) - new Date(b.occurredAt)
    );

    let dispersionWindows = 0;
    const windowSize = 20; // minutos

    // Ventana deslizante
    for (let i = 0; i < sorted.length; i++) {
      const startTime = new Date(sorted[i].occurredAt);
      const endTime = new Date(startTime.getTime() + windowSize * 60000);
      
      const distinctCases = new Set();
      
      // Contar casos distintos en la ventana
      for (let j = i; j < sorted.length; j++) {
        const eventTime = new Date(sorted[j].occurredAt);
        if (eventTime > endTime) break;
        
        if (sorted[j].caseId) {
          distinctCases.add(sorted[j].caseId);
        }
      }

      if (distinctCases.size > 3) {
        dispersionWindows++;
      }
    }

    return {
      value: dispersionWindows,
      insufficientData: false,
    };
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

function calculateHourlyChart(events, ctx) {
  try {
    const timeZone = ctx.displayTimezone;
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

module.exports = { compute, buildNumericSummary };
