// focusIndex.test.js — Etapa 5: cobertura de calculateFocusIndex (Req 6). Sin AWS.
// Un bloque de enfoque = 2+ subtask_completed consecutivos del mismo caseId sin context_switch
// intermedio. No se infieren minutos.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { calculateFocusIndex } = require('../src/modules/analyticsModule');

const BASE = Date.parse('2026-12-13T15:00:00Z');
const at = (min) => new Date(BASE + min * 60 * 1000).toISOString();
function ev(eventType, caseId, min, eventId) {
  return { eventId, eventType, userId: 'demo-user-001', caseId, occurredAt: at(min) };
}

test('AAA (mismo caso) => 1 bloque, 3 subtareas', () => {
  const r = calculateFocusIndex([
    ev('subtask_completed', 'A', 0, 'e1'),
    ev('subtask_completed', 'A', 1, 'e2'),
    ev('subtask_completed', 'A', 2, 'e3'),
  ]);
  assert.equal(r.focusBlocks, 1);
  assert.equal(r.subtasksInBlocks, 3);
});

test('A, context_switch(B), A => 0 bloques (interrupcion rompe la secuencia)', () => {
  const r = calculateFocusIndex([
    ev('subtask_completed', 'A', 0, 'e1'),
    ev('context_switch', 'B', 1, 'e2'),
    ev('subtask_completed', 'A', 2, 'e3'),
  ]);
  assert.equal(r.focusBlocks, 0);
});

test('A, B (distinto caso) => 0 bloques', () => {
  const r = calculateFocusIndex([
    ev('subtask_completed', 'A', 0, 'e1'),
    ev('subtask_completed', 'B', 1, 'e2'),
  ]);
  assert.equal(r.focusBlocks, 0);
});

test('dos bloques separados por context_switch => 2 bloques, 4 subtareas', () => {
  const r = calculateFocusIndex([
    ev('subtask_completed', 'A', 0, 'e1'),
    ev('subtask_completed', 'A', 1, 'e2'),
    ev('context_switch', 'B', 2, 'e3'),
    ev('subtask_completed', 'B', 3, 'e4'),
    ev('subtask_completed', 'B', 4, 'e5'),
  ]);
  assert.equal(r.focusBlocks, 2);
  assert.equal(r.subtasksInBlocks, 4);
});

test('menos de 2 subtask_completed => insufficientData true', () => {
  const r = calculateFocusIndex([ev('subtask_completed', 'A', 0, 'e1')]);
  assert.equal(r.insufficientData, true);
  assert.equal(r.focusBlocks, 0);
});

test('no se infieren minutos: la salida no incluye duracion', () => {
  const r = calculateFocusIndex([
    ev('subtask_completed', 'A', 0, 'e1'),
    ev('subtask_completed', 'A', 30, 'e2'), // 30 min de diferencia, pero no se mide tiempo
  ]);
  assert.equal(r.focusBlocks, 1);
  assert.equal(r.subtasksInBlocks, 2);
  assert.ok(!('minutes' in r) && !('durationMinutes' in r), 'no debe reportar duracion');
});
