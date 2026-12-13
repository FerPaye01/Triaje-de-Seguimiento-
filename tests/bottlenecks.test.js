// bottlenecks.test.js — Etapa 6: patron de presion operativa (P3), 4 estados.
// Prueba la unidad computeBottlenecks y su exposicion via compute (aditivo). Sin AWS.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMemoryStore } = require('../src/store/memoryStore');
const analyticsModule = require('../src/modules/analyticsModule');
const { computeBottlenecks } = analyticsModule;
const { getContext } = require('../src/config');

const TZ = 'America/Bogota';
// Eventos del 2026-12-13; con now el mismo dia, caen en la ventana diaria del usuario.
const NOW = Date.parse('2026-12-13T23:00:00Z');

function cs(min, caseId, eventId) {
  // minutos desde 2026-12-13T18:00:00Z (dia local Bogota del 13)
  const base = Date.parse('2026-12-13T18:00:00Z');
  return { eventId, eventType: 'context_switch', userId: 'demo-user-001', caseId, occurredAt: new Date(base + min * 60000).toISOString() };
}
function sc(min, caseId, eventId) {
  const base = Date.parse('2026-12-13T18:00:00Z');
  return { eventId, eventType: 'subtask_completed', userId: 'demo-user-001', caseId, occurredAt: new Date(base + min * 60000).toISOString() };
}

// ---------- computeBottlenecks (unidad): 4 estados ----------
test('insufficient_data: sin eventos en la ventana', () => {
  const r = computeBottlenecks([], 3, TZ);
  assert.equal(r.status, 'insufficient_data');
  assert.equal(r.totalContextSwitches, 0);
});

test('pressure_observed: context_switch + casos estancados', () => {
  const r = computeBottlenecks([cs(0, 'A', 'e1'), cs(5, 'B', 'e2')], 2, TZ);
  assert.equal(r.status, 'pressure_observed');
  assert.equal(r.totalContextSwitches, 2);
  assert.equal(r.stalledCaseCount, 2);
});

test('inconclusive: hay estancados pero NINGUN context_switch', () => {
  const r = computeBottlenecks([sc(0, 'A', 'e1'), sc(1, 'A', 'e2')], 3, TZ);
  assert.equal(r.status, 'inconclusive');
  assert.equal(r.totalContextSwitches, 0);
  assert.equal(r.stalledCaseCount, 3);
});

test('no_pressure_observed: hay eventos y cero estancados', () => {
  const r = computeBottlenecks([cs(0, 'A', 'e1')], 0, TZ);
  assert.equal(r.status, 'no_pressure_observed');
});

test('peakHours y peakConcentrationPct: concentra en una franja', () => {
  // 3 eventos en hora local 13 (18:00Z - 5h = 13:00 local), 1 en hora local 14 (19:00Z)
  const r = computeBottlenecks(
    [cs(0, 'A', 'e1'), cs(10, 'B', 'e2'), cs(20, 'C', 'e3'), cs(60, 'D', 'e4')],
    1,
    TZ
  );
  assert.equal(r.totalContextSwitches, 4);
  assert.deepEqual(r.peakHours, [{ hourLocal: 13, count: 3 }]);
  assert.equal(r.peakConcentrationPct, 75);
});

test('pressureNote es un disclaimer neutral (no afirma presion)', () => {
  const r = computeBottlenecks([], 0, TZ);
  assert.match(r.pressureNote, /no demuestra causalidad ni correlacion/);
  assert.ok(!/presion operativa observad/i.test(r.pressureNote.slice(0, 10)));
});

// ---------- Exposicion via compute: aditivo, no rompe contrato ----------
test('compute expone bottlenecks sin romper los 5 campos existentes', async () => {
  const store = createMemoryStore({
    cases: [{ caseId: 'c1', userId: 'demo-user-001', status: 'open', updatedAt: '2026-12-13T18:00:00Z' }],
    events: [cs(0, 'A', 'e1')],
  });
  const res = await analyticsModule.compute(
    { requestContext: { http: { method: 'GET' } }, rawPath: '/analytics' },
    store,
    { ...getContext(), now: NOW, defaultTimeZone: TZ }
  );
  const data = JSON.parse(res.body).data;
  assert.deepEqual(Object.keys(data).sort(), [
    'bottlenecks', 'contextSwitches', 'displayTimezone', 'focusIndex', 'hourlyChart', 'resolvedVsStalled',
  ]);
  assert.ok(['insufficient_data', 'no_pressure_observed', 'inconclusive', 'pressure_observed'].includes(data.bottlenecks.status));
});

test('Numeric_Summary sigue con 7 claves (bottlenecks no lo contamina)', async () => {
  const store = createMemoryStore({
    cases: [{ caseId: 'c1', userId: 'demo-user-001', status: 'open', updatedAt: '2026-12-13T18:00:00Z' }],
  });
  const res = await analyticsModule.compute(
    { requestContext: { http: { method: 'GET' } }, rawPath: '/analytics' },
    store,
    { ...getContext(), now: NOW, defaultTimeZone: TZ }
  );
  const indicators = JSON.parse(res.body).data;
  const summary = analyticsModule.buildNumericSummary(indicators, 1);
  assert.deepEqual(Object.keys(summary).sort(), [
    'contextSwitches', 'focusBlocks', 'openCases', 'resolved',
    'stalled', 'subtasksInBlocks', 'thresholdMinutes',
  ]);
});
