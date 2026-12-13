// contextSwitches.test.js — Etapa 3: contrato congelado del indicador de dispersion (Req 5, E7).
// Prueba la unidad calculateContextSwitches directamente, sin filtro diario ni AWS.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { calculateContextSwitches } = require('../src/modules/analyticsModule');

const BASE = Date.parse('2026-12-13T15:00:00Z');
const at = (min) => new Date(BASE + min * 60 * 1000).toISOString();

function cs(caseId, min, eventId) {
  return { eventId, eventType: 'context_switch', userId: 'demo-user-001', caseId, occurredAt: at(min) };
}
function other(eventType, caseId, min, eventId) {
  return { eventId, eventType, userId: 'demo-user-001', caseId, occurredAt: at(min) };
}

// ---------- Ejemplos congelados del contrato ----------
test('E1: 4 casos distintos via context_switch en 18 min => value >= 1', () => {
  const r = calculateContextSwitches([cs('A', 0, 'e1'), cs('B', 5, 'e2'), cs('C', 10, 'e3'), cs('D', 18, 'e4')]);
  assert.equal(r.insufficientData, false);
  assert.ok(r.value >= 1, `esperaba >=1, obtuve ${r.value}`);
});

test('E2: 3 casos distintos en 10 min => value 0, insufficientData false', () => {
  const r = calculateContextSwitches([cs('A', 0, 'e1'), cs('B', 5, 'e2'), cs('C', 10, 'e3')]);
  assert.equal(r.value, 0);
  assert.equal(r.insufficientData, false);
});

test('E3: 5 context_switch del mismo caseId => value 0 (1 caso distinto)', () => {
  const r = calculateContextSwitches([cs('A', 0, 'e1'), cs('A', 1, 'e2'), cs('A', 2, 'e3'), cs('A', 3, 'e4'), cs('A', 4, 'e5')]);
  assert.equal(r.value, 0);
  assert.equal(r.insufficientData, false);
});

test('E4: ningun context_switch (solo case_created) => value 0, insufficientData TRUE', () => {
  const r = calculateContextSwitches([
    other('case_created', 'A', 0, 'e1'),
    other('case_created', 'B', 2, 'e2'),
    other('case_created', 'C', 4, 'e3'),
    other('case_created', 'D', 6, 'e4'),
  ]);
  assert.equal(r.value, 0);
  assert.equal(r.insufficientData, true);
});

test('E5: A@0,B@5,C@10,D@18,E@19 => value 2 (ventanas en 0 y 5 dispersan; en 10 no)', () => {
  const r = calculateContextSwitches([cs('A', 0, 'e1'), cs('B', 5, 'e2'), cs('C', 10, 'e3'), cs('D', 18, 'e4'), cs('E', 19, 'e5')]);
  assert.equal(r.value, 2);
});

test('E6: A@0,B@25,C@26,D@27,E@28 => value 1 (solo la ventana que abre en 25 dispersa)', () => {
  const r = calculateContextSwitches([cs('A', 0, 'e1'), cs('B', 25, 'e2'), cs('C', 26, 'e3'), cs('D', 27, 'e4'), cs('E', 28, 'e5')]);
  assert.equal(r.value, 1);
});

test('E7: tres eventos mismo instante (A,B,C) + D a +1min => value 1 (una ventana por instante)', () => {
  // A,B,C comparten occurredAt (min 0); D en min 1. Instantes distintos: {0, 1} -> 2 ventanas candidatas.
  // Ventana en 0: {A,B,C,D} = 4 > 3 -> dispersa. Ventana en 1: {D} = 1 -> no.
  // Clave: los eventos simultaneos NO generan 3 ventanas; se cuenta UNA por instante.
  const sameInstant = [
    { eventId: 'e1', eventType: 'context_switch', userId: 'demo-user-001', caseId: 'A', occurredAt: at(0) },
    { eventId: 'e2', eventType: 'context_switch', userId: 'demo-user-001', caseId: 'B', occurredAt: at(0) },
    { eventId: 'e3', eventType: 'context_switch', userId: 'demo-user-001', caseId: 'C', occurredAt: at(0) },
    cs('D', 1, 'e4'),
  ];
  const r = calculateContextSwitches(sameInstant);
  assert.equal(r.value, 1);
});

// ---------- Robustez: orden, borde, caseId faltante ----------
test('resultado invariante al orden del array de entrada', () => {
  const inOrder = [cs('A', 0, 'e1'), cs('B', 5, 'e2'), cs('C', 10, 'e3'), cs('D', 18, 'e4')];
  const shuffled = [inOrder[3], inOrder[1], inOrder[0], inOrder[2]];
  assert.deepEqual(calculateContextSwitches(shuffled), calculateContextSwitches(inOrder));
});

test('borde derecho inclusivo: 4 casos con el ultimo exactamente a +20min => dispersa', () => {
  const r = calculateContextSwitches([cs('A', 0, 'e1'), cs('B', 7, 'e2'), cs('C', 14, 'e3'), cs('D', 20, 'e4')]);
  assert.equal(r.value >= 1, true);
});

test('fuera de ventana: 4to caso a +21min no dispersa la ventana que abre en 0', () => {
  // Ventana en 0 [0,20]: {A,B,C} = 3 (D@21 fuera). Ventana en 7,14 tampoco alcanzan 4. => 0
  const r = calculateContextSwitches([cs('A', 0, 'e1'), cs('B', 7, 'e2'), cs('C', 14, 'e3'), cs('D', 21, 'e4')]);
  assert.equal(r.value, 0);
});

test('context_switch sin caseId se ignora en el conteo de casos distintos', () => {
  const noCase = { eventId: 'e4', eventType: 'context_switch', userId: 'demo-user-001', occurredAt: at(3) };
  // A,B,C distintos + uno sin caseId: solo 3 casos distintos -> no dispersa.
  const r = calculateContextSwitches([cs('A', 0, 'e1'), cs('B', 1, 'e2'), cs('C', 2, 'e3'), noCase]);
  assert.equal(r.value, 0);
  assert.equal(r.insufficientData, false, 'hay context_switch con caseId, no es insufficientData');
});

test('cero context_switch (lista vacia) => insufficientData true', () => {
  assert.deepEqual(calculateContextSwitches([]), { value: 0, insufficientData: true });
});
