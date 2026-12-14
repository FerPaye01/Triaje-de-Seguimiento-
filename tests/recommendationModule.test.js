const test = require('node:test');
const assert = require('node:assert/strict');
const { BedrockRuntimeClient } = require('@aws-sdk/client-bedrock-runtime');
const { createMemoryStore } = require('../src/store/memoryStore');
const { ok } = require('../src/http');
const analyticsModule = require('../src/modules/analyticsModule');
const { generate } = require('../src/modules/recommendationModule');

const ctx = {
  demoUserId: 'demo-user-001',
  awsRegion: 'us-east-2',
  bedrockModelId: 'us.amazon.nova-2-lite-v1:0',
  stalledThresholdMinutes: 20,
  displayTimezone: 'America/Bogota',
};
const parse = (res) => (typeof res.body === 'string' ? JSON.parse(res.body) : res.body);
const reply = (text) => async () => ({
  output: { message: { role: 'assistant', content: [{ text }] } },
});

const mockIndicators = {
  contextSwitches: { value: 5, insufficientData: false },
  focusIndex: { focusBlocks: 2, subtasksInBlocks: 4, insufficientData: false },
  resolvedVsStalled: { resolved: 3, stalled: 1, thresholdMinutes: 20 },
  hourlyChart: [],
  displayTimezone: 'America/Bogota',
};

test('generate devuelve 200 con 3 recomendaciones, disclaimer y envía métricas reales al prompt', async (t) => {
  t.mock.method(analyticsModule, 'compute', async () => ok(mockIndicators));
  const send = t.mock.method(
    BedrockRuntimeClient.prototype,
    'send',
    reply(
      JSON.stringify({
        recommendations: [
          'Agrupar casos similares en bloques de enfoque.',
          'Atender primero el caso estancado.',
          'Reducir cambios de contexto entre tareas.',
        ],
      })
    )
  );

  const store = createMemoryStore({
    cases: [
      { caseId: 'c-1', userId: 'demo-user-001', status: 'open', note: 'Test', subtasks: [] },
    ],
  });

  const res = await generate({}, store, ctx);
  assert.equal(res.statusCode, 200);

  const body = parse(res);
  assert.equal(body.data.recommendations.length, 3);
  assert.equal(body.data.disclaimer, 'Sugerencias generadas por IA');

  const prompt = send.mock.calls[0].arguments[0].input.messages[0].content[0].text;
  assert.match(prompt, /Dispersión \(cambios de contexto\): 5/);
  assert.match(prompt, /Bloques de enfoque: 2 \(4 subtareas en bloques\)/);
  assert.match(prompt, /Casos resueltos: 3/);
  assert.match(prompt, /Casos estancados \(> 20 min\): 1/);
  assert.match(prompt, /Casos abiertos: 1/);
});

test('generate devuelve 502 AI_ERROR cuando Bedrock devuelve 2 recomendaciones', async (t) => {
  t.mock.method(analyticsModule, 'compute', async () => ok(mockIndicators));
  t.mock.method(
    BedrockRuntimeClient.prototype,
    'send',
    reply(
      JSON.stringify({
        recommendations: ['Solo una recomendación.', 'Solo dos recomendaciones.'],
      })
    )
  );

  const res = await generate({}, createMemoryStore(), ctx);
  assert.equal(res.statusCode, 502);
  assert.equal(parse(res).error.code, 'AI_ERROR');
});