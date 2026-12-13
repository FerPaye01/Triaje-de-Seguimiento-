import { DISPLAY_TIMEZONE, STALLED_THRESHOLD_MINUTES } from '../config/config';
import type {
  ActivityEvent,
  AnalyticsIndicators,
  CaseItem,
  CaseSummary,
  ContextSwitchesIndicator,
  FocusIndexIndicator,
  HourlyChartBucket,
  NumericSummary,
  ResolvedVsStalledIndicator,
} from '../types/triaje';
import { getLocalHourInTimezone } from './time';

const TWENTY_MINUTES_MS = 20 * 60 * 1000;

export function sortEventsChronologically<T extends Pick<ActivityEvent, 'occurredAt' | 'eventId'>>(
  events: T[]
): T[] {
  return [...events].sort((a, b) => {
    const timeDiff = Date.parse(a.occurredAt) - Date.parse(b.occurredAt);
    if (timeDiff !== 0) return timeDiff;
    return String(a.eventId).localeCompare(String(b.eventId));
  });
}

export function computeContextSwitchesIndicator(
  events: ActivityEvent[]
): ContextSwitchesIndicator {
  // Contrato congelado E7 (alineado con el backend, src/modules/analyticsModule.js):
  //  - solo context_switch con caseId
  //  - insufficientData solo si NO hay ningun context_switch (se elimino el umbral < 4)
  //  - UNA ventana por instante de inicio distinto (occurredAt unico), no una por evento:
  //    eventos simultaneos no inflan el indicador
  //  - pertenencia por occurredAt en [inicio, inicio+20min] (borde derecho inclusivo <=)
  const switchEvents = events.filter(
    (ev) => ev && ev.eventType === 'context_switch' && ev.caseId
  );

  if (switchEvents.length === 0) {
    return { value: 0, insufficientData: true };
  }

  const points = switchEvents.map((ev) => ({ t: Date.parse(ev.occurredAt), caseId: ev.caseId }));
  const distinctStarts = Array.from(new Set(points.map((p) => p.t))).sort((a, b) => a - b);

  let dispersionWindows = 0;
  for (const start of distinctStarts) {
    const end = start + TWENTY_MINUTES_MS;
    const distinctCases = new Set<string>();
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
}

export function computeFocusIndexIndicator(events: ActivityEvent[]): FocusIndexIndicator {
  const ordered = sortEventsChronologically(
    events.filter(
      (ev) =>
        ev &&
        (ev.eventType === 'subtask_completed' || ev.eventType === 'context_switch')
    )
  );

  const totalSubtaskCompleted = ordered.filter(
    (ev) => ev.eventType === 'subtask_completed'
  ).length;

  if (totalSubtaskCompleted < 2) {
    return {
      focusBlocks: 0,
      subtasksInBlocks: 0,
      insufficientData: true,
    };
  }

  let focusBlocks = 0;
  let subtasksInBlocks = 0;
  let currentCaseId: string | null = null;
  let runLength = 0;

  const flushRun = () => {
    if (runLength >= 2) {
      focusBlocks += 1;
      subtasksInBlocks += runLength;
    }
    currentCaseId = null;
    runLength = 0;
  };

  for (const ev of ordered) {
    if (ev.eventType === 'context_switch') {
      flushRun();
      continue;
    }

    if (ev.eventType === 'subtask_completed') {
      if (ev.caseId && ev.caseId === currentCaseId) {
        runLength += 1;
      } else {
        flushRun();
        currentCaseId = ev.caseId || null;
        runLength = currentCaseId ? 1 : 0;
      }
    }
  }

  flushRun();

  return {
    focusBlocks,
    subtasksInBlocks,
    insufficientData: false,
  };
}

export function isCaseStalled(
  caseItem: Pick<CaseItem | CaseSummary, 'status' | 'updatedAt'> | null | undefined,
  nowMs: number = Date.now(),
  thresholdMinutes: number = STALLED_THRESHOLD_MINUTES
): boolean {
  if (!caseItem || caseItem.status !== 'open') return false;
  const updatedMs = Date.parse(caseItem.updatedAt);
  if (Number.isNaN(updatedMs)) return false;
  return updatedMs < nowMs - thresholdMinutes * 60 * 1000;
}

export type ExclusiveCaseBucket = 'open' | 'stalled' | 'resolved';

/**
 * Clasifica cada caso en exactamente un único estado visible:
 * - 'resolved': casos resueltos
 * - 'stalled': casos abiertos sin actualización más allá del umbral
 * - 'open': casos abiertos recientes que no están estancados
 */
export function getCaseLampBucket(
  caseItem: Pick<CaseItem | CaseSummary, 'status' | 'updatedAt'>,
  nowMs: number = Date.now(),
  thresholdMinutes: number = STALLED_THRESHOLD_MINUTES
): ExclusiveCaseBucket {
  if (caseItem.status === 'resolved') return 'resolved';
  if (isCaseStalled(caseItem, nowMs, thresholdMinutes)) return 'stalled';
  return 'open';
}

export function countCasesByExclusiveBucket(
  cases: Array<Pick<CaseItem | CaseSummary, 'status' | 'updatedAt'>>,
  nowMs: number = Date.now(),
  thresholdMinutes: number = STALLED_THRESHOLD_MINUTES
): { all: number; open: number; stalled: number; resolved: number; needsAttention: number } {
  let open = 0;
  let stalled = 0;
  let resolved = 0;

  for (const c of cases) {
    const bucket = getCaseLampBucket(c, nowMs, thresholdMinutes);
    if (bucket === 'resolved') {
      resolved += 1;
    } else if (bucket === 'stalled') {
      stalled += 1;
    } else {
      open += 1;
    }
  }

  return {
    all: cases.length,
    open,
    stalled,
    resolved,
    needsAttention: open + stalled,
  };
}

export function computeResolvedVsStalledIndicator(
  cases: Array<Pick<CaseItem | CaseSummary, 'status' | 'updatedAt'>>,
  nowMs: number = Date.now(),
  thresholdMinutes: number = STALLED_THRESHOLD_MINUTES
): ResolvedVsStalledIndicator {
  let resolved = 0;
  let stalled = 0;

  for (const c of cases) {
    if (c.status === 'resolved') {
      resolved += 1;
    } else if (isCaseStalled(c, nowMs, thresholdMinutes)) {
      stalled += 1;
    }
  }

  return {
    resolved,
    stalled,
    thresholdMinutes,
  };
}

export function computeHourlyChart(
  events: Array<Pick<ActivityEvent, 'occurredAt'>>,
  displayTimezone: string = DISPLAY_TIMEZONE
): HourlyChartBucket[] {
  const countsByHour = new Map<number, number>();

  for (const ev of events) {
    if (!ev || !ev.occurredAt) continue;
    const hourLocal = getLocalHourInTimezone(ev.occurredAt, displayTimezone);
    countsByHour.set(hourLocal, (countsByHour.get(hourLocal) || 0) + 1);
  }

  return Array.from(countsByHour.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([hourLocal, count]) => ({ hourLocal, count }));
}

export function computeAnalyticsIndicators({
  cases = [],
  events = [],
  nowMs = Date.now(),
  thresholdMinutes = STALLED_THRESHOLD_MINUTES,
  displayTimezone = DISPLAY_TIMEZONE,
}: {
  cases?: Array<Pick<CaseItem | CaseSummary, 'status' | 'updatedAt'>>;
  events?: ActivityEvent[];
  nowMs?: number;
  thresholdMinutes?: number;
  displayTimezone?: string;
}): AnalyticsIndicators {
  return {
    contextSwitches: computeContextSwitchesIndicator(events),
    focusIndex: computeFocusIndexIndicator(events),
    resolvedVsStalled: computeResolvedVsStalledIndicator(cases, nowMs, thresholdMinutes),
    hourlyChart: computeHourlyChart(events, displayTimezone),
    displayTimezone,
  };
}

export function deriveNumericSummary(
  cases: Array<Pick<CaseItem | CaseSummary, 'status'>>,
  indicators: AnalyticsIndicators
): NumericSummary {
  const openCases = cases.filter((c) => c.status === 'open').length;
  return {
    contextSwitches: indicators.contextSwitches.value,
    focusBlocks: indicators.focusIndex.focusBlocks,
    subtasksInBlocks: indicators.focusIndex.subtasksInBlocks,
    resolved: indicators.resolvedVsStalled.resolved,
    stalled: indicators.resolvedVsStalled.stalled,
    openCases,
    thresholdMinutes: indicators.resolvedVsStalled.thresholdMinutes,
  };
}
