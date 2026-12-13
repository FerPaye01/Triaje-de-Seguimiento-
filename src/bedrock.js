const { BedrockRuntimeClient, InvokeModelCommand } = require('@aws-sdk/client-bedrock-runtime');

function createBedrockClient(region) {
  return new BedrockRuntimeClient({ region });
}

async function invokeTriage(client, modelId, note) {
  const prompt = `Eres un asistente de triaje para casos operativos. Analiza la siguiente nota operativa y devuelve:
1. Prioridad (High, Medium, Low) basada en la urgencia.
2. Lista de 2-4 subtareas accionables (cada una con 'id' y 'text').
3. Un borrador de actualización al cliente (customerUpdateDraft) profesional pero conciso.

Nota operativa: "${note}"

Devuelve un JSON estricto con esta estructura exacta:
{
  "priority": "High"|"Medium"|"Low",
  "subtasks": [
    { "id": "st-1", "text": "texto de subtarea 1", "done": false },
    { "id": "st-2", "text": "texto de subtarea 2", "done": false }
  ],
  "customerUpdateDraft": "Texto del borrador..."
}`;

  const params = {
    modelId,
    contentType: 'application/json',
    accept: 'application/json',
    body: JSON.stringify({
      anthropic_version: 'bedrock-2023-05-31',
      max_tokens: 1000,
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: prompt,
            },
          ],
        },
      ],
    }),
  };

  try {
    const command = new InvokeModelCommand(params);
    const response = await client.send(command);
    const responseBody = JSON.parse(new TextDecoder().decode(response.body));
    
    // Extraer el contenido del asistente
    const content = responseBody.content?.[0]?.text;
    if (!content) {
      throw new Error('No content in Bedrock response');
    }

    // Parsear el JSON del contenido
    const result = JSON.parse(content.trim());
    
    // Validar estructura básica
    if (!['High', 'Medium', 'Low'].includes(result.priority)) {
      throw new Error(`Invalid priority: ${result.priority}`);
    }
    if (!Array.isArray(result.subtasks) || result.subtasks.length === 0) {
      throw new Error('Subtasks must be a non-empty array');
    }
    if (!result.customerUpdateDraft || typeof result.customerUpdateDraft !== 'string') {
      throw new Error('customerUpdateDraft is required and must be a string');
    }

    // Asegurar que las subtareas tengan el formato correcto
    const formattedSubtasks = result.subtasks.map((subtask, index) => ({
      id: subtask.id || `st-${index + 1}`,
      text: subtask.text || subtask.description || '',
      done: false,
    }));

    return {
      priority: result.priority,
      subtasks: formattedSubtasks,
      customerUpdateDraft: result.customerUpdateDraft,
    };
  } catch (err) {
    console.error('Bedrock triage error:', err);
    throw new Error(`AI_ERROR: ${err.message}`);
  }
}

async function invokeRecommendations(client, modelId, numericSummary) {
  const prompt = `Eres un coach de productividad operativa. Basado en estos indicadores numéricos, genera exactamente TRES recomendaciones accionables para mejorar la jornada laboral.

Indicadores:
- Dispersión (cambios de contexto): ${numericSummary.contextSwitches}
- Bloques de enfoque: ${numericSummary.focusBlocks} (${numericSummary.subtasksInBlocks} subtareas en bloques)
- Casos resueltos: ${numericSummary.resolved}
- Casos estancados (> ${numericSummary.thresholdMinutes} min): ${numericSummary.stalled}
- Casos abiertos: ${numericSummary.openCases}

Devuelve un JSON estricto con esta estructura exacta:
{
  "recommendations": [
    "Primera recomendación accionable y específica",
    "Segunda recomendación accionable y específica", 
    "Tercera recomendación accionable y específica"
  ]
}`;

  const params = {
    modelId,
    contentType: 'application/json',
    accept: 'application/json',
    body: JSON.stringify({
      anthropic_version: 'bedrock-2023-05-31',
      max_tokens: 1000,
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: prompt,
            },
          ],
        },
      ],
    }),
  };

  try {
    const command = new InvokeModelCommand(params);
    const response = await client.send(command);
    const responseBody = JSON.parse(new TextDecoder().decode(response.body));
    
    const content = responseBody.content?.[0]?.text;
    if (!content) {
      throw new Error('No content in Bedrock response');
    }

    const result = JSON.parse(content.trim());
    
    if (!Array.isArray(result.recommendations) || result.recommendations.length !== 3) {
      throw new Error(`Expected exactly 3 recommendations, got ${result.recommendations?.length || 0}`);
    }

    // Validar que cada recomendación sea una string no vacía
    const validRecommendations = result.recommendations.filter(
      rec => rec && typeof rec === 'string' && rec.trim().length > 0
    );

    if (validRecommendations.length !== 3) {
      throw new Error('All three recommendations must be non-empty strings');
    }

    return {
      recommendations: validRecommendations,
    };
  } catch (err) {
    console.error('Bedrock recommendations error:', err);
    throw new Error(`AI_ERROR: ${err.message}`);
  }
}

module.exports = {
  createBedrockClient,
  invokeTriage,
  invokeRecommendations,
};