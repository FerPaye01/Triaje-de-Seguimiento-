'use strict';

// Etapa 1: integridad, idempotencia y validacion de casesModule a traves del router real.
// memoryStore; la paridad con DynamoDB la cubren storeContract.* y dynamoStoreCommands.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMemoryStore } = require('../src/store/memoryStore');
const { createRouter } = require('../src/router');
const { LIMITS } = require('../src/validation');

const USER = 'demo-user-001';
const ctx = { demoUserId: USER, stalledThresholdMinutes: 20, defaultTimeZone: 'America/Bogota', bedrockModelId: '' };
const router = createRouter();

function call(store, method, path, body, headers = {}) {
  const event = {
    requestContext: { http: { method } },
    rawPath: path,
    headers,
    body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
  };
  return router.dispatch(event, store, ctx).then((r) => ({ status: r.statusCode, headers: r.headers, body: JSON.parse(r.body) }));
}

function seededStore() {
  return createMemoryStore({
    cases: [{
      caseId: 'case-1', userId: USER, note: 'n', status: 'open', priority: 'High',
      subtasks: [{ id: 'st-1', text: 'uno', done: false }, { id: 'st-2', text: 'dos', done: false }],
      triageResult: { priority: 'High' },
      createdAt: '2026-12-14T10:00:00.000Z', updatedAt: '2026-12-14T10:00:00.000Z',
    }],
  });
}

// ---------- P1: status + subtarea ----------
test('P1: PATCH con status y subtarea aplica ambos y registra un solo evento', async () => {
  const store = seededStore();
  const res = await call(store, 'PATCH', '/cases/case-1', { status: 'resolved', subtaskId: 'st-1', done: true });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.status, 'resolved');
  assert.equal(res.body.data.subtasks[0].done, true);
  const events = await store.queryEvents(USER);
  assert.deepEqual(events.map((e) => e.eventType), ['subtask_completed']);
});

test('P1: subtarea ya completada + status nuevo => se aplica el status sin segundo evento', async () => {
  const store = seededStore();
  await call(store, 'PATCH', '/cases/case-1', { subtaskId: 'st-1', done: true });
  const res = await call(store, 'PATCH', '/cases/case-1', { status: 'resolved', subtaskId: 'st-1', done: true });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.status, 'resolved');
  assert.equal((await store.queryEvents(USER)).length, 1);
});

// ---------- P2: colision de eventId ----------
test('P2: eventId ocupado con la subtarea pendiente => 409 CONFLICT y nada aplicado', async () => {
  const store = seededStore();
  await store.putEvent({ eventId: 'evt-case-1-st-2', eventType: 'context_switch', userId: USER, caseId: 'case-1', occurredAt: '2026-12-14T10:01:00.000Z' });
  const res = await call(store, 'PATCH', '/cases/case-1', { status: 'resolved', subtaskId: 'st-2', done: true });
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, 'CONFLICT');
  const after = await store.getCase(USER, 'case-1');
  assert.equal(after.subtasks[1].done, false);
  assert.equal(after.status, 'open');
});

test('P2: reintento legitimo de una subtarea completada sigue siendo 200', async () => {
  const store = seededStore();
  const first = await call(store, 'PATCH', '/cases/case-1', { subtaskId: 'st-2', done: true });
  const again = await call(store, 'PATCH', '/cases/case-1', { subtaskId: 'st-2', done: true });
  assert.equal(first.status, 200);
  assert.equal(again.status, 200);
  assert.equal(again.body.data.subtasks[1].done, true);
});

// ---------- Idempotencia de POST /cases ----------
test('idempotencia: misma Idempotency-Key y misma nota => mismo caso, 201, sin duplicar', async () => {
  const store = createMemoryStore();
  const key = 'key-1234567890';
  const a = await call(store, 'POST', '/cases', { note: 'cobro duplicado' }, { 'idempotency-key': key });
  const b = await call(store, 'POST', '/cases', { note: 'cobro duplicado' }, { 'Idempotency-Key': key });
  assert.equal(a.status, 201);
  assert.equal(b.status, 201);
  assert.equal(a.body.data.caseId, b.body.data.caseId);
  assert.equal(b.headers['idempotent-replayed'], 'true');
  assert.equal(a.headers['idempotent-replayed'], undefined);
  assert.equal((await store.queryCases(USER)).length, 1);
  assert.equal((await store.queryEvents(USER)).length, 1);
});

test('idempotencia: misma clave con otra nota => 409 field Idempotency-Key y el caso original intacto', async () => {
  const store = createMemoryStore();
  const key = 'key-abcdefghij';
  await call(store, 'POST', '/cases', { note: 'original' }, { 'idempotency-key': key });
  const res = await call(store, 'POST', '/cases', { note: 'distinta' }, { 'idempotency-key': key });
  assert.equal(res.status, 409);
  assert.equal(res.body.error.field, 'Idempotency-Key');
  const [only] = await store.queryCases(USER);
  assert.equal(only.note, 'original');
});

test('idempotencia: respuesta perdida tras el commit => el reintento con la misma clave recupera el caso', async () => {
  const inner = createMemoryStore();
  let first = true;
  // Simula que la transaccion se confirma pero la respuesta no llega (timeout de red).
  const store = {
    ...inner,
    async createCaseWithEventAtomic(c, e) {
      const res = await inner.createCaseWithEventAtomic(c, e);
      if (first) { first = false; throw new Error('socket hang up'); }
      return res;
    },
  };
  const key = 'key-lost-response';
  const lost = await call(store, 'POST', '/cases', { note: 'nota' }, { 'idempotency-key': key });
  assert.equal(lost.status, 500);
  const retry = await call(store, 'POST', '/cases', { note: 'nota' }, { 'idempotency-key': key });
  assert.equal(retry.status, 201);
  assert.equal(retry.headers['idempotent-replayed'], 'true');
  assert.equal((await inner.queryCases(USER)).length, 1);
});

test('idempotencia: sin clave cada POST crea un caso distinto (comportamiento previo)', async () => {
  const store = createMemoryStore();
  const a = await call(store, 'POST', '/cases', { note: 'x' });
  const b = await call(store, 'POST', '/cases', { note: 'x' });
  assert.notEqual(a.body.data.caseId, b.body.data.caseId);
});

test('idempotencia: clave con formato invalido => 400 field Idempotency-Key', async () => {
  const store = createMemoryStore();
  for (const bad of ['corta', 'tiene espacios ok', 'x'.repeat(LIMITS.IDEMPOTENCY_KEY_MAX_CHARS + 1)]) {
    const res = await call(store, 'POST', '/cases', { note: 'x' }, { 'idempotency-key': bad });
    assert.equal(res.status, 400, bad);
    assert.equal(res.body.error.field, 'Idempotency-Key');
  }
});

// ---------- Validacion de entrada ----------
const VALIDATION_CASES = [
  ['POST', '/cases', { note: 123 }, 400, 'note'],
  ['POST', '/cases', { note: ['a'] }, 400, 'note'],
  ['POST', '/cases', { note: 'x'.repeat(LIMITS.NOTE_MAX_CHARS + 1) }, 400, 'note'],
  ['PATCH', '/cases/case-1', { status: 'closed' }, 400, 'status'],
  ['PATCH', '/cases/case-1', { status: 5 }, 400, 'status'],
  ['PATCH', '/cases/case-1', { subtaskId: 'st-1', done: false }, 400, 'done'],
  ['PATCH', '/cases/case-1', { subtaskId: 'st-1' }, 400, 'done'],
  ['PATCH', '/cases/case-1', { done: true }, 400, 'subtaskId'],
  ['PATCH', '/cases/case-1', { subtaskId: 'st#1', done: true }, 400, 'subtaskId'],
  ['PATCH', '/cases/case-1', { subtaskId: 7, done: true }, 400, 'subtaskId'],
  ['PATCH', '/cases/case%23x', { status: 'resolved' }, 400, 'caseId'],
  ['GET', `/cases/${'a'.repeat(LIMITS.ID_MAX_CHARS + 1)}`, undefined, 400, 'caseId'],
  ['POST', '/cases/case%23x/triage', undefined, 400, 'caseId'],
];
for (const [method, path, body, status, field] of VALIDATION_CASES) {
  test(`validacion: ${method} ${path.slice(0, 40)} ${JSON.stringify(body)?.slice(0, 40)} => ${status} field ${field}`, async () => {
    const store = seededStore();
    const res = await call(store, method, path, body);
    assert.equal(res.status, status);
    assert.equal(res.body.error.code, 'VALIDATION_ERROR');
    assert.equal(res.body.error.field, field);
    const after = await store.getCase(USER, 'case-1');
    assert.equal(after.status, 'open');
  });
}

test('validacion: nota en el limite exacto se acepta', async () => {
  const res = await call(createMemoryStore(), 'POST', '/cases', { note: 'x'.repeat(LIMITS.NOTE_MAX_CHARS) });
  assert.equal(res.status, 201);
});

test('validacion: body mayor al limite => 413 PAYLOAD_TOO_LARGE sin escribir', async () => {
  const store = createMemoryStore();
  const res = await call(store, 'POST', '/cases', JSON.stringify({ note: 'x', pad: 'y'.repeat(LIMITS.BODY_MAX_BYTES) }));
  assert.equal(res.status, 413);
  assert.equal(res.body.error.code, 'PAYLOAD_TOO_LARGE');
  assert.equal((await store.queryCases(USER)).length, 0);
});

test('validacion: PATCH sin cambios => 400 nothing to update', async () => {
  const res = await call(seededStore(), 'PATCH', '/cases/case-1', {});
  assert.equal(res.status, 400);
});

test('reabrir: status "open" sobre un caso resuelto se acepta (transicion soportada)', async () => {
  const store = seededStore();
  await call(store, 'PATCH', '/cases/case-1', { status: 'resolved' });
  const res = await call(store, 'PATCH', '/cases/case-1', { status: 'open' });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.status, 'open');
});

// ---------- URI malformada ----------
test('URI malformada en un parametro de ruta => 400 controlado (no excepcion)', async () => {
  for (const [method, path] of [['GET', '/cases/%E0%A4%A'], ['PATCH', '/cases/%ZZ'], ['POST', '/cases/%E0%A4%A/triage']]) {
    const res = await call(seededStore(), method, path, method === 'PATCH' ? { status: 'resolved' } : undefined);
    assert.equal(res.status, 400, path);
    assert.equal(res.body.error.code, 'VALIDATION_ERROR');
  }
});

// ---------- Cabecera opcional x-session-id ----------
test('x-session-id valido se guarda en case_created y subtask_completed; invalido o enorme => null', async () => {
  const store = seededStore();
  await call(store, 'POST', '/cases', { note: 'con sesion' }, { 'x-session-id': 'sess-abc123' });
  await call(store, 'POST', '/cases', { note: 'sesion invalida' }, { 'x-session-id': 'sess con espacios #1' });
  await call(store, 'PATCH', '/cases/case-1', { subtaskId: 'st-1', done: true }, { 'x-session-id': 'x'.repeat(LIMITS.SESSION_ID_MAX_CHARS + 1) });
  await call(store, 'PATCH', '/cases/case-1', { subtaskId: 'st-2', done: true }, { 'x-session-id': 'sess-patch' });

  const events = await store.queryEvents(USER);
  const created = events.filter((e) => e.eventType === 'case_created').map((e) => e.sessionId).sort();
  assert.deepEqual(created, [null, 'sess-abc123'].sort());
  const bySubtask = Object.fromEntries(events.filter((e) => e.eventType === 'subtask_completed').map((e) => [e.eventId, e.sessionId]));
  assert.equal(bySubtask['evt-case-1-st-1'], null, 'la sesion demasiado larga no se persiste');
  assert.equal(bySubtask['evt-case-1-st-2'], 'sess-patch');
});
