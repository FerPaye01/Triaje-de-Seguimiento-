// edgeCases.test.js — Casos limite encontrados en el analisis de robustez (14 dic).
// Cada test reproduce un fallo real observado contra el dev-server antes del fix.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createRouter } = require('../src/router');
const { createMemoryStore } = require('../src/store/memoryStore');
const { getContext } = require('../src/config');

const NOW_ISO = '2026-12-13T23:00:00Z';

function makeCtx(overrides = {}) {
  return { ...getContext(), demoUserId: 'demo-user-001', now: Date.parse(NOW_ISO), bedrockModelId: '', ...overrides };
}

function ev(method, rawPath, body) {
  return {
    requestContext: { http: { method } },
    rawPath,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  };
}

async function call(store, ctx, method, rawPath, body) {
  const res = await createRouter().dispatch(ev(method, rawPath, body), store, ctx);
  return { statusCode: res.statusCode, parsed: JSON.parse(res.body) };
}

function triagedCase(overrides = {}) {
  const subtasks = [
    { id: 'st-1', text: 'Revisar', done: false },
    { id: 'st-2', text: 'Contactar', done: false },
  ];
  return {
    caseId: 'case-1',
    userId: 'demo-user-001',
    note: 'Cobro duplicado',
    status: 'open',
    priority: 'High',
    subtasks,
    triageResult: { priority: 'High', subtasks, customerUpdateDraft: 'Hola' },
    createdAt: '2026-12-13T22:00:00Z',
    updatedAt: '2026-12-13T22:00:00Z',
    ...overrides,
  };
}

function switchEvent(overrides = {}) {
  return {
    eventId: 'evt-abc-1',
    eventType: 'context_switch',
    userId: 'demo-user-001',
    caseId: 'case-1',
    occurredAt: '2026-12-13T22:30:00Z',
    ...overrides,
  };
}

test('EC4: GET /cases incluye subtasksCount y subtasksDoneCount (evita N+1 del frontend)', async () => {
  const c = triagedCase();
  c.subtasks = [{ ...c.subtasks[0], done: true }, c.subtasks[1]];
  const store = createMemoryStore({ cases: [c] });
  const { statusCode, parsed } = await call(store, makeCtx(), 'GET', '/cases');
  assert.equal(statusCode, 200);
  assert.equal(parsed.data[0].subtasksCount, 2);
  assert.equal(parsed.data[0].subtasksDoneCount, 1);
});

test('EC10: /analytics tolera datos corruptos ya persistidos (eventId objeto, fecha invalida)', async () => {
  // Store stub: devuelve los eventos tal cual (memoryStore indexa por eventId y colapsaria
  // los ids-objeto en uno solo, ocultando el fallo).
  const analyticsModule = require('../src/modules/analyticsModule');
  const events = [
    switchEvent({ eventId: { a: 1 } }),
    switchEvent({ eventId: { b: 2 } }),
    switchEvent({ eventId: { c: 3 } }),
    switchEvent({ eventId: 'evt-x-2', occurredAt: 'no-es-fecha' }),
    switchEvent({ eventId: 'evt-x-3' }),
  ];
  const stub = {
    queryCases: async () => [triagedCase()],
    queryEvents: async () => events,
    getUserProfile: async () => null,
  };
  const res = await analyticsModule.compute(ev('GET', '/analytics'), stub, makeCtx());
  assert.equal(res.statusCode, 200);
});

