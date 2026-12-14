// Pruebas de la guía de primera visita, el filamento de progreso y el rastro del caso.
// Lógica pura + render estático (react-dom/server), igual que analyticsUi.test.tsx.
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { GUIDE_STEPS, arrowHeadPath, computeLayout } from './GuidedTour';
import { TaskFilament, progressLabel } from './TaskFilament';
import { CaseTrace, shortCaseCode } from './CaseTrace';
import type { CaseItem } from '../types/triaje';

const VIEWPORT = { width: 1440, height: 900 };
const NOTE = { width: 340, height: 210 };

// ------------------------------------------------------------------ guía: geometría

test('guía: sin objetivo, la nota queda centrada y sin flecha', () => {
  const layout = computeLayout(null, NOTE, VIEWPORT);
  assert.equal(layout.side, 'center');
  assert.equal(layout.arrow, null);
  assert.equal(layout.note.left, (VIEWPORT.width - NOTE.width) / 2);
});

test('guía: objetivo arriba (botón de la barra) => nota debajo y flecha que apunta hacia arriba', () => {
  const target = { top: 10, left: 1200, width: 140, height: 44 };
  const layout = computeLayout(target, NOTE, VIEWPORT);
  assert.equal(layout.side, 'below');
  assert.ok(layout.arrow);
  assert.ok(layout.note.top > target.top + target.height, 'la nota no tapa el objetivo');
  // La flecha termina junto al objetivo y empieza más abajo (en la nota).
  assert.ok(layout.arrow!.to[1] < layout.arrow!.from[1]);
  // La nota nunca se sale de la ventana.
  assert.ok(layout.note.left + NOTE.width <= VIEWPORT.width - 16);
});

test('guía: objetivo alto a la izquierda (lista de casos) => nota a la derecha', () => {
  const target = { top: 120, left: 300, width: 440, height: 760 };
  const layout = computeLayout(target, NOTE, VIEWPORT);
  assert.equal(layout.side, 'right');
  assert.ok(layout.note.left >= target.left + target.width);
});

test('guía: en pantalla estrecha no hay flecha y la nota va abajo', () => {
  const target = { top: 80, left: 20, width: 300, height: 200 };
  const layout = computeLayout(target, NOTE, { width: 390, height: 800 });
  assert.equal(layout.arrow, null);
  assert.equal(layout.note.top, 800 - NOTE.height - 16);
});

test('guía: la punta de flecha es una "V" que termina en el punto final', () => {
  const d = arrowHeadPath([0, 0], [100, 0]);
  assert.match(d, /^M [\d.-]+ [\d.-]+ L 100\.0 0\.0 L [\d.-]+ [\d.-]+$/);
});

test('guía: bienvenida primero, cierre en el botón Guía, y cada paso con texto', () => {
  assert.equal(GUIDE_STEPS[0].id, 'welcome');
  assert.deepEqual(GUIDE_STEPS[0].targets, []);
  assert.deepEqual(GUIDE_STEPS[GUIDE_STEPS.length - 1].targets, ['guide']);
  for (const step of GUIDE_STEPS) {
    assert.ok(step.title.length > 0 && step.body.length > 0, step.id);
  }
});

// ------------------------------------------------------------------ filamento

test('filamento: texto de progreso entendible', () => {
  assert.equal(progressLabel(0, 4), '0 de 4 tareas');
  assert.equal(progressLabel(3, 4), '3 de 4 tareas');
  assert.equal(progressLabel(4, 4), 'Las 4 tareas hechas');
  assert.equal(progressLabel(1, 1), 'Tarea hecha');
  assert.equal(progressLabel(0, 0), 'Sin tareas');
});

test('filamento: un tramo por tarea, accesible como progressbar', () => {
  const html = renderToStaticMarkup(<TaskFilament done={2} total={4} />);
  assert.match(html, /role="progressbar"/);
  assert.match(html, /aria-valuenow="2"/);
  assert.match(html, /aria-valuemax="4"/);
  assert.match(html, /aria-valuetext="2 de 4 tareas"/);
  assert.match(html, />2\/4</);
});

test('filamento: con muchas tareas usa una barra continua; valores fuera de rango se corrigen', () => {
  const many = renderToStaticMarkup(<TaskFilament done={6} total={12} size="full" />);
  assert.match(many, /width:50%/);
  const clamped = renderToStaticMarkup(<TaskFilament done={9} total={3} />);
  assert.match(clamped, /aria-valuenow="3"/);
  const empty = renderToStaticMarkup(<TaskFilament done={0} total={0} />);
  assert.match(empty, /Sin tareas todavía/);
});

// ------------------------------------------------------------------ rastro del caso

test('rastro: código corto a partir del caseId', () => {
  assert.equal(shortCaseCode('case-1797264912827-83q96g'), '83q96g');
  assert.equal(shortCaseCode('abc'), 'abc');
  assert.equal(shortCaseCode(''), '—');
});

test('rastro: el chip muestra el código corto y no el ID completo hasta abrirlo', () => {
  const caseItem = {
    caseId: 'case-1797264912827-83q96g',
    userId: 'demo-user-001',
    note: 'me cobraron de mas',
    status: 'open',
    priority: 'High',
    subtasks: [],
    createdAt: '2026-12-14T16:00:00Z',
    updatedAt: '2026-12-14T16:10:00Z',
  } as unknown as CaseItem;
  const html = renderToStaticMarkup(<CaseTrace caseDetail={caseItem} />);
  assert.match(html, /#83q96g/);
  assert.match(html, /aria-expanded="false"/);
  assert.doesNotMatch(html, /case-1797264912827-83q96g/);
});
