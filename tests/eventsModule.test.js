const test = require('node:test');
const assert = require('node:assert/strict');
const { createMemoryStore } = require('../src/store/memoryStore');
const { ingest } = require('../src/modules/eventsModule');

// Tarea 4.2: eventsModule.ingest con store en memoria (sin AWS).
const ctx = { demoUserId: 'demo-user-001' };
const store = () => createMemoryStore({
  cases: [{ caseId: 'c-1', userId: 'demo-user-001', status: 'open', note: 'n', subtasks: [] }],
});
const req = (body) => ({ body: JSON.stringify(body) });
const parse = (res) => JSON.parse(res.body);
const validEvent = (over = {}) => ({
  eventId: 'evt-1',
  eventType: 'context_switch',
  userId: 'demo-user-001',
  caseId: 'c-1',
  sessionId: 'sess-1',
  occurredAt: '2026-12-14T13:00:00Z',
  ...over,
});

test('mismo eventId enviado 3 veces => todas 200, solo la primera no es duplicado, un solo registro', async () => {
  const s = store();
  const results = [];
  for (let i = 0; i < 3; i++) results.push(await ingest(req(validEvent()), s, ctx));
  assert.deepEqual(results.map((r) => r.statusCode), [200, 200, 200]);
  assert.deepEqual(results.map((r) => parse(r).data), [
    { accepted: true, duplicate: false },
    { accepted: true, duplicate: true },
    { accepted: true, duplicate: true },
  ]);
  const events = await s.queryEvents('demo-user-001');
  assert.equal(events.filter((e) => e.eventId === 'evt-1').length, 1);
});

test('el evento persistido conserva occurredAt exacto y sessionId', async () => {
  const s = store();
  await ingest(req(validEvent({ occurredAt: '2026-12-14T13:00:00.123Z' })), s, ctx);
  const [ev] = await s.queryEvents('demo-user-001');
  assert.equal(ev.occurredAt, '2026-12-14T13:00:00.123Z');
  assert.equal(ev.sessionId, 'sess-1');
});

for (const field of ['eventId', 'eventType', 'userId', 'occurredAt']) {
  test(`falta ${field} => 400 VALIDATION_ERROR con field ${field} y no persiste`, async () => {
    const s = store();
    const body = validEvent();
    delete body[field];
    const res = await ingest(req(body), s, ctx);
    assert.equal(res.statusCode, 400);
    assert.equal(parse(res).error.code, 'VALIDATION_ERROR');
    assert.equal(parse(res).error.field, field);
    assert.equal((await s.queryEvents('demo-user-001')).length, 0);
  });
}

test('context_switch sin caseId => 400 con field caseId', async () => {
  const body = validEvent();
  delete body.caseId;
  const res = await ingest(req(body), store(), ctx);
  assert.equal(res.statusCode, 400);
  assert.equal(parse(res).error.field, 'caseId');
});

test('occurredAt que no es ISO 8601 UTC => 400 con field occurredAt', async () => {
  const res = await ingest(req(validEvent({ occurredAt: '2026-12-14 13:00:00' })), store(), ctx);
  assert.equal(res.statusCode, 400);
  assert.equal(parse(res).error.field, 'occurredAt');
});

test('userId distinto del demo user => 400', async () => {
  const res = await ingest(req(validEvent({ userId: 'otro' })), store(), ctx);
  assert.equal(res.statusCode, 400);
});

test('eventType desconocido (pause_detected, descartado) => 400', async () => {
  const res = await ingest(req(validEvent({ eventType: 'pause_detected' })), store(), ctx);
  assert.equal(res.statusCode, 400);
});

test('context_switch sobre caso inexistente => 404 y no persiste', async () => {
  const s = store();
  const res = await ingest(req(validEvent({ caseId: 'no-existe' })), s, ctx);
  assert.equal(res.statusCode, 404);
  assert.equal((await s.queryEvents('demo-user-001')).length, 0);
});
