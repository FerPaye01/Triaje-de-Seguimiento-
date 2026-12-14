// aiModules.test.js — Etapa 5: triaje y recomendaciones.
// - triageModule/recommendationModule: caminos que NO invocan Bedrock (reutilizacion, 404, 502
//   sin modelo), probados con memoryStore sin tocar AWS.
// - bedrock.js: validacion de salida con un client.send() SIMULADO (sin red ni credenciales).
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMemoryStore } = require('../src/store/memoryStore');
const triageModule = require('../src/modules/triageModule');
const recommendationModule = require('../src/modules/recommendationModule');
const { invokeTriage, invokeRecommendations } = require('../src/bedrock');
const { getContext } = require('../src/config');

const CTX = { ...getContext(), demoUserId: 'demo-user-001', bedrockModelId: 'us.amazon.nova-2-lite-v1:0' };
const CTX_NO_MODEL = { ...CTX, bedrockModelId: '' };

function triageReq(caseId) {
  return { requestContext: { http: { method: 'POST' } }, pathParameters: { caseId } };
}
const parse = (res) => ({ statusCode: res.statusCode, body: JSON.parse(res.body) });

// client.send() simulado: devuelve una respuesta Converse con el texto dado. Sin red.
function fakeBedrockClient(assistantText) {
  return {
    async send() {
      return { output: { message: { role: 'assistant', content: [{ text: assistantText }] } } };
    },
  };
}

// ---------- triageModule: caminos SIN Bedrock ----------
test('triage: caseId faltante => 400', async () => {
  const store = createMemoryStore();
  const { statusCode } = parse(await triageModule.triage(triageReq(undefined), store, CTX));
  assert.equal(statusCode, 400);
});

test('triage: caso inexistente => 404 (no invoca Bedrock)', async () => {
  const store = createMemoryStore();
  const { statusCode } = parse(await triageModule.triage(triageReq('nope'), store, CTX));
  assert.equal(statusCode, 404);
});

test('triage: reutiliza triageResult existente SIN invocar Bedrock', async () => {
  const existing = { priority: 'High', subtasks: [{ id: 'st-1', text: 'x', done: false }], customerUpdateDraft: 'draft' };
  const store = createMemoryStore({
    cases: [{
      caseId: 'case-1', userId: 'demo-user-001', note: 'n', status: 'open', priority: 'High',
      subtasks: existing.subtasks, triageResult: existing,
      createdAt: '2026-12-13T20:00:00Z', updatedAt: '2026-12-13T20:00:00Z',
    }],
  });
  const { statusCode, body } = parse(await triageModule.triage(triageReq('case-1'), store, CTX));
  assert.equal(statusCode, 200);
  assert.deepEqual(body.data, existing);
});

test('triage: sin modelo configurado => 502 AI_ERROR (no intenta invocar)', async () => {
  const store = createMemoryStore({
    cases: [{
      caseId: 'case-1', userId: 'demo-user-001', note: 'n', status: 'open', priority: null,
      subtasks: [], triageResult: null, createdAt: '2026-12-13T20:00:00Z', updatedAt: '2026-12-13T20:00:00Z',
    }],
  });
  const { statusCode, body } = parse(await triageModule.triage(triageReq('case-1'), store, CTX_NO_MODEL));
  assert.equal(statusCode, 502);
  assert.equal(body.error.code, 'AI_ERROR');
});

// ---------- recommendationModule: camino SIN Bedrock ----------
test('recommendations: sin modelo configurado => 502 AI_ERROR', async () => {
  const store = createMemoryStore();
  const req = { requestContext: { http: { method: 'POST' } } };
  const { statusCode, body } = parse(await recommendationModule.generate(req, store, CTX_NO_MODEL));
  assert.equal(statusCode, 502);
  assert.equal(body.error.code, 'AI_ERROR');
});

// ---------- bedrock.js: validacion de salida con send() simulado (sin red) ----------
test('invokeTriage: salida valida se normaliza (priority, subtasks, draft)', async () => {
  const client = fakeBedrockClient(JSON.stringify({
    priority: 'High',
    subtasks: [{ id: 'st-1', text: 'verificar', done: false }],
    customerUpdateDraft: 'Estamos revisando.',
  }));
  const r = await invokeTriage(client, 'model', 'nota');
  assert.equal(r.priority, 'High');
  assert.equal(r.subtasks.length, 1);
  assert.equal(r.customerUpdateDraft, 'Estamos revisando.');
});

test('invokeTriage: priority invalida => AI_ERROR', async () => {
  const client = fakeBedrockClient(JSON.stringify({
    priority: 'Urgent', subtasks: [{ id: 'st-1', text: 'x' }], customerUpdateDraft: 'd',
  }));
  await assert.rejects(() => invokeTriage(client, 'model', 'nota'), /AI_ERROR: Invalid priority: Urgent/);
});

test('invokeTriage: JSON no parseable => AI_ERROR', async () => {
  const client = fakeBedrockClient('esto no es json');
  await assert.rejects(() => invokeTriage(client, 'model', 'nota'), /AI_ERROR: .*JSON/);
});

test('invokeRecommendations: exactamente 3 => ok', async () => {
  const client = fakeBedrockClient(JSON.stringify({ recommendations: ['a', 'b', 'c'] }));
  const r = await invokeRecommendations(client, 'model', { contextSwitches: 1 });
  assert.equal(r.recommendations.length, 3);
});

test('invokeRecommendations: distinto de 3 => AI_ERROR', async () => {
  const client = fakeBedrockClient(JSON.stringify({ recommendations: ['a', 'b'] }));
  await assert.rejects(() => invokeRecommendations(client, 'model', {}), /AI_ERROR: Expected exactly 3 recommendations, got 2/);
});
