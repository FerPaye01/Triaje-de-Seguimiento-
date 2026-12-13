// casesModule.test.js — Etapa 5: cobertura de casesModule con memoryStore. Sin AWS.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMemoryStore } = require('../src/store/memoryStore');
const casesModule = require('../src/modules/casesModule');
const { getContext } = require('../src/config');

const CTX = { ...getContext(), demoUserId: 'demo-user-001' };

function req(method, body, pathParameters) {
  return {
    requestContext: { http: { method } },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    pathParameters,
  };
}
const parse = (res) => ({ statusCode: res.statusCode, data: JSON.parse(res.body).data, error: JSON.parse(res.body).error });

async function createCase(store, note) {
  const res = await casesModule.create(req('POST', { note }), store, CTX);
  return parse(res);
}

// ---------- create ----------
test('create: nota valida => 201 con Case open, priority null, subtasks vacias', async () => {
  const store = createMemoryStore();
  const { statusCode, data } = await createCase(store, 'cobro duplicado');
  assert.equal(statusCode, 201);
  assert.equal(data.status, 'open');
  assert.equal(data.priority, null);
  assert.deepEqual(data.subtasks, []);
  assert.ok(data.caseId);
  assert.equal(data.createdAt, data.updatedAt);
});

test('create: nota vacia o solo-espacios => 400 field note', async () => {
  const store = createMemoryStore();
  const res = await casesModule.create(req('POST', { note: '   ' }), store, CTX);
  const { statusCode, error } = parse(res);
  assert.equal(statusCode, 400);
  assert.equal(error.field, 'note');
});

// ---------- list ----------
test('list: devuelve resumen de los casos del usuario', async () => {
  const store = createMemoryStore();
  await createCase(store, 'caso 1');
  await createCase(store, 'caso 2');
  const res = await casesModule.list(req('GET'), store, CTX);
  const { statusCode, data } = parse(res);
  assert.equal(statusCode, 200);
  assert.equal(data.length, 2);
  assert.ok('caseId' in data[0] && 'status' in data[0] && 'updatedAt' in data[0]);
});

// ---------- get ----------
test('get: caseId existente => 200 con Case completo', async () => {
  const store = createMemoryStore();
  const { data: created } = await createCase(store, 'detalle');
  const res = await casesModule.get(req('GET', undefined, { caseId: created.caseId }), store, CTX);
  const { statusCode, data } = parse(res);
  assert.equal(statusCode, 200);
  assert.equal(data.caseId, created.caseId);
});

test('get: caseId inexistente => 404', async () => {
  const store = createMemoryStore();
  const res = await casesModule.get(req('GET', undefined, { caseId: 'nope' }), store, CTX);
  assert.equal(parse(res).statusCode, 404);
});

// ---------- update: status ----------
test('update: cambiar status a resolved => 200 y persiste', async () => {
  const store = createMemoryStore();
  const { data: created } = await createCase(store, 'a resolver');
  const res = await casesModule.update(req('PATCH', { status: 'resolved' }, { caseId: created.caseId }), store, CTX);
  const { statusCode, data } = parse(res);
  assert.equal(statusCode, 200);
  assert.equal(data.status, 'resolved');
});

test('update: caseId inexistente => 404', async () => {
  const store = createMemoryStore();
  const res = await casesModule.update(req('PATCH', { status: 'resolved' }, { caseId: 'nope' }), store, CTX);
  assert.equal(parse(res).statusCode, 404);
});

// ---------- update: subtarea (atomico) ----------
test('update: completar subtarea emite subtask_completed (una sola vez, idempotente)', async () => {
  // Sembramos un caso con una subtarea.
  const store = createMemoryStore({
    cases: [{
      caseId: 'case-1', userId: 'demo-user-001', note: 'n', status: 'open', priority: 'Medium',
      subtasks: [{ id: 'st-1', text: 'hacer algo', done: false }],
      createdAt: '2026-12-13T20:00:00Z', updatedAt: '2026-12-13T20:00:00Z',
    }],
  });

  const res1 = await casesModule.update(req('PATCH', { subtaskId: 'st-1', done: true }, { caseId: 'case-1' }), store, CTX);
  assert.equal(parse(res1).statusCode, 200);

  // Repetir el PATCH no crea un segundo evento (idempotencia por eventId determinista).
  const res2 = await casesModule.update(req('PATCH', { subtaskId: 'st-1', done: true }, { caseId: 'case-1' }), store, CTX);
  assert.equal(parse(res2).statusCode, 200);

  const events = await store.queryEvents('demo-user-001');
  const completed = events.filter((e) => e.eventType === 'subtask_completed');
  assert.equal(completed.length, 1, 'debe haber exactamente un subtask_completed');
});

test('update: subtarea inexistente => 404', async () => {
  const store = createMemoryStore({
    cases: [{
      caseId: 'case-1', userId: 'demo-user-001', note: 'n', status: 'open', priority: null,
      subtasks: [], createdAt: '2026-12-13T20:00:00Z', updatedAt: '2026-12-13T20:00:00Z',
    }],
  });
  const res = await casesModule.update(req('PATCH', { subtaskId: 'no-existe', done: true }, { caseId: 'case-1' }), store, CTX);
  assert.equal(parse(res).statusCode, 404);
});

test('update: sin cambios (body vacio) => 400', async () => {
  const store = createMemoryStore();
  const { data: created } = await createCase(store, 'x');
  const res = await casesModule.update(req('PATCH', {}, { caseId: created.caseId }), store, CTX);
  assert.equal(parse(res).statusCode, 400);
});
