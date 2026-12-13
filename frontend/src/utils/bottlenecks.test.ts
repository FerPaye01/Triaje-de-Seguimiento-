import test from 'node:test';
import assert from 'node:assert/strict';
import { computeBottlenecks } from './analytics';
import type { ActivityEvent } from '../types/triaje';

const TZ = 'America/Bogota';
const base = Date.parse('2026-12-13T18:00:00Z'); // 13:00 local Bogota (UTC-5)

function cs(caseId: string, min: number, eventId: string): ActivityEvent {
  return {
    eventId,
    eventType: 'context_switch',
    userId: 'demo-user-001',
    caseId,
    occurredAt: new Date(base + min * 60000).toISOString(),
  };
}
function sc(caseId: string, min: number, eventId: string): ActivityEvent {
  return {
    eventId,
    eventType: 'subtask_completed',
    userId: 'demo-user-001',
    caseId,
    occurredAt: new Date(base + min * 60000).toISOString(),
  };
}

// ---------- Cuatro estados ----------
test('bottlenecks: insufficient_data cuando no hay eventos', () => {
  const r = computeBottlenecks([], 3, TZ);
  assert.equal(r.status, 'insufficient_data');
  assert.equal(r.totalContextSwitches, 0);
  assert.equal(r.activeHours, 0);
});

test('bottlenecks: pressure_observed con context_switch y casos estancados', () => {
  const r = computeBottlenecks([cs('A', 0, 'e1'), cs('B', 5, 'e2')], 2, TZ);
  assert.equal(r.status, 'pressure_observed');
  assert.equal(r.totalContextSwitches, 2);
  assert.equal(r.stalledCaseCount, 2);
});

test('bottlenecks: inconclusive con estancados pero sin context_switch', () => {
  const r = computeBottlenecks([sc('A', 0, 'e1'), sc('A', 1, 'e2')], 3, TZ);
  assert.equal(r.status, 'inconclusive');
  assert.equal(r.totalContextSwitches, 0);
  assert.equal(r.stalledCaseCount, 3);
});

test('bottlenecks: no_pressure_observed con eventos y cero estancados', () => {
  const r = computeBottlenecks([cs('A', 0, 'e1')], 0, TZ);
  assert.equal(r.status, 'no_pressure_observed');
});

test('bottlenecks: no_pressure_observed con eventos no-interrupcion y cero estancados', () => {
  const r = computeBottlenecks([sc('A', 0, 'e1')], 0, TZ);
  assert.equal(r.status, 'no_pressure_observed');
  assert.equal(r.totalContextSwitches, 0);
});

// ---------- Franjas pico y concentracion ----------
test('bottlenecks: peakHours y peakConcentrationPct', () => {
  // 3 eventos en hora local 13 (18:xxZ) + 1 en hora local 14 (19:xxZ)
  const r = computeBottlenecks(
    [cs('A', 0, 'e1'), cs('B', 10, 'e2'), cs('C', 20, 'e3'), cs('D', 60, 'e4')],
    1,
    TZ
  );
  assert.equal(r.totalContextSwitches, 4);
  assert.deepEqual(r.peakHours, [{ hourLocal: 13, count: 3 }]);
  assert.equal(r.peakConcentrationPct, 75);
});

test('bottlenecks: solo cuenta context_switch como interrupciones', () => {
  const r = computeBottlenecks(
    [cs('A', 0, 'e1'), sc('A', 1, 'e2'), sc('A', 2, 'e3')],
    1,
    TZ
  );
  assert.equal(r.totalContextSwitches, 1); // los subtask_completed no cuentan
  assert.equal(r.status, 'pressure_observed');
});

test('bottlenecks: pressureNote es disclaimer neutral (no afirma presion de entrada)', () => {
  const r = computeBottlenecks([], 0, TZ);
  assert.match(r.pressureNote, /no demuestra causalidad ni correlación/);
});
