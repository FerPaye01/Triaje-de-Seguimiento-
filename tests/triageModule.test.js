const test = require('node:test');
const assert = require('node:assert/strict');
const { BedrockRuntimeClient } = require('@aws-sdk/client-bedrock-runtime');
const { createMemoryStore } = require('../src/store/memoryStore');
const { triage } = require('../src/modules/triageModule');

const ctx = {
  demoUserId: 'demo-user-001',
  awsRegion: 'us-east-2',
  bedrockModelId: 'us.amazon.nova-2-lite-v1:0',
};
const parse = (res) => (typeof res.body === 'string' ? JSON.parse(res.body) : res.body);
const seed = () =>
  createMemoryStore({
    cases: [
      {
        caseId: 'case-1',
        userId: 'demo-user-001',
        note: 'Cobro duplicado',
        status: 'open',
        priority: null,
        subtasks: [],
        createdAt: '2026-12-13T20:00:00Z',
        updatedAt: '2026-12-13T20:00:00Z',
      },
    ],
  });
const reply = (text) => async () => ({
  output: { message: { role: 'assistant', content: [{ text }] } },
});
const good = JSON.stringify({
  priority: 'High',
  subtasks: [{ id: 'st-1', text: 'Revisar' }],
  customerUpdateDraft: 'Hola',
});
const event = { pathParameters: { caseId: 'case-1' } };

test('segundo triaje reutiliza el resultado y no llama a Bedrock', async (t) => {
  const send = t.mock.method(BedrockRuntimeClient.prototype, 'send', reply(good));
  const store = seed();
  const first = await triage(event, store, ctx);
  const second = await triage(event, store, ctx);
  assert.equal(first.statusCode, 200);
  assert.equal(second.statusCode, 200);
  assert.equal(send.mock.callCount(), 1);
  assert.deepEqual(parse(second).data, parse(first).data);
});

test('salida inválida de Bedrock devuelve 502 y no persiste', async (t) => {
  t.mock.method(BedrockRuntimeClient.prototype, 'send', reply('esto no es JSON'));
  const store = seed();
  const res = await triage(event, store, ctx);
  assert.equal(res.statusCode, 502);
  assert.equal(parse(res).error.code, 'AI_ERROR');
  const saved = await store.getCase('demo-user-001', 'case-1');
  assert.ok(!saved.triageResult);
});

test('caseId inexistente devuelve 404', async () => {
  const res = await triage({ pathParameters: { caseId: 'nope' } }, seed(), ctx);
  assert.equal(res.statusCode, 404);
});