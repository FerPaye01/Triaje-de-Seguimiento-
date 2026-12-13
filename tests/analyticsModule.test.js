// analyticsModule.test.js — Etapa 1: D6 (date-fns-tz v3) + now inyectable.
// Pruebas deterministas con memoryStore y now fijo. Sin AWS, sin invocaciones reales.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMemoryStore } = require('../src/store/memoryStore');
const analyticsModule = require('../src/modules/analyticsModule');
const { getContext } = require('../src/config');

const USER = 'demo-user-001';

// Instante fijo de referencia para las pruebas (determinismo).
// 2026-12-13T20:00:00Z. En America/Bogota (UTC-5) son las 15:00 del 2026-12-13.
const NOW_ISO = '2026-12-13T20:00:00Z';
const NOW_MS = Date.parse(NOW_ISO);

function ctxWith(overrides = {}) {
  // getContext aplica defaults (incluye defaultTimeZone); inyectamos now y overrides.
  // La zona efectiva se resuelve via resolveUserTimeZone(userId, ctx) usando ctx.defaultTimeZone.
  return { ...getContext(), now: NOW_MS, ...overrides };
}

function evt(eventType, caseId, occurredAt, eventId) {
  return { eventId, eventType, userId: USER, caseId, occurredAt };
}

function kase(caseId, status, updatedAt) {
  return {
    caseId,
    userId: USER,
    note: `note ${caseId}`,
    status,
    priority: 'Medium',
    subtasks: [],
    createdAt: updatedAt,
    updatedAt,
  };
}

async function compute(store, ctx) {
  const res = await analyticsModule.compute(
    { requestContext: { http: { method: 'GET' } }, rawPath: '/analytics' },
    store,
    ctx
  );
  return { statusCode: res.statusCode, body: JSON.parse(res.body) };
}

// ---------- D6: hourlyChart funciona con date-fns-tz v3 ----------
// Antes del fix, compute() usa utcToZonedTime (undefined en v3) y, al haber eventos,
// calculateHourlyChart lanza TypeError -> compute cae al catch -> 500 INTERNAL_ERROR.
// Tras el fix (toZonedTime), devuelve 200 con buckets correctos.
test('D6: GET /analytics con eventos devuelve 200 (no 500 por import invalido)', async () => {
  const store = createMemoryStore({
    events: [evt('context_switch', 'A', '2026-12-13T20:05:00Z', 'e1')],
  });
  const { statusCode } = await compute(store, ctxWith());
  assert.equal(statusCode, 200);
});

test('D6: hourlyChart agrupa por hora local (America/Bogota, UTC-5) con buckets concretos', async () => {
  // Eventos el 2026-12-13 en UTC; en America/Bogota (UTC-5) restan 5 horas:
  //   20:05Z -> 15 local ; 21:30Z -> 16 local ; 21:45Z -> 16 local
  const store = createMemoryStore({
    events: [
      evt('context_switch', 'A', '2026-12-13T20:05:00Z', 'e1'),
      evt('subtask_completed', 'A', '2026-12-13T21:30:00Z', 'e2'),
      evt('subtask_completed', 'A', '2026-12-13T21:45:00Z', 'e3'),
    ],
  });
  const { statusCode, body } = await compute(store, ctxWith({ defaultTimeZone: 'America/Bogota' }));
  assert.equal(statusCode, 200);
  const chart = body.data.hourlyChart;
  const h15 = chart.find((b) => b.hourLocal === 15);
  const h16 = chart.find((b) => b.hourLocal === 16);
  assert.ok(h15, 'esperaba bucket hora 15 local');
  assert.equal(h15.count, 1);
  assert.ok(h16, 'esperaba bucket hora 16 local');
  assert.equal(h16.count, 2);
  // suma de buckets == total de eventos agrupados
  const sum = chart.reduce((acc, b) => acc + b.count, 0);
  assert.equal(sum, 3);
});

test('D6: hourlyChart respeta otra zona (America/Mexico_City, UTC-6) distinto de Bogota', async () => {
  // 20:05Z en America/Mexico_City (UTC-6) -> 14 local (un dia con DST ya no aplica en 2026)
  const store = createMemoryStore({
    events: [evt('context_switch', 'A', '2026-12-13T20:05:00Z', 'e1')],
  });
  const { body } = await compute(store, ctxWith({ defaultTimeZone: 'America/Mexico_City' }));
  const chart = body.data.hourlyChart;
  assert.equal(chart.length, 1);
  assert.equal(chart[0].hourLocal, 14);
});

// ---------- now inyectable: resolvedVsStalled determinista ----------
test('now inyectable: resolvedVsStalled determinista con reloj fijo', async () => {
  const store = createMemoryStore({
    cases: [
      kase('A', 'open', '2026-12-13T19:00:00Z'),      // 60 min antes de NOW -> estancado (umbral 20)
      kase('B', 'open', '2026-12-13T19:55:00Z'),      // 5 min antes -> no estancado
      kase('C', 'resolved', '2026-12-13T10:00:00Z'),  // resuelto
    ],
  });
  const { body } = await compute(store, ctxWith({ stalledThresholdMinutes: 20 }));
  const r = body.data.resolvedVsStalled;
  assert.equal(r.resolved, 1);
  assert.equal(r.stalled, 1);
  assert.equal(r.thresholdMinutes, 20);
});

test('now inyectable: limite exacto del umbral (justo en el borde no cuenta como estancado)', async () => {
  // updatedAt exactamente NOW - 20min. La regla es updatedAt < now - threshold (estricto),
  // por lo que el borde exacto NO es estancado.
  const borderIso = new Date(NOW_MS - 20 * 60 * 1000).toISOString(); // 2026-12-13T19:40:00Z
  const store = createMemoryStore({
    cases: [kase('A', 'open', borderIso)],
  });
  const { body } = await compute(store, ctxWith({ stalledThresholdMinutes: 20 }));
  assert.equal(body.data.resolvedVsStalled.stalled, 0, 'el borde exacto no debe contar como estancado');
});

test('now inyectable: un minuto mas alla del umbral si cuenta como estancado', async () => {
  const beyondIso = new Date(NOW_MS - 21 * 60 * 1000).toISOString(); // 2026-12-13T19:39:00Z
  const store = createMemoryStore({
    cases: [kase('A', 'open', beyondIso)],
  });
  const { body } = await compute(store, ctxWith({ stalledThresholdMinutes: 20 }));
  assert.equal(body.data.resolvedVsStalled.stalled, 1);
});

test('now inyectable: sin ctx.now el modulo sigue operando (no rompe el contrato actual)', async () => {
  // Sin now inyectado, usa Date.now(). Solo verificamos que responde 200 y forma correcta.
  const store = createMemoryStore({ cases: [], events: [] });
  const res = await analyticsModule.compute(
    { requestContext: { http: { method: 'GET' } }, rawPath: '/analytics' },
    store,
    getContext() // sin now
  );
  assert.equal(res.statusCode, 200);
  const body = JSON.parse(res.body);
  assert.ok(body.data.resolvedVsStalled);
  assert.ok(Array.isArray(body.data.hourlyChart));
});
