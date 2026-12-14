const { ok, fail } = require('../http');
const { createBedrockClient, invokeRecommendations } = require('../bedrock');
const analyticsModule = require('./analyticsModule');

async function generate(event, store, ctx) {
  try {
    // Validar que haya modelo configurado
    if (!ctx.bedrockModelId) {
      return fail(502, 'AI_ERROR', 'Bedrock model not configured');
    }

    // Obtener analytics para el numeric summary
    const analyticsResult = await analyticsModule.compute(event, store, ctx);
    if (analyticsResult.statusCode !== 200) {
      return analyticsResult; // Propagar error
    }

    const raw = analyticsResult.body;
    const analyticsIndicators = (typeof raw === 'string' ? JSON.parse(raw) : raw).data;
    
    // Contar casos abiertos
    const cases = await store.queryCases(ctx.demoUserId);
    const openCasesCount = cases.filter(c => c.status === 'open').length;

    // Construir numeric summary
    const numericSummary = analyticsModule.buildNumericSummary(analyticsIndicators, openCasesCount);

    // Invocar Bedrock para recomendaciones
    const client = createBedrockClient(ctx.awsRegion);
    const result = await invokeRecommendations(client, ctx.bedrockModelId, numericSummary);

    return ok({
      recommendations: result.recommendations,
      disclaimer: 'Sugerencias generadas por IA',
    });
  } catch (err) {
    console.error('recommendationModule.generate error:', err);
    if (err.message?.startsWith('AI_ERROR:')) {
      return fail(502, 'AI_ERROR', err.message.replace('AI_ERROR: ', ''));
    }
    return fail(500, 'INTERNAL_ERROR', 'failed to generate recommendations');
  }
}

module.exports = { generate };
