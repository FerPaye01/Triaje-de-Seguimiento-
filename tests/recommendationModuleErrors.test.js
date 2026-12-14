const test = require('node:test');
const assert = require('node:assert/strict');
const { BedrockRuntimeClient } = require('@aws-sdk/client-bedrock-runtime');
const { createMemoryStore } = require('../src/store/memoryStore');
const { fail } = require('../src/http');
const analyticsModule = require('../src/modules/analyticsModule');
const { generate } = require('../src/modules/recommendationModule');

// Contrato de errores de POST /recommendations. Todo simulado: analytics y Bedrock estan mockeados.
const ctx = {
  demoUserId: 'demo-user-001',
  awsRegion: 'us-east-2',
  bedrockModelId: 'us.amazon.nova-2-lite-v1:0',
  stalledThresholdMinutes: 20,
  displayTimezone: 'America/Bogota',
};
const INDICATORS = {
  contextSwitches: { value: 5, insufficientData: false },
  focusIndex: { focusBlocks: 2, subtasksInBlocks: 4, insufficientData: false },
  resolvedVsStalled: { resolved: 3, stalled: 1, thresholdMinutes: 20 },
  hourlyChart: [],
  displayTimezone: 'America/Bogota',
};
const parse = (res) => JSON.parse(res.body);
const analyticsReply = (body) => async () => ({ statusCode: 200, headers: {}, body });

function setup(t, analyticsBody) {
  t.mock.method(console, 'error', () => {});
  t.mock.method(analyticsModule, 'compute', analyticsReply(analyticsBody));
  return t.mock.method(BedrockRuntimeClient.prototype, 'send', async () => {
    throw new Error('Bedrock no debia invocarse');
  });
}

const INVALID_BODIES = {
  'string que no es JSON': 'not json',
  'JSON sin data': '{}',
  'data null': '{"data":null}',
  'data incompleto (sin focusIndex)': JSON.stringify({ data: { contextSwitches: { value: 1 } } }),
};

for (const [label, body] of Object.entries(INVALID_BODIES)) {
  test(`body de analytics invalido (${label}) => 500 INTERNAL_ERROR y no se invoca Bedrock`, async (t) => {
    const send = setup(t, body);
    const res = await generate({}, createMemoryStore(), ctx);

    assert.equal(res.statusCode, 500);
    assert.deepEqual(parse(res), { error: { code: 'INTERNAL_ERROR', message: 'failed to generate recommendations' } });
    assert.equal(send.mock.calls.length, 0);
  });
}

test('body de analytics ya parseado (objeto) tambien se acepta', async (t) => {
  t.mock.method(console, 'error', () => {});
  t.mock.method(analyticsModule, 'compute', analyticsReply({ data: INDICATORS }));
  t.mock.method(BedrockRuntimeClient.prototype, 'send', async () => ({
    output: { message: { role: 'assistant', content: [{ text: JSON.stringify({ recommendations: ['a', 'b', 'c'] }) }] } },
  }));

  const res = await generate({}, createMemoryStore(), ctx);
  assert.equal(res.statusCode, 200);
  assert.equal(parse(res).data.recommendations.length, 3);
});

test('si analytics responde un error, se propaga tal cual y no se invoca Bedrock', async (t) => {
  t.mock.method(console, 'error', () => {});
  const analyticsError = fail(500, 'INTERNAL_ERROR', 'failed to compute analytics');
  t.mock.method(analyticsModule, 'compute', async () => analyticsError);
  const send = t.mock.method(BedrockRuntimeClient.prototype, 'send', async () => {
    throw new Error('Bedrock no debia invocarse');
  });

  const res = await generate({}, createMemoryStore(), ctx);
  assert.equal(res, analyticsError);
  assert.equal(send.mock.calls.length, 0);
});

test('si Bedrock falla (throttling/permisos) => 502 AI_ERROR con la envoltura { error: { code, message } }', async (t) => {
  t.mock.method(console, 'error', () => {});
  t.mock.method(analyticsModule, 'compute', analyticsReply(JSON.stringify({ data: INDICATORS })));
  t.mock.method(BedrockRuntimeClient.prototype, 'send', async () => {
    throw new Error('AccessDeniedException: not authorized');
  });

  const res = await generate({}, createMemoryStore(), ctx);
  assert.equal(res.statusCode, 502);
  const body = parse(res);
  assert.equal(body.error.code, 'AI_ERROR');
  assert.deepEqual(Object.keys(body.error).sort(), ['code', 'message']);
});

test('respuesta truncada por max_tokens => 502 AI_ERROR', async (t) => {
  t.mock.method(console, 'error', () => {});
  t.mock.method(analyticsModule, 'compute', analyticsReply(JSON.stringify({ data: INDICATORS })));
  t.mock.method(BedrockRuntimeClient.prototype, 'send', async () => ({
    stopReason: 'max_tokens',
    output: { message: { role: 'assistant', content: [{ text: '{"recommendations": ["a", "b"' }] } },
  }));

  const res = await generate({}, createMemoryStore(), ctx);
  assert.equal(res.statusCode, 502);
  assert.equal(parse(res).error.code, 'AI_ERROR');
  assert.match(parse(res).error.message, /stopReason: max_tokens/);
});
