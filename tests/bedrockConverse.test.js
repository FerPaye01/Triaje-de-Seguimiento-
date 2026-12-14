const test = require('node:test');
const assert = require('node:assert/strict');
const { ConverseCommand } = require('@aws-sdk/client-bedrock-runtime');
const { invokeTriage, invokeRecommendations } = require('../src/bedrock');

// Todo simulado: el cliente es un objeto local con send(); no hay red ni credenciales AWS.
const MODEL_ID = 'us.amazon.nova-2-lite-v1:0';
const SUMMARY = {
  contextSwitches: 4, focusBlocks: 1, subtasksInBlocks: 2, resolved: 1, stalled: 0, openCases: 3, thresholdMinutes: 20,
};
const VALID_TRIAGE = JSON.stringify({
  priority: 'High',
  subtasks: [{ id: 'st-1', text: 'Revisar' }],
  customerUpdateDraft: 'Estamos revisando.',
});
const VALID_RECS = JSON.stringify({ recommendations: ['a', 'b', 'c'] });

function fakeClient(response) {
  const commands = [];
  return {
    commands,
    async send(command) {
      commands.push(command);
      return response;
    },
  };
}
const textResponse = (text, extra = {}) => ({
  output: { message: { role: 'assistant', content: [{ text }] } },
  ...extra,
});
const silence = (t) => t.mock.method(console, 'error', () => {});

const CALLS = [
  ['invokeTriage', (client) => invokeTriage(client, MODEL_ID, 'nota de prueba'), VALID_TRIAGE],
  ['invokeRecommendations', (client) => invokeRecommendations(client, MODEL_ID, SUMMARY), VALID_RECS],
];

// ---------- Forma del comando Converse ----------

test('invokeTriage envia un ConverseCommand con modelId, un mensaje de usuario e inferenceConfig', async () => {
  const client = fakeClient(textResponse(VALID_TRIAGE));
  await invokeTriage(client, MODEL_ID, 'nota con detalle XYZ');

  assert.equal(client.commands.length, 1);
  const [command] = client.commands;
  assert.ok(command instanceof ConverseCommand);
  assert.equal(command.input.modelId, MODEL_ID);
  assert.equal(command.input.messages.length, 1);
  assert.equal(command.input.messages[0].role, 'user');
  assert.equal(command.input.messages[0].content.length, 1);
  assert.match(command.input.messages[0].content[0].text, /nota con detalle XYZ/);
  assert.deepEqual(command.input.inferenceConfig, { maxTokens: 1000 });
  // No debe quedar rastro del formato InvokeModel/Anthropic.
  assert.equal(command.input.body, undefined);
  assert.equal(command.input.contentType, undefined);
});

test('invokeRecommendations envia un ConverseCommand con modelId, indicadores en el prompt e inferenceConfig', async () => {
  const client = fakeClient(textResponse(VALID_RECS));
  await invokeRecommendations(client, MODEL_ID, SUMMARY);

  assert.equal(client.commands.length, 1);
  const [command] = client.commands;
  assert.ok(command instanceof ConverseCommand);
  assert.equal(command.input.modelId, MODEL_ID);
  assert.equal(command.input.messages[0].role, 'user');
  const prompt = command.input.messages[0].content[0].text;
  assert.match(prompt, /Casos abiertos: 3/);
  assert.match(prompt, /Casos resueltos: 1/);
  assert.deepEqual(command.input.inferenceConfig, { maxTokens: 1000 });
  assert.equal(command.input.body, undefined);
});

// ---------- Respuesta sin bloques de texto ----------

const NO_TEXT_RESPONSES = {
  'solo reasoningContent': { output: { message: { content: [{ reasoningContent: { reasoningText: { text: 'x' } } }] } } },
  'content vacio': { output: { message: { content: [] } } },
  'message sin content': { output: { message: {} } },
  'output sin message': { output: {} },
  'respuesta vacia': {},
  'bloque text vacio': textResponse(''),
};

for (const [fnName, call] of CALLS) {
  for (const [label, response] of Object.entries(NO_TEXT_RESPONSES)) {
    test(`${fnName}: ${label} => AI_ERROR "No content in Bedrock response"`, async (t) => {
      silence(t);
      await assert.rejects(() => call(fakeClient(response)), /^Error: AI_ERROR: No content in Bedrock response$/);
    });
  }
}

// ---------- Respuesta truncada o con stopReason inesperado ----------

for (const [fnName, call, valid] of CALLS) {
  for (const stopReason of ['max_tokens', 'content_filtered', 'guardrail_intervened', 'tool_use']) {
    test(`${fnName}: stopReason ${stopReason} => AI_ERROR aunque el JSON sea valido`, async (t) => {
      silence(t);
      await assert.rejects(
        () => call(fakeClient(textResponse(valid, { stopReason }))),
        new RegExp(`^Error: AI_ERROR: Unexpected stopReason: ${stopReason}$`)
      );
    });
  }

  test(`${fnName}: JSON cortado por max_tokens => AI_ERROR por stopReason (no por parseo)`, async (t) => {
    silence(t);
    const truncated = valid.slice(0, Math.floor(valid.length / 2));
    await assert.rejects(
      () => call(fakeClient(textResponse(truncated, { stopReason: 'max_tokens' }))),
      /Unexpected stopReason: max_tokens/
    );
  });

  for (const stopReason of ['end_turn', 'stop_sequence', undefined]) {
    test(`${fnName}: stopReason ${stopReason} se acepta`, async () => {
      const result = await call(fakeClient(textResponse(valid, { stopReason })));
      assert.ok(result);
    });
  }
}

// ---------- Errores de parseo y de validacion ----------

const BAD_TEXTS = {
  'texto que no es JSON': 'esto no es json',
  'JSON precedido de texto': `Aqui esta el resultado: ${VALID_TRIAGE}`,
  'solo espacios': '   ',
  'null': 'null',
  'JSON truncado sin stopReason': '{"priority": "High", "subtasks": [',
};

for (const [fnName, call] of CALLS) {
  for (const [label, text] of Object.entries(BAD_TEXTS)) {
    test(`${fnName}: ${label} => AI_ERROR`, async (t) => {
      silence(t);
      await assert.rejects(() => call(fakeClient(textResponse(text))), /^Error: AI_ERROR: /);
    });
  }
}

test('invokeTriage: JSON de tipo array => AI_ERROR de prioridad invalida', async (t) => {
  silence(t);
  await assert.rejects(
    () => invokeTriage(fakeClient(textResponse('[]')), MODEL_ID, 'n'),
    /AI_ERROR: Invalid priority: undefined/
  );
});

test('invokeTriage: subtasks vacio => AI_ERROR', async (t) => {
  silence(t);
  const text = JSON.stringify({ priority: 'Low', subtasks: [], customerUpdateDraft: 'd' });
  await assert.rejects(
    () => invokeTriage(fakeClient(textResponse(text)), MODEL_ID, 'n'),
    /AI_ERROR: Subtasks must be a non-empty array/
  );
});

test('invokeTriage: sin customerUpdateDraft => AI_ERROR', async (t) => {
  silence(t);
  const text = JSON.stringify({ priority: 'Low', subtasks: [{ id: 'st-1', text: 'x' }] });
  await assert.rejects(
    () => invokeTriage(fakeClient(textResponse(text)), MODEL_ID, 'n'),
    /AI_ERROR: customerUpdateDraft is required/
  );
});

test('invokeRecommendations: 4 recomendaciones => AI_ERROR', async (t) => {
  silence(t);
  const text = JSON.stringify({ recommendations: ['a', 'b', 'c', 'd'] });
  await assert.rejects(
    () => invokeRecommendations(fakeClient(textResponse(text)), MODEL_ID, SUMMARY),
    /AI_ERROR: Expected exactly 3 recommendations, got 4/
  );
});

test('invokeRecommendations: sin la clave recommendations => AI_ERROR (got 0)', async (t) => {
  silence(t);
  await assert.rejects(
    () => invokeRecommendations(fakeClient(textResponse('{}')), MODEL_ID, SUMMARY),
    /AI_ERROR: Expected exactly 3 recommendations, got 0/
  );
});

test('invokeRecommendations: una recomendacion en blanco => AI_ERROR', async (t) => {
  silence(t);
  const text = JSON.stringify({ recommendations: ['a', '   ', 'c'] });
  await assert.rejects(
    () => invokeRecommendations(fakeClient(textResponse(text)), MODEL_ID, SUMMARY),
    /AI_ERROR: All three recommendations must be non-empty strings/
  );
});

// ---------- Error del cliente (throttling, red, permisos) ----------

for (const [fnName, call] of CALLS) {
  test(`${fnName}: si client.send falla se propaga como AI_ERROR con el motivo`, async (t) => {
    silence(t);
    const client = {
      async send() {
        throw new Error('ThrottlingException: Too many requests');
      },
    };
    await assert.rejects(() => call(client), /^Error: AI_ERROR: ThrottlingException: Too many requests$/);
  });
}
