const { ok, fail, readCaseId } = require('../http');
const { LIMITS } = require('../validation');
const { requestNowIso } = require('../clock');
const { createBedrockClient, invokeTriage } = require('../bedrock');

async function triage(event, store, ctx) {
  try {
    const id = readCaseId(event);
    if (!id.ok) return id.response;
    const { caseId } = id;

    // Lectura consistente: si otro triaje acaba de persistir, se reutiliza sin invocar Bedrock.
    const existingCase = await store.getCase(ctx.demoUserId, caseId, { consistent: true });
    if (!existingCase) {
      return fail(404, 'NOT_FOUND', 'case not found');
    }

    // Reutilizar triaje si ya existe
    if (existingCase.triageResult) {
      return ok(existingCase.triageResult);
    }

    // Validar que haya modelo configurado
    if (!ctx.bedrockModelId) {
      return fail(502, 'AI_ERROR', 'Bedrock model not configured');
    }

    // Defensa para casos creados antes del limite de longitud: no se envia una nota mayor al
    // maximo actual al prompt de Bedrock (costo por tokens de entrada).
    if (typeof existingCase.note !== 'string' || existingCase.note.length > LIMITS.NOTE_MAX_CHARS) {
      return fail(400, 'VALIDATION_ERROR', `case note exceeds ${LIMITS.NOTE_MAX_CHARS} characters and cannot be triaged`, 'note');
    }

    const client = createBedrockClient(ctx.awsRegion);
    const triageResult = await invokeTriage(client, ctx.bedrockModelId, existingCase.note);

    // Escritura condicional: solo se guarda si el caso aun no tiene triaje. Si otra solicitud
    // concurrente gano, se devuelve SU resultado para que ambos clientes vean lo mismo y no se
    // sobrescriban subtareas que ya pudieron completarse.
    const saved = await store.saveTriageResult(ctx.demoUserId, caseId, triageResult, requestNowIso(ctx));
    if (!saved.found) {
      return fail(404, 'NOT_FOUND', 'case not found');
    }
    if (!saved.saved) {
      return ok(saved.caseItem.triageResult);
    }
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
