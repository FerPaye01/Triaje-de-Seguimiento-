const { ok, fail } = require('../http');
const { createBedrockClient, invokeTriage } = require('../bedrock');

async function triage(event, store, ctx) {
  try {
    const caseId = event?.pathParameters?.caseId;
    if (!caseId) {
      return fail(400, 'VALIDATION_ERROR', 'caseId is required');
    }

    // Verificar si ya existe triaje
    const existingCase = await store.getCase(ctx.demoUserId, caseId);
    if (!existingCase) {
      return fail(404, 'NOT_FOUND', 'case not found');
    }

    // Reutilizar triaje si ya existe
    // Se devuelven las subtareas VIGENTES del caso: triageResult.subtasks es la copia original
    // (todas done:false) y quedaba desactualizada al completar subtareas.
    if (existingCase.triageResult) {
      return ok({
        ...existingCase.triageResult,
        subtasks: Array.isArray(existingCase.subtasks)
          ? existingCase.subtasks
          : existingCase.triageResult.subtasks,
      });
    }

    // Validar que haya modelo configurado
    if (!ctx.bedrockModelId) {
      return fail(502, 'AI_ERROR', 'Bedrock model not configured');
    }

    // Invocar Bedrock
    const client = createBedrockClient(ctx.awsRegion);
    const triageResult = await invokeTriage(client, ctx.bedrockModelId, existingCase.note);

    // Persistir el resultado en el caso
    await store.updateCase(ctx.demoUserId, caseId, {
      triageResult,
      priority: triageResult.priority,
      subtasks: triageResult.subtasks,
      updatedAt: new Date().toISOString(),
    });

    return ok(triageResult);
  } catch (err) {
    console.error('triageModule.triage error:', err);
    if (err.message?.startsWith('AI_ERROR:')) {
      return fail(502, 'AI_ERROR', err.message.replace('AI_ERROR: ', ''));
    }
    return fail(500, 'INTERNAL_ERROR', 'failed to generate triage');
  }
}

module.exports = { triage };
