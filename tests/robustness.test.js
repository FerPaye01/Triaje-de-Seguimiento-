// robustness.test.js — Etapa 4: parsing unificado (D3) + atomicidad de case_created (R3).
// Todo local con memoryStore. Sin AWS.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMemoryStore } = require('../src/store/memoryStore');
const casesModule = require('../src/modules/casesModule');
const eventsModule = require('../src/modules/eventsModule');
const { getContext } = require('../src/config');

const CTX = { ...getContext(), demoUserId: 'demo-user-001' };

function withBody(obj, extra = {}) {
  return { requestContext: { http: { method: 'POST' } }, body: JSON.stringify(obj), ...extra };
}
function withRawBody(raw) {
  return { requestContext: { http: { method: 'POST' } }, body: raw };
}

// ---------- 4a: parsing unificado -> 400 (no 500) ----------
test('D3: casesModule.create con JSON malformado => 400 VALIDATION_ERROR (no 500)', async () => {
  const store = createMemoryStore();
  const res = await casesModule.create(withRawBody('{ not valid json'), store, CTX);
  assert.equal(res.statusCode, 400);
  assert.equal(JSON.parse(res.body).error.code, 'VALIDATION_ERROR');
});

test('D3: casesModule.create con body array (no objeto) => 400', async () => {
  const store = createMemoryStore();
  const res = await casesModule.create(withRawBody('[1,2,3]'), store, CTX);
  assert.equal(res.statusCode, 400);
});

test('D3: casesModule.create con nota valida sigue devolviendo 201', async () => {
  const store = createMemoryStore();
  const res = await casesModule.create(withBody({ note: 'cobro duplicado' }), store, CTX);
  assert.equal(res.statusCode, 201);
});

test('D3: eventsModule.ingest con JSON malformado => 400 VALIDATION_ERROR (no 500)', async () => {
  const store = createMemoryStore();
  const res = await eventsModule.ingest(withRawBody('{ broken'), store, CTX);
  assert.equal(res.statusCode, 400);
  assert.equal(JSON.parse(res.body).error.code, 'VALIDATION_ERROR');
});

test('D3: eventsModule.ingest con evento valido sigue funcionando (200)', async () => {
  // El caso debe existir: ingest valida existencia para eventos distintos de case_created (404 si no).
  const store = createMemoryStore({
    cases: [{ caseId: 'case-1', userId: 'demo-user-001', status: 'open', updatedAt: '2026-12-13T20:00:00Z' }],
  });
  const ev = {
    eventId: 'e1', eventType: 'context_switch', userId: 'demo-user-001',
    caseId: 'case-1', occurredAt: '2026-12-13T20:16:00Z',
  };
  const res = await eventsModule.ingest(withBody(ev), store, CTX);
  assert.equal(res.statusCode, 200);
});

// ---------- 4b: atomicidad de case_created ----------
test('R3: create persiste Case y case_created juntos (atomico, caso feliz)', async () => {
  const store = createMemoryStore();
  const res = await casesModule.create(withBody({ note: 'nota A' }), store, CTX);
  assert.equal(res.statusCode, 201);
  const created = JSON.parse(res.body).data;

  const cases = await store.queryCases('demo-user-001');
  const events = await store.queryEvents('demo-user-001');
  assert.equal(cases.length, 1);
  assert.equal(events.length, 1);
  assert.equal(events[0].eventType, 'case_created');
  assert.equal(events[0].caseId, created.caseId);
});

test('R3: si la transaccion falla, NO queda ni el Case ni el evento (todo-o-nada)', async () => {
  const store = createMemoryStore();
  // Armamos el fallo de la proxima transaccion (simula TransactionCanceled de DynamoDB).
  store.setFailNextTransaction(new Error('simulated transaction failure'));

  const res = await casesModule.create(withBody({ note: 'nota que fallara' }), store, CTX);
  assert.equal(res.statusCode, 500, 'un fallo de transaccion se reporta como error');

  const cases = await store.queryCases('demo-user-001');
  const events = await store.queryEvents('demo-user-001');
  assert.equal(cases.length, 0, 'no debe quedar el Case si la transaccion fallo');
  assert.equal(events.length, 0, 'no debe quedar el evento si la transaccion fallo');
});

test('R3: nota vacia no intenta transaccion ni persiste nada => 400', async () => {
  const store = createMemoryStore();
  const res = await casesModule.create(withBody({ note: '   ' }), store, CTX);
  assert.equal(res.statusCode, 400);
  assert.equal((await store.queryCases('demo-user-001')).length, 0);
});
