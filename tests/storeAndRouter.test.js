const test = require('node:test');
const assert = require('node:assert/strict');
const { createMemoryStore } = require('../src/store/memoryStore');
const { createRouter } = require('../src/router');
const { getContext } = require('../src/config');

test('GET /health devuelve { data: { ok: true } } con status 200', async () => {
  const router = createRouter();
  const store = createMemoryStore();
  const ctx = getContext();

  const res = await router.dispatch(
    { requestContext: { http: { method: 'GET' } }, rawPath: '/health' },
    store,
    ctx
  );

  assert.equal(res.statusCode, 200);
  assert.deepEqual(JSON.parse(res.body), { data: { ok: true } });
});

test('Ruta inexistente devuelve 404 con envoltura { error }', async () => {
  const router = createRouter();
  const store = createMemoryStore();
  const ctx = getContext();

  const res = await router.dispatch(
    { requestContext: { http: { method: 'GET' } }, rawPath: '/unknown' },
    store,
    ctx
  );

  assert.equal(res.statusCode, 404);
  const body = JSON.parse(res.body);
  assert.equal(body.error.code, 'NOT_FOUND');
});

test('Router extrae caseId en /cases/{caseId}/triage y delega al modulo', async () => {
  let capturedCaseId = null;
  const router = createRouter({
    triage: {
      triage: async (event) => {
        capturedCaseId = event.pathParameters.caseId;
        return { statusCode: 200, body: JSON.stringify({ data: { ok: true } }) };
      },
    },
  });

  const res = await router.dispatch(
    { requestContext: { http: { method: 'POST' } }, rawPath: '/cases/case-0a12/triage' },
    createMemoryStore(),
    getContext()
  );

  assert.equal(res.statusCode, 200);
  assert.equal(capturedCaseId, 'case-0a12');
});

test('memoryStore.putEvent es idempotente por eventId', async () => {
  const store = createMemoryStore();
  const evt = {
    eventId: 'evt-1',
    eventType: 'context_switch',
    userId: 'demo-user-001',
    caseId: 'case-1',
    occurredAt: '2026-12-13T20:00:00Z',
  };

  const first = await store.putEvent(evt);
  const second = await store.putEvent({ ...evt, occurredAt: '2026-12-13T20:05:00Z' });
  const all = await store.queryEvents('demo-user-001');

  assert.deepEqual(first, { accepted: true, duplicate: false });
  assert.deepEqual(second, { accepted: true, duplicate: true });
  assert.equal(all.length, 1);
  assert.equal(all[0].occurredAt, '2026-12-13T20:00:00Z');
});

test('memoryStore.completeSubtaskAtomic es todo-o-nada e idempotente', async () => {
  const store = createMemoryStore({
    cases: [
      {
        caseId: 'case-0a12',
        userId: 'demo-user-001',
        note: 'Cobro duplicado',
        status: 'open',
        priority: 'High',
        subtasks: [{ id: 'st-1', text: 'Revisar pasarela', done: false }],
        createdAt: '2026-12-13T20:00:00Z',
        updatedAt: '2026-12-13T20:00:00Z',
      },
    ],
  });

  const evt = {
    eventId: 'evt-subtask-case-0a12-st-1',
    eventType: 'subtask_completed',
    userId: 'demo-user-001',
    caseId: 'case-0a12',
    occurredAt: '2026-12-13T20:10:00Z',
  };

  // Simular fallo de transaccion: no debe quedar subtarea done ni evento
  store.setFailNextTransaction(new Error('DynamoDB transaction failed'));
  await assert.rejects(
    () => store.completeSubtaskAtomic('demo-user-001', 'case-0a12', 'st-1', evt, '2026-12-13T20:10:00Z'),
    /DynamoDB transaction failed/
  );
  const afterFailCase = await store.getCase('demo-user-001', 'case-0a12');
  const afterFailEvents = await store.queryEvents('demo-user-001');
  assert.equal(afterFailCase.subtasks[0].done, false);
  assert.equal(afterFailEvents.length, 0);

  // Ejecucion exitosa
  const okRes = await store.completeSubtaskAtomic('demo-user-001', 'case-0a12', 'st-1', evt, '2026-12-13T20:10:00Z');
  assert.equal(okRes.duplicate, false);
  assert.equal(okRes.caseItem.subtasks[0].done, true);

  // Reintento idempotente: no duplica evento
  const retryRes = await store.completeSubtaskAtomic('demo-user-001', 'case-0a12', 'st-1', evt, '2026-12-13T20:11:00Z');
  assert.equal(retryRes.duplicate, true);
  assert.equal((await store.queryEvents('demo-user-001')).length, 1);
});
