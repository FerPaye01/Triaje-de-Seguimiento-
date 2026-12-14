// edgeCases.test.js — Casos limite encontrados en el analisis de robustez (14 dic).
// Cada test reproduce un fallo real observado contra el dev-server antes del fix.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createRouter } = require('../src/router');
const { createMemoryStore } = require('../src/store/memoryStore');
const { getContext } = require('../src/config');
const { MAX_NOTE_LENGTH } = require('../src/modules/casesModule');
const { isValidIsoUtc } = require('../src/modules/eventsModule');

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

// ---------------------------------------------------------------- POST /cases

test('EC1: note numerica o array => 400 field note (antes 500)', async () => {
  for (const note of [123, ['a'], { a: 1 }, true]) {
    const { statusCode, parsed } = await call(createMemoryStore(), makeCtx(), 'POST', '/cases', { note });
    assert.equal(statusCode, 400, `note=${JSON.stringify(note)}`);
    assert.equal(parsed.error.field, 'note');
  }
});

test('EC2: note solo con caracteres invisibles => 400', async () => {
  const { statusCode } = await call(createMemoryStore(), makeCtx(), 'POST', '/cases', { note: '​ ﻿ ' });
  assert.equal(statusCode, 400);
});

test('EC3: note mas larga que el limite => 400; justo en el limite => 201', async () => {
  const tooLong = await call(createMemoryStore(), makeCtx(), 'POST', '/cases', { note: 'x'.repeat(MAX_NOTE_LENGTH + 1) });
  assert.equal(tooLong.statusCode, 400);
  const atLimit = await call(createMemoryStore(), makeCtx(), 'POST', '/cases', { note: 'x'.repeat(MAX_NOTE_LENGTH) });
  assert.equal(atLimit.statusCode, 201);
});

// ---------------------------------------------------------------- GET /cases

test('EC4: GET /cases incluye subtasksCount y subtasksDoneCount (evita N+1 del frontend)', async () => {
  const c = triagedCase();
  c.subtasks = [{ ...c.subtasks[0], done: true }, c.subtasks[1]];
  const store = createMemoryStore({ cases: [c] });
  const { statusCode, parsed } = await call(store, makeCtx(), 'GET', '/cases');
  assert.equal(statusCode, 200);
  assert.equal(parsed.data[0].subtasksCount, 2);
  assert.equal(parsed.data[0].subtasksDoneCount, 1);
});

// ---------------------------------------------------------------- router

test('EC5: caseId con % mal formado => 400 con envoltura (antes URIError fuera del try)', async () => {
  const { statusCode, parsed } = await call(createMemoryStore(), makeCtx(), 'GET', '/cases/%E0%A4%A');
  assert.equal(statusCode, 400);
  assert.equal(parsed.error.code, 'VALIDATION_ERROR');
});

// ---------------------------------------------------------------- PATCH /cases/{id}

test('EC6: PATCH con status invalido => 400 field status (antes "nothing to update")', async () => {
  const store = createMemoryStore({ cases: [triagedCase()] });
  const { statusCode, parsed } = await call(store, makeCtx(), 'PATCH', '/cases/case-1', { status: 'closed' });
  assert.equal(statusCode, 400);
  assert.equal(parsed.error.field, 'status');
});

test('EC7: PATCH status + subtarea juntos aplica AMBOS (antes se perdia el status)', async () => {
  const store = createMemoryStore({ cases: [triagedCase()] });
  const ctx = makeCtx();
  const { statusCode, parsed } = await call(store, ctx, 'PATCH', '/cases/case-1', {
    status: 'resolved', subtaskId: 'st-1', done: true,
  });
  assert.equal(statusCode, 200);
  assert.equal(parsed.data.status, 'resolved');
  assert.equal(parsed.data.subtasks.find((s) => s.id === 'st-1').done, true);

  const after = await call(store, ctx, 'GET', '/cases/case-1');
  assert.equal(after.parsed.data.status, 'resolved');
});

test('EC8: PATCH done:false o subtaskId no-string => 400 explicito', async () => {
  const store = createMemoryStore({ cases: [triagedCase()] });
  const a = await call(store, makeCtx(), 'PATCH', '/cases/case-1', { subtaskId: 'st-1', done: false });
  assert.equal(a.statusCode, 400);
  assert.equal(a.parsed.error.field, 'done');
  const b = await call(store, makeCtx(), 'PATCH', '/cases/case-1', { subtaskId: 1, done: true });
  assert.equal(b.statusCode, 400);
  assert.equal(b.parsed.error.field, 'subtaskId');
});

// ---------------------------------------------------------------- POST /events

test('EC9: eventId no-string => 400 y /analytics sigue respondiendo 200', async () => {
  const store = createMemoryStore({ cases: [triagedCase()] });
  const ctx = makeCtx();
  const res = await call(store, ctx, 'POST', '/events', switchEvent({ eventId: { a: 1 } }));
  assert.equal(res.statusCode, 400);
  assert.equal(res.parsed.error.field, 'eventId');
  const analytics = await call(store, ctx, 'GET', '/analytics');
  assert.equal(analytics.statusCode, 200);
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

test('EC11: fecha imposible o futura => 400 field occurredAt', async () => {
  const store = createMemoryStore({ cases: [triagedCase()] });
  for (const occurredAt of ['2026-13-45T99:99:99Z', '2026-02-30T10:00:00Z', '2099-01-01T00:00:00Z']) {
    const { statusCode, parsed } = await call(store, makeCtx(), 'POST', '/events', switchEvent({ occurredAt }));
    assert.equal(statusCode, 400, occurredAt);
    assert.equal(parsed.error.field, 'occurredAt');
  }
  assert.equal(isValidIsoUtc('2026-12-13T22:30:00.123Z'), true);
});

test('EC12: el cliente no puede emitir subtask_completed ni case_created (inflaria el enfoque)', async () => {
  const store = createMemoryStore({ cases: [triagedCase()] });
  for (const eventType of ['subtask_completed', 'case_created']) {
    const { statusCode, parsed } = await call(store, makeCtx(), 'POST', '/events', switchEvent({ eventType }));
    assert.equal(statusCode, 400, eventType);
    assert.equal(parsed.error.field, 'eventType');
  }
});

test('EC13: eventId con prefijo reservado del backend => 400; la subtarea se puede completar', async () => {
  const store = createMemoryStore({ cases: [triagedCase()] });
  const ctx = makeCtx();
  const squat = await call(store, ctx, 'POST', '/events', switchEvent({ eventId: 'evt-case-1-st-2' }));
  assert.equal(squat.statusCode, 400);

  const done = await call(store, ctx, 'PATCH', '/cases/case-1', { subtaskId: 'st-2', done: true });
  assert.equal(done.statusCode, 200);
  assert.equal(done.parsed.data.subtasks.find((s) => s.id === 'st-2').done, true);
});

// ---------------------------------------------------------------- POST /cases/{id}/triage

test('EC14: triaje reutilizado devuelve subtareas vigentes (no la copia original done:false)', async () => {
  const c = triagedCase();
  c.subtasks = [{ ...c.subtasks[0], done: true }, c.subtasks[1]];
  const store = createMemoryStore({ cases: [c] });
  const { statusCode, parsed } = await call(store, makeCtx(), 'POST', '/cases/case-1/triage');
  assert.equal(statusCode, 200);
  assert.equal(parsed.data.subtasks.find((s) => s.id === 'st-1').done, true);
  assert.equal(parsed.data.customerUpdateDraft, 'Hola');
});
