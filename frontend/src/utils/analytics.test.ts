import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeAnalyticsIndicators,
  computeContextSwitchesIndicator,
  computeFocusIndexIndicator,
  computeHourlyChart,
  computeResolvedVsStalledIndicator,
  countCasesByExclusiveBucket,
  getCaseLampBucket,
} from './analytics';
import type { ActivityEvent, CaseItem } from '../types/triaje';

test('Dispersión: 4 casos distintos por cambio de contexto en 18 min produce >= 1', () => {
  const base = Date.parse('2026-12-13T18:00:00Z');
  const events: ActivityEvent[] = [
    { eventId: 'e1', eventType: 'context_switch', userId: 'u1', caseId: 'c1', occurredAt: new Date(base).toISOString() },
    { eventId: 'e2', eventType: 'context_switch', userId: 'u1', caseId: 'c2', occurredAt: new Date(base + 5 * 60000).toISOString() },
    { eventId: 'e3', eventType: 'context_switch', userId: 'u1', caseId: 'c3', occurredAt: new Date(base + 12 * 60000).toISOString() },
    { eventId: 'e4', eventType: 'context_switch', userId: 'u1', caseId: 'c4', occurredAt: new Date(base + 18 * 60000).toISOString() },
  ];
  const res = computeContextSwitchesIndicator(events);
  assert.equal(res.insufficientData, false);
  assert.ok(res.value >= 1);
});

test('Dispersión: 3 casos distintos, 5 del mismo caso o solo creación producen 0', () => {
  const base = Date.parse('2026-12-13T18:00:00Z');

  const threeCases: ActivityEvent[] = [
    { eventId: 'e1', eventType: 'context_switch', userId: 'u1', caseId: 'c1', occurredAt: new Date(base).toISOString() },
    { eventId: 'e2', eventType: 'context_switch', userId: 'u1', caseId: 'c2', occurredAt: new Date(base + 5 * 60000).toISOString() },
    { eventId: 'e3', eventType: 'context_switch', userId: 'u1', caseId: 'c3', occurredAt: new Date(base + 10 * 60000).toISOString() },
  ];
  // Contrato E7: con context_switch presentes (aunque no dispersen) insufficientData es false;
  // el valor 0 es un resultado valido (ausencia de dispersion observada), no falta de datos.
  assert.equal(computeContextSwitchesIndicator(threeCases).value, 0);
  assert.equal(computeContextSwitchesIndicator(threeCases).insufficientData, false);

  const sameCaseFive: ActivityEvent[] = Array.from({ length: 5 }, (_, idx) => ({
    eventId: `s${idx}`,
    eventType: 'context_switch',
    userId: 'u1',
    caseId: 'c1',
    occurredAt: new Date(base + idx * 60000).toISOString(),
  }));
  assert.equal(computeContextSwitchesIndicator(sameCaseFive).value, 0);
  assert.equal(computeContextSwitchesIndicator(sameCaseFive).insufficientData, false);

  const onlyCreated: ActivityEvent[] = ['c1', 'c2', 'c3', 'c4'].map((cid, idx) => ({
    eventId: `cc${idx}`,
    eventType: 'case_created',
    userId: 'u1',
    caseId: cid,
    occurredAt: new Date(base + idx * 60000).toISOString(),
  }));
  assert.equal(computeContextSwitchesIndicator(onlyCreated).value, 0);
});

test('Índice de enfoque: maneja secuencias AAA, interrupción A-cambio-A y A-B', () => {
  const aaa: ActivityEvent[] = [
    { eventId: 'e3', eventType: 'subtask_completed', userId: 'u1', caseId: 'A', occurredAt: '2026-12-13T18:03:00Z' },
    { eventId: 'e1', eventType: 'subtask_completed', userId: 'u1', caseId: 'A', occurredAt: '2026-12-13T18:01:00Z' },
    { eventId: 'e2', eventType: 'subtask_completed', userId: 'u1', caseId: 'A', occurredAt: '2026-12-13T18:02:00Z' },
  ];
  const aaaRes = computeFocusIndexIndicator(aaa);
  assert.equal(aaaRes.focusBlocks, 1);
  assert.equal(aaaRes.subtasksInBlocks, 3);

  const interrupted: ActivityEvent[] = [
    { eventId: 'e1', eventType: 'subtask_completed', userId: 'u1', caseId: 'A', occurredAt: '2026-12-13T18:01:00Z' },
    { eventId: 'e2', eventType: 'context_switch', userId: 'u1', caseId: 'B', occurredAt: '2026-12-13T18:02:00Z' },
    { eventId: 'e3', eventType: 'subtask_completed', userId: 'u1', caseId: 'A', occurredAt: '2026-12-13T18:03:00Z' },
  ];
  const intRes = computeFocusIndexIndicator(interrupted);
  assert.equal(intRes.focusBlocks, 0);
  assert.equal(intRes.subtasksInBlocks, 0);

  const differentCases: ActivityEvent[] = [
    { eventId: 'e1', eventType: 'subtask_completed', userId: 'u1', caseId: 'A', occurredAt: '2026-12-13T18:01:00Z' },
    { eventId: 'e2', eventType: 'subtask_completed', userId: 'u1', caseId: 'B', occurredAt: '2026-12-13T18:02:00Z' },
  ];
  assert.equal(computeFocusIndexIndicator(differentCases).focusBlocks, 0);
});

test('Resueltos vs estancados: aplica umbral de 20 minutos con precisión', () => {
  const nowMs = Date.parse('2026-12-13T20:00:00Z');
  const cases: Array<Pick<CaseItem, 'caseId' | 'status' | 'updatedAt'>> = [
    { caseId: 'c1', status: 'open', updatedAt: '2026-12-13T19:35:00Z' },
    { caseId: 'c2', status: 'open', updatedAt: '2026-12-13T19:55:00Z' },
    { caseId: 'c3', status: 'resolved', updatedAt: '2026-12-13T19:00:00Z' },
  ];
  const res = computeResolvedVsStalledIndicator(cases, nowMs, 20);
  assert.deepEqual(res, { resolved: 1, stalled: 1, thresholdMinutes: 20 });
});

test('Partición de filtros: cada caso pertenece a un solo estado sin solapamiento', () => {
  const nowMs = Date.parse('2026-12-13T20:00:00Z');
  const cases: Array<Pick<CaseItem, 'caseId' | 'status' | 'updatedAt'>> = [
    { caseId: 'c1', status: 'open', updatedAt: '2026-12-13T19:52:00Z' },
    { caseId: 'c2', status: 'open', updatedAt: '2026-12-13T19:48:00Z' },
    { caseId: 'c3', status: 'open', updatedAt: '2026-12-13T19:20:00Z' },
    { caseId: 'c4', status: 'open', updatedAt: '2026-12-13T19:10:00Z' },
    { caseId: 'c5', status: 'resolved', updatedAt: '2026-12-13T18:50:00Z' },
    { caseId: 'c6', status: 'resolved', updatedAt: '2026-12-13T18:30:00Z' },
  ];

  assert.equal(getCaseLampBucket(cases[0], nowMs, 20), 'open');
  assert.equal(getCaseLampBucket(cases[2], nowMs, 20), 'stalled');
  assert.equal(getCaseLampBucket(cases[4], nowMs, 20), 'resolved');

  const counts = countCasesByExclusiveBucket(cases, nowMs, 20);
  assert.deepEqual(counts, {
    all: 6,
    open: 2,
    stalled: 2,
    resolved: 2,
    needsAttention: 4,
  });
  assert.equal(counts.open + counts.stalled + counts.resolved, counts.all);
});

test('Gráfico horario: convierte UTC a America/Bogota (UTC-5) correctamente', () => {
  const events: Array<Pick<ActivityEvent, 'eventId' | 'occurredAt'>> = [
    { eventId: 'e1', occurredAt: '2026-12-13T02:30:00Z' },
    { eventId: 'e2', occurredAt: '2026-12-13T02:00:00Z' },
    { eventId: 'e3', occurredAt: '2026-12-13T02:59:00Z' },
    { eventId: 'e4', occurredAt: '2026-12-13T03:15:00Z' },
  ];
  const chart = computeHourlyChart(events, 'America/Bogota');
  assert.deepEqual(chart, [
    { hourLocal: 21, count: 3 },
    { hourLocal: 22, count: 1 },
  ]);

  const full = computeAnalyticsIndicators({ cases: [], events: [], nowMs: Date.now() });
  assert.equal(full.displayTimezone, 'America/Bogota');
});
