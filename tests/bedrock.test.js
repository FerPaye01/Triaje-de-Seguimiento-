const test = require('node:test');
const assert = require('node:assert/strict');
const { invokeTriage, invokeRecommendations } = require('../src/bedrock');

const MODEL_ID = 'us.amazon.nova-2-lite-v1:0';

// Helper que imita la respuesta real de Bedrock ConverseCommand (incluyendo bloque reasoningContent opcional)
function createMockConverseClient(assistantText, includeReasoning = true) {
  const content = [];
  if (includeReasoning) {
    content.push({ reasoningContent: { reasoningText: { text: '[REDACTED]' } } });
  }
  content.push({ text: assistantText });

  return {
    send: async () => ({
      output: {
        message: {
          role: 'assistant',
          content,
        },
      },
    }),
  };
}

test('invokeTriage parsea respuesta JSON válida de Nova 2 Lite y formatea subtareas', async () => {
  const mockClient = createMockConverseClient(
    JSON.stringify({
      priority: 'High',
      subtasks: [
        { id: 'st-1', text: 'Verificar pago en pasarela' },
        { text: 'Notificar al equipo de soporte' },
      ],
      customerUpdateDraft: 'Estamos revisando el cobro duplicado de inmediato.',
    })
  );

  const result = await invokeTriage(mockClient, MODEL_ID, 'Cobro duplicado');

  assert.equal(result.priority, 'High');
  assert.deepEqual(result.subtasks, [
    { id: 'st-1', text: 'Verificar pago en pasarela', done: false },
    { id: 'st-2', text: 'Notificar al equipo de soporte', done: false },
  ]);
  assert.equal(result.customerUpdateDraft, 'Estamos revisando el cobro duplicado de inmediato.');
});

test('invokeTriage limpia bloques Markdown ```json e ignora reasoningContent', async () => {
  const markdownResponse =
    '```json\n' +
    JSON.stringify({
      priority: 'Medium',
      subtasks: [{ id: 'st-1', text: 'Revisar logs del servidor' }],
      customerUpdateDraft: 'Su solicitud está en proceso.',
    }) +
    '\n```';

  const mockClient = createMockConverseClient(markdownResponse, true);
  const result = await invokeTriage(mockClient, MODEL_ID, 'Error intermitente');

  assert.equal(result.priority, 'Medium');
  assert.equal(result.subtasks.length, 1);
  assert.equal(result.subtasks[0].done, false);
});

test('invokeTriage lanza AI_ERROR cuando la prioridad no es High/Medium/Low', async () => {
  const mockClient = createMockConverseClient(
    JSON.stringify({
      priority: 'Urgent',
      subtasks: [{ id: 'st-1', text: 'Revisar caso' }],
      customerUpdateDraft: 'Mensaje al cliente.',
    })
  );

  await assert.rejects(
    () => invokeTriage(mockClient, MODEL_ID, 'Nota de prueba'),
    (err) => {
      assert.ok(err.message.startsWith('AI_ERROR:'), `Se esperaba AI_ERROR, se recibió: ${err.message}`);
      assert.match(err.message, /Invalid priority: Urgent/);
      return true;
    }
  );
});

test('invokeRecommendations devuelve exactamente 3 recomendaciones limpiando Markdown', async () => {
  const markdownResponse =
    '```json\n' +
    JSON.stringify({
      recommendations: [
        'Agrupar casos similares en bloques de 45 minutos.',
        'Cerrar los 2 casos estancados antes del mediodía.',
        'Reducir cambios de contexto silenciando notificaciones.',
      ],
    }) +
    '\n```';

  const mockClient = createMockConverseClient(markdownResponse, true);
  const summary = {
    contextSwitches: 8,
    focusBlocks: 2,
    subtasksInBlocks: 5,
    resolved: 4,
    stalled: 2,
    openCases: 3,
    thresholdMinutes: 60,
  };

  const result = await invokeRecommendations(mockClient, MODEL_ID, summary);

  assert.equal(result.recommendations.length, 3);
  assert.equal(result.recommendations[0], 'Agrupar casos similares en bloques de 45 minutos.');
});

test('invokeRecommendations lanza AI_ERROR cuando devuelve 2 recomendaciones en vez de 3', async () => {
  const mockClient = createMockConverseClient(
    JSON.stringify({
      recommendations: [
        'Primera recomendación.',
        'Segunda recomendación.',
      ],
    })
  );

  const summary = {
    contextSwitches: 3,
    focusBlocks: 1,
    subtasksInBlocks: 2,
    resolved: 2,
    stalled: 0,
    openCases: 1,
    thresholdMinutes: 60,
  };

  await assert.rejects(
    () => invokeRecommendations(mockClient, MODEL_ID, summary),
    (err) => {
      assert.ok(err.message.startsWith('AI_ERROR:'), `Se esperaba AI_ERROR, se recibió: ${err.message}`);
      assert.match(err.message, /Expected exactly 3 recommendations, got 2/);
      return true;
    }
  );
});