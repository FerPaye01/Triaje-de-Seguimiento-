// eventsModule.test.js — deterministic unit tests for P3 event ingestion (node:test, no AWS).
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../src/modules/eventsModule');
const { createFakeStore } = require('../src/store/fakeStore');

const USER = 'demo-user-001';

function validContextSwitch(overrides = {}) {
  return {
    eventId: 'evt-001',
    eventType: 'context_switch',
    userId: USER,
    caseId: 'case-0b55',
    occurredAt: '2026-12-13T20:16:00Z',
    ...overrides,
  };
}

// ---------- Validation (Req 4.4, 10.1) ----------
test('valid context_switch is accepted and persisted (Req 4.1/4.5)', async () => {
  const store = createFakeStore();
  const r = await E.ingestEvent(validContextSwitch(), store);
  assert.equal(r.statusCode, 200);
  assert.deepEqual(r.body, { data: { accepted: true, duplicate: false } });
  const events = await store.queryEvents(USER);
  assert.equal(events.length, 1);
  assert.equal(events[0].eventId, 'evt-001');
});

test('missing caseId => 400 VALIDATION_ERROR field caseId', async () => {
  const store = createFakeStore();
  const ev = validContextSwitch();
  delete ev.caseId;
  const r = await E.ingestEvent(ev, store);
  assert.equal(r.statusCode, 400);
  assert.equal(r.body.error.code, 'VALIDATION_ERROR');
  assert.equal(r.body.error.field, 'caseId');
  assert.equal((await store.queryEvents(USER)).length, 0);
});

test('missing occurredAt => 400 field occurredAt', async () => {
  const store = createFakeStore();
  const ev = validContextSwitch();
  delete ev.occurredAt;
  const r = await E.ingestEvent(ev, store);
  assert.equal(r.statusCode, 400);
  assert.equal(r.body.error.field, 'occurredAt');
});

test('missing eventId => 400 field eventId', async () => {
  const store = createFakeStore();
  const ev = validContextSwitch();
  delete ev.eventId;
  const r = await E.ingestEvent(ev, store);
  assert.equal(r.statusCode, 400);
  assert.equal(r.body.error.field, 'eventId');
});

test('unknown eventType => 400 field eventType', async () => {
  const store = createFakeStore();
  const r = await E.ingestEvent(validContextSwitch({ eventType: 'pause_detected' }), store);
  assert.equal(r.statusCode, 400);
  assert.equal(r.body.error.field, 'eventType');
});

test('non-ISO occurredAt => 400 field occurredAt', async () => {
  const store = createFakeStore();
  const r = await E.ingestEvent(validContextSwitch({ occurredAt: 'not-a-date' }), store);
  assert.equal(r.statusCode, 400);
  assert.equal(r.body.error.field, 'occurredAt');
});

test('whitespace-only caseId => 400 field caseId', async () => {
  const store = createFakeStore();
  const r = await E.ingestEvent(validContextSwitch({ caseId: '   ' }), store);
  assert.equal(r.statusCode, 400);
  assert.equal(r.body.error.field, 'caseId');
});

test('null event body => 400', async () => {
  const store = createFakeStore();
  const r = await E.ingestEvent(null, store);
  assert.equal(r.statusCode, 400);
  assert.equal(r.body.error.code, 'VALIDATION_ERROR');
});

// ---------- Idempotency (Req 4.3) ----------
test('same eventId sent twice => one record, both success, second marked duplicate', async () => {
  const store = createFakeStore();
  const ev = validContextSwitch({ eventId: 'evt-dup' });

  const r1 = await E.ingestEvent(ev, store);
  const r2 = await E.ingestEvent(ev, store);

  assert.equal(r1.statusCode, 200);
  assert.equal(r1.body.data.duplicate, false);
  assert.equal(r2.statusCode, 200);
  assert.equal(r2.body.data.duplicate, true);

  const events = await store.queryEvents(USER);
  assert.equal(events.length, 1); // exactly one record
});

test('same eventId N times => still one record', async () => {
  const store = createFakeStore();
  const ev = validContextSwitch({ eventId: 'evt-n' });
  for (let i = 0; i < 5; i += 1) {
    const r = await E.ingestEvent(ev, store);
    assert.equal(r.statusCode, 200);
  }
  assert.equal((await store.queryEvents(USER)).length, 1);
});

test('different eventIds => separate records', async () => {
  const store = createFakeStore();
  await E.ingestEvent(validContextSwitch({ eventId: 'a' }), store);
  await E.ingestEvent(validContextSwitch({ eventId: 'b' }), store);
  assert.equal((await store.queryEvents(USER)).length, 2);
});

// ---------- Normalization / optional fields ----------
test('sessionId preserved when present (Req 10.2)', async () => {
  const store = createFakeStore();
  await E.ingestEvent(validContextSwitch({ sessionId: 'sess-01' }), store);
  const [e] = await store.queryEvents(USER);
  assert.equal(e.sessionId, 'sess-01');
});

test('extra non-contract fields are dropped on persist', async () => {
  const store = createFakeStore();
  await E.ingestEvent(validContextSwitch({ junk: 'should-not-persist' }), store);
  const [e] = await store.queryEvents(USER);
  assert.equal(e.junk, undefined);
  assert.equal(e.occurredAt, '2026-12-13T20:16:00Z'); // occurredAt preserved exactly (Req 4.5)
});

test('validateEvent returns ok for a valid event', () => {
  assert.deepEqual(E.validateEvent(validContextSwitch()), { ok: true });
});
