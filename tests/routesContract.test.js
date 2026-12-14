// routesContract.test.js — Etapa 6: contrato E2E de rutas via router + memoryStore. Sin AWS.
// Verifica envoltura {data}/{error} y codigos HTTP por ruta. No invoca Bedrock (rutas IA probadas
// solo en sus caminos sin-modelo para no requerir AWS).
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createRouter } = require('../src/router');
const { createMemoryStore } = require('../src/store/memoryStore');
const { getContext } = require('../src/config');

function makeCtx(overrides = {}) {
  return { ...getContext(), demoUserId: 'demo-user-001', now: Date.parse('2026-12-13T23:00:00Z'), ...overrides };
}

function ev(method, rawPath, body) {
  return {
    requestContext: { http: { method } },
    rawPath,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  };
}

async function dispatch(store, ctx, method, rawPath, body) {
  const router = createRouter();
  const res = await router.dispatch(ev(method, rawPath, body), store, ctx);
  return { statusCode: res.statusCode, parsed: JSON.parse(res.body) };
}

test('GET /health => 200 { data: { ok: true } }', async () => {
  const { statusCode, parsed } = await dispatch(createMemoryStore(), makeCtx(), 'GET', '/health');
  assert.equal(statusCode, 200);
  assert.deepEqual(parsed, { data: { ok: true } });
});

test('POST /cases => 201 con { data }; GET /cases => 200 lista', async () => {
  const store = createMemoryStore();
  const ctx = makeCtx();
  const create = await dispatch(store, ctx, 'POST', '/cases', { note: 'nota E2E' });
  assert.equal(create.statusCode, 201);
  assert.ok(create.parsed.data.caseId);

  const list = await dispatch(store, ctx, 'GET', '/cases');
  assert.equal(list.statusCode, 200);
  assert.equal(list.parsed.data.length, 1);
});

test('POST /cases nota vacia => 400 { error: VALIDATION_ERROR }', async () => {
  const { statusCode, parsed } = await dispatch(createMemoryStore(), makeCtx(), 'POST', '/cases', { note: '' });
  assert.equal(statusCode, 400);
  assert.equal(parsed.error.code, 'VALIDATION_ERROR');
});

test('GET /cases/{id} inexistente => 404 { error: NOT_FOUND }', async () => {
  const { statusCode, parsed } = await dispatch(createMemoryStore(), makeCtx(), 'GET', '/cases/nope');
  assert.equal(statusCode, 404);
  assert.equal(parsed.error.code, 'NOT_FOUND');
});

test('PATCH /cases/{id} resolved => 200; refleja status', async () => {
  const store = createMemoryStore();
  const ctx = makeCtx();
  const create = await dispatch(store, ctx, 'POST', '/cases', { note: 'x' });
  const id = create.parsed.data.caseId;
  const patch = await dispatch(store, ctx, 'PATCH', `/cases/${id}`, { status: 'resolved' });
  assert.equal(patch.statusCode, 200);
  assert.equal(patch.parsed.data.status, 'resolved');
});

test('POST /cases/{id}/focus => 200 { data: { activeCaseId, activeSince, switched } }', async () => {
  const store = createMemoryStore();
  const ctx = makeCtx();
  const a = (await dispatch(store, ctx, 'POST', '/cases', { note: 'a' })).parsed.data.caseId;
  const b = (await dispatch(store, ctx, 'POST', '/cases', { note: 'b' })).parsed.data.caseId;
  const res = await dispatch(store, ctx, 'POST', `/cases/${a}/focus`);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(Object.keys(res.parsed.data).sort(), ['activeCaseId', 'activeSince', 'switched']);
  assert.equal(res.parsed.data.activeCaseId, a);
  assert.equal(res.parsed.data.switched, true, 'b era el caso activo (recien creado)');
  assert.ok(b);
});

test('POST /cases/{id}/focus caso inexistente => 404 NOT_FOUND', async () => {
  const { statusCode, parsed } = await dispatch(createMemoryStore(), makeCtx(), 'POST', '/cases/nope/focus');
  assert.equal(statusCode, 404);
  assert.equal(parsed.error.code, 'NOT_FOUND');
});

test('POST /events retirado => 404 (los clientes ya no escriben eventos)', async () => {
  const body = { eventId: 'e2', eventType: 'context_switch', userId: 'demo-user-001', caseId: 'x', occurredAt: '2026-12-13T22:00:00Z' };
  const { statusCode, parsed } = await dispatch(createMemoryStore(), makeCtx(), 'POST', '/events', body);
  assert.equal(statusCode, 404);
  assert.equal(parsed.error.code, 'NOT_FOUND');
});

test('GET /analytics => 200 con Analytics_Indicators (incluye bottlenecks)', async () => {
  const { statusCode, parsed } = await dispatch(createMemoryStore(), makeCtx({ defaultTimeZone: 'America/Bogota' }), 'GET', '/analytics');
  assert.equal(statusCode, 200);
  assert.ok(parsed.data.contextSwitches && parsed.data.bottlenecks);
  assert.equal(parsed.data.displayTimezone, 'America/Bogota');
});

test('POST /recommendations sin modelo => 502 { error: AI_ERROR } (sin invocar Bedrock)', async () => {
  const ctx = makeCtx({ bedrockModelId: '' });
  const { statusCode, parsed } = await dispatch(createMemoryStore(), ctx, 'POST', '/recommendations');
  assert.equal(statusCode, 502);
  assert.equal(parsed.error.code, 'AI_ERROR');
});

test('ruta inexistente => 404 { error: NOT_FOUND }', async () => {
  const { statusCode, parsed } = await dispatch(createMemoryStore(), makeCtx(), 'GET', '/no-such-route');
  assert.equal(statusCode, 404);
  assert.equal(parsed.error.code, 'NOT_FOUND');
});

test('OPTIONS (preflight CORS) => 204', async () => {
  const router = createRouter();
  const res = await router.dispatch(ev('OPTIONS', '/cases'), createMemoryStore(), makeCtx());
  assert.equal(res.statusCode, 204);
});
