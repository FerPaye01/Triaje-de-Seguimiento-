// analyticsModule.js
// Persona 3 (P3) — Telemetry & Analytics. PURE functions, no AWS, no infrastructure.
// Inputs are plain arrays of Case and Activity_Event objects (shapes per docs/data-contracts.md
// and docs/event-contract.md). All timestamps are UTC ISO 8601 strings.
//
// Output shapes follow Analytics_Indicators and Numeric_Summary from the shared contracts.
// Display timezone for the hourly chart is America/Bogota (UTC-5), applied ONLY to hourly grouping.

'use strict';

const DEFAULT_DISPLAY_TIMEZONE = 'America/Bogota';
const DEFAULT_STALLED_THRESHOLD_MINUTES = 20;
const CONTEXT_SWITCH_WINDOW_MINUTES = 20;
const CONTEXT_SWITCH_DISTINCT_THRESHOLD = 3; // "more than 3 distinct cases"
const FOCUS_MIN_CONSECUTIVE = 2;

const MINUTE_MS = 60 * 1000;

/**
 * Sort events ascending by occurredAt, tie-break by eventId (Req 6.1).
 * Returns a NEW array; does not mutate the input.
 */
function sortEvents(events) {
  return [...events].sort((a, b) => {
    const ta = Date.parse(a.occurredAt);
    const tb = Date.parse(b.occurredAt);
    if (ta !== tb) return ta - tb;
    const ia = a.eventId || '';
    const ib = b.eventId || '';
    return ia < ib ? -1 : ia > ib ? 1 : 0;
  });
}

/**
 * Req 5 — Context Switch dispersion.
 * Semantics (team decision A): NON-OVERLAPPING dispersion episodes.
 * Walk context_switch events in time order; accumulate distinct caseIds while they fall within a
 * 20-minute window measured from the first event of the current episode. As soon as the count of
 * distinct caseIds exceeds 3 (i.e. a 4th distinct case appears within <=20 min), count ONE episode
 * and reset the window starting at the next event. case_created events are ignored (Req 5.2).
 *
 * Returns { value: <int>=0>, insufficientData: boolean }.
 * insufficientData is true when there are no context_switch events to evaluate (Req 5.4).
 */
function computeContextSwitches(events) {
  const switches = sortEvents(events).filter(
    (e) => e.eventType === 'context_switch' && e.caseId
  );

  if (switches.length === 0) {
    return { value: 0, insufficientData: true };
  }

  let episodes = 0;
  let windowStartMs = null;
  let distinct = new Set();

  for (const ev of switches) {
    const t = Date.parse(ev.occurredAt);

    if (windowStartMs === null) {
      windowStartMs = t;
      distinct = new Set([ev.caseId]);
      continue;
    }

    // If this event falls outside the current 20-min window, start a fresh window here.
    if (t - windowStartMs > CONTEXT_SWITCH_WINDOW_MINUTES * MINUTE_MS) {
      windowStartMs = t;
      distinct = new Set([ev.caseId]);
      continue;
    }

    distinct.add(ev.caseId);

    // More than 3 distinct cases within the window => one dispersion episode; reset.
    if (distinct.size > CONTEXT_SWITCH_DISTINCT_THRESHOLD) {
      episodes += 1;
      windowStartMs = null;
      distinct = new Set();
    }
  }

  return { value: episodes, insufficientData: false };
}

/**
 * Req 6 — Focus Index.
 * A focus block is a run of >=2 consecutive subtask_completed events of the SAME caseId with no
 * context_switch event in between (events evaluated in time order). Other event types (e.g.
 * case_created) do NOT break a run; only a context_switch, or a subtask_completed of a different
 * caseId, breaks it. No minutes are ever inferred (Req 6.3).
 *
 * Returns { focusBlocks, subtasksInBlocks, insufficientData }.
 */
function computeFocusIndex(events) {
  const ordered = sortEvents(events);

  const relevant = ordered.filter(
    (e) => e.eventType === 'subtask_completed' || e.eventType === 'context_switch'
  );

  if (relevant.filter((e) => e.eventType === 'subtask_completed').length < FOCUS_MIN_CONSECUTIVE) {
    return { focusBlocks: 0, subtasksInBlocks: 0, insufficientData: true };
  }

  let focusBlocks = 0;
  let subtasksInBlocks = 0;

  let runCaseId = null;
  let runCount = 0;

  const flushRun = () => {
    if (runCount >= FOCUS_MIN_CONSECUTIVE) {
      focusBlocks += 1;
      subtasksInBlocks += runCount;
    }
    runCaseId = null;
    runCount = 0;
  };

  for (const ev of relevant) {
    if (ev.eventType === 'context_switch') {
      flushRun();
      continue;
    }
    // subtask_completed
    if (ev.caseId === runCaseId) {
      runCount += 1;
    } else {
      flushRun();
      runCaseId = ev.caseId;
      runCount = 1;
    }
  }
  flushRun();

  return { focusBlocks, subtasksInBlocks, insufficientData: false };
}

/**
 * Req 7 — Resolved vs Stalled. Calculated on demand.
 * stalled = open cases whose updatedAt is older than (now - thresholdMinutes).
 * `now` is injected for deterministic testing.
 *
 * Returns { resolved, stalled, thresholdMinutes }.
 */
function computeResolvedVsStalled(cases, now, thresholdMinutes = DEFAULT_STALLED_THRESHOLD_MINUTES) {
  const nowMs = typeof now === 'number' ? now : Date.parse(now);
  const cutoffMs = nowMs - thresholdMinutes * MINUTE_MS;

  let resolved = 0;
  let stalled = 0;

  for (const c of cases) {
    if (c.status === 'resolved') {
      resolved += 1;
    } else if (c.status === 'open') {
      if (Date.parse(c.updatedAt) < cutoffMs) {
        stalled += 1;
      }
    }
  }

  return { resolved, stalled, thresholdMinutes };
}

/**
 * Convert a UTC ISO timestamp to the local hour (0-23) in the given IANA timezone.
 * Uses Intl.DateTimeFormat (built into Node) so DST/offset rules are handled by the runtime.
 * America/Bogota has no DST and is a fixed UTC-5.
 */
function localHourInTimezone(occurredAt, timeZone) {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: '2-digit',
    hour12: false,
  });
  // 'en-US' with hour12:false can emit '24' for midnight; normalize to 0.
  const hourStr = dtf.format(new Date(occurredAt));
  const hour = parseInt(hourStr, 10) % 24;
  return hour;
}

/**
 * Req 8 — Hourly chart.
 * Count ALL activity events grouped by local hour in the display timezone (UTC->local).
 * Returns an array [{ hourLocal, count }] sorted ascending by hourLocal, only for hours with activity.
 */
function computeHourlyChart(events, timeZone = DEFAULT_DISPLAY_TIMEZONE) {
  const counts = new Map();
  for (const ev of events) {
    const h = localHourInTimezone(ev.occurredAt, timeZone);
    counts.set(h, (counts.get(h) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([hourLocal, count]) => ({ hourLocal, count }))
    .sort((a, b) => a.hourLocal - b.hourLocal);
}

/**
 * Assemble the full Analytics_Indicators object (shape per docs/data-contracts.md).
 * opts: { now, thresholdMinutes, displayTimezone }
 */
function buildAnalyticsIndicators(cases, events, opts = {}) {
  const displayTimezone = opts.displayTimezone || DEFAULT_DISPLAY_TIMEZONE;
  const thresholdMinutes =
    opts.thresholdMinutes != null ? opts.thresholdMinutes : DEFAULT_STALLED_THRESHOLD_MINUTES;
  const now = opts.now != null ? opts.now : Date.now();

  const contextSwitches = computeContextSwitches(events);
  const focusIndex = computeFocusIndex(events);
  const resolvedVsStalled = computeResolvedVsStalled(cases, now, thresholdMinutes);
  const hourlyChart = computeHourlyChart(events, displayTimezone);

  return {
    contextSwitches,
    focusIndex,
    resolvedVsStalled,
    hourlyChart,
    displayTimezone,
  };
}

/**
 * Derive the Numeric_Summary (numbers only) consumed by P2 recommendationModule.
 * openCases is derived from the cases list.
 */
function buildNumericSummary(cases, events, opts = {}) {
  const indicators = buildAnalyticsIndicators(cases, events, opts);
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

module.exports = {
  sortEvents,
  computeContextSwitches,
  computeFocusIndex,
  computeResolvedVsStalled,
  computeHourlyChart,
  localHourInTimezone,
  buildAnalyticsIndicators,
  buildNumericSummary,
  // exported for visibility / reuse
  constants: {
    DEFAULT_DISPLAY_TIMEZONE,
    DEFAULT_STALLED_THRESHOLD_MINUTES,
    CONTEXT_SWITCH_WINDOW_MINUTES,
    CONTEXT_SWITCH_DISTINCT_THRESHOLD,
    FOCUS_MIN_CONSECUTIVE,
  },
};
