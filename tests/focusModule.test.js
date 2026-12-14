'use strict';

// POST /cases/{caseId}/focus (arquitectura de eventos B): el backend decide cuando hay un cambio
// real de caso activo y es el unico que escribe context_switch. Router + memoryStore, sin AWS.
// La semantica de la transaccion en DynamoDB se cubre en dynamoStoreCommands.test.js y en la suite
// de contrato (storeContract.*).

const test = require('node:test');
const assert = require('node:assert/strict');
const { createRouter } = require('../src/router');
const { createMemoryStore } = require('../src/store/memoryStore');
const { getContext } = require('../src/config');
const { ConflictError } = require('../src/errors');
const { LIMITS } = require('../src/validation');
const analyticsModule = require('../src/modules/analyticsModule');

const USER = 'demo-user-001';
const T0 = Date.parse('2026-12-14T15:00:00.000Z'); // 10:00 en Bogota

function seeded(caseIds = ['case-a', 'case-b', 'case-c', 'case-d', 'case-e']) {
  return createMemoryStore({
    cases: caseIds.map((caseId) => ({
      caseId, userId: USER, note: caseId, status: 'open', subtasks: [], updatedAt: '2026-12-14T14:00:00.000Z',
    })),
  });
}

function makeCaller(store) {
  const router = createRouter();
  let now = T0;
  const call = async (method, path, body, { raw, headers } = {}) => {
    const event = {
      requestContext: { http: { method } },
      rawPath: path,
      headers,
      body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined,
    };
    const ctx = { ...getContext(), demoUserId: USER, defaultTimeZone: 'America/Bogota', now };
    const res = await router.dispatch(event, store, ctx);
    return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
  };
  return {
    call,
    focus: (caseId, body) => call('POST', `/cases/${caseId}/focus`, body),
    setNow: (ms) => { now = ms; },
    advance: (ms) => { now += ms; },
  };
}

const switches = async (store) =>
  (await store.queryEvents(USER))
    .filter((e) => e.eventType === 'context_switch')
    .sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt));

test('focus: primer foco del usuario => switched true y context_switch generado por el servidor', async () => {
  const store = seeded();
  const api = makeCaller(store);
  const res = await api.focus('case-a', { sessionId: 'sess-tab1' });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.data, { activeCaseId: 'case-a', activeSince: new Date(T0).toISOString(), switched: true });

  const [ev] = await switches(store);
  assert.equal(ev.caseId, 'case-a');
  assert.equal(ev.userId, USER);
  assert.equal(ev.sessionId, 'sess-tab1');
  assert.equal(ev.occurredAt, new Date(T0).toISOString());
  assert.match(ev.eventId, /^evt-switch-[0-9a-f-]{36}$/);
});

test('focus: re-enfocar el caso activo (reintento, recarga, otra pestana) => switched false, sin evento', async () => {
  const store = seeded();
  const api = makeCaller(store);
  await api.focus('case-a');
  api.advance(60_000);
  const again = await api.focus('case-a');
  assert.equal(again.status, 200);
  assert.equal(again.body.data.switched, false);
  assert.equal(again.body.data.activeSince, new Date(T0).toISOString(), 'activeSince no cambia');
  assert.equal((await switches(store)).length, 1);
});

test('focus: alternar A -> B -> A registra cada cambio real', async () => {
  const store = seeded();
  const api = makeCaller(store);
  for (const id of ['case-a', 'case-b', 'case-a']) {
    const r = await api.focus(id);
    assert.equal(r.body.data.switched, true);
    api.advance(1000);
  }
  assert.deepEqual((await switches(store)).map((e) => e.caseId), ['case-a', 'case-b', 'case-a']);
});

test('focus: dos pestanas enfocan el mismo caso a la vez => un solo context_switch', async () => {
  const store = seeded();
  const api = makeCaller(store);
  const results = await Promise.all([api.focus('case-b', { sessionId: 'sess-tab1' }), api.focus('case-b', { sessionId: 'sess-tab2' })]);
  assert.deepEqual(results.map((r) => r.status), [200, 200]);
  assert.deepEqual(results.map((r) => r.body.data.switched).sort(), [false, true]);
  assert.equal((await switches(store)).length, 1);
});

test('focus: solicitudes concurrentes a casos distintos => un evento por cambio y estado = ultimo evento', async () => {
  const store = seeded();
  const api = makeCaller(store);
  await Promise.all(['case-a', 'case-b', 'case-c'].map((id) => api.focus(id)));
  const evs = await switches(store);
  assert.equal(evs.length, 3);
  const state = await store.getFocusState(USER);
  assert.equal(state.activeCaseId, evs[evs.length - 1].caseId, 'el caso activo coincide con el context_switch mas reciente');
  const times = evs.map((e) => Date.parse(e.occurredAt));
  assert.equal(new Set(times).size, 3, 'occurredAt estrictamente creciente aun con el mismo reloj');
});

test('focus: reloj del servidor que retrocede => occurredAt nunca anterior al cambio previo', async () => {
  const store = seeded();
  const api = makeCaller(store);
  await api.focus('case-a');
  api.setNow(T0 - 5000); // otra instancia con el reloj 5 s atrasado
  const r = await api.focus('case-b');
  assert.equal(r.body.data.activeSince, new Date(T0 + 1).toISOString());
});

test('focus: crear un caso lo deja activo SIN context_switch; volver al anterior SI cuenta', async () => {
  const store = seeded();
  const api = makeCaller(store);
  await api.focus('case-a');
  const created = await api.call('POST', '/cases', { note: 'nuevo' });
  assert.equal(created.status, 201);
  const newId = created.body.data.caseId;

  assert.equal((await store.getFocusState(USER)).activeCaseId, newId);
  assert.equal((await api.focus(newId)).body.data.switched, false, 'la UI ya muestra el caso creado');
  assert.equal((await api.focus('case-a')).body.data.switched, true, 'regresar al caso anterior es un cambio real');
  assert.deepEqual((await switches(store)).map((e) => e.caseId), ['case-a', 'case-a']);
});

test('focus: repetir una creacion idempotente no cambia el caso activo', async () => {
  const store = seeded();
  const api = makeCaller(store);
  const headers = { 'idempotency-key': 'req-focus-replay-1' };
  const first = await api.call('POST', '/cases', { note: 'uno' }, { headers });
  await api.focus('case-b');
  const replay = await api.call('POST', '/cases', { note: 'uno' }, { headers });
  assert.equal(replay.body.data.caseId, first.body.data.caseId);
  assert.equal((await store.getFocusState(USER)).activeCaseId, 'case-b');
});

test('focus: el body no puede fijar eventId, occurredAt, eventType ni caseId del evento', async () => {
  const store = seeded();
  const api = makeCaller(store);
  const r = await api.focus('case-a', {
    eventId: 'evt-forjado', occurredAt: '2020-01-01T00:00:00Z', eventType: 'case_created', caseId: 'case-b', userId: 'otro',
  });
  assert.equal(r.status, 200);
  const [ev] = await switches(store);
  assert.notEqual(ev.eventId, 'evt-forjado');
  assert.equal(ev.occurredAt, new Date(T0).toISOString());
  assert.equal(ev.caseId, 'case-a');
  assert.equal(ev.userId, USER);
});

test('focus: validaciones de entrada', async () => {
  const store = seeded();
  const api = makeCaller(store);

  const missing = await api.focus('no-existe');
  assert.equal(missing.status, 404);
  assert.equal(missing.body.error.code, 'NOT_FOUND');
  assert.equal(await store.getFocusState(USER), null, 'un 404 no toca el estado');

  const badId = await api.call('POST', '/cases/bad%23id/focus');
  assert.equal(badId.status, 400);
  assert.equal(badId.body.error.field, 'caseId');

  const badUri = await api.call('POST', '/cases/%E0%A4%A/focus');
  assert.equal(badUri.status, 400);

  const badSession = await api.focus('case-a', { sessionId: 'a b#c' });
  assert.equal(badSession.status, 400);
  assert.equal(badSession.body.error.field, 'sessionId');

  const badJson = await api.call('POST', '/cases/case-a/focus', undefined, { raw: '{ roto' });
  assert.equal(badJson.status, 400);

  const tooLarge = await api.call('POST', '/cases/case-a/focus', undefined, { raw: JSON.stringify({ pad: 'x'.repeat(LIMITS.BODY_MAX_BYTES) }) });
  assert.equal(tooLarge.status, 413);

  assert.equal((await switches(store)).length, 0, 'ninguna solicitud invalida escribe eventos');
});

test('focus: GET no esta permitido y POST /events ya no existe', async () => {
  const api = makeCaller(seeded());
  assert.equal((await api.call('GET', '/cases/case-a/focus')).status, 404);
  assert.equal((await api.call('POST', '/events', { eventType: 'context_switch' })).status, 404);
});

test('focus: ConflictError del store => 409 CONFLICT; error inesperado => 500 sin detalles', async () => {
  const store = seeded();
  const api = makeCaller(store);
  store.setFailNextTransaction(new ConflictError('CONCURRENT_UPDATE', 'busy'));
  const busy = await api.focus('case-a');
  assert.equal(busy.status, 409);
  assert.equal(busy.body.error.code, 'CONFLICT');

  store.setFailNextTransaction(new Error('boom interno'));
  const boom = await api.focus('case-a');
  assert.equal(boom.status, 500);
  assert.doesNotMatch(JSON.stringify(boom.body), /boom interno/);
  assert.equal((await switches(store)).length, 0);
});

test('focus -> analitica: 4 casos distintos en 20 min cuentan una ventana de dispersion; re-enfocar no infla', async () => {
  const store = seeded();
  const api = makeCaller(store);
  for (const id of ['case-a', 'case-a', 'case-b', 'case-b', 'case-c', 'case-d']) {
    await api.focus(id);
    api.advance(3 * 60_000);
  }
  assert.equal((await switches(store)).length, 4, 'los re-enfoques del mismo caso no generan eventos');

  const ctx = { ...getContext(), demoUserId: USER, defaultTimeZone: 'America/Bogota', now: T0 + 60 * 60_000 };
  const res = await analyticsModule.compute({ requestContext: { http: { method: 'GET' } } }, store, ctx);
  const data = JSON.parse(res.body).data;
  assert.deepEqual(data.contextSwitches, { value: 1, insufficientData: false });
});
