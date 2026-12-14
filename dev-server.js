// dev-server.js — Servidor HTTP LOCAL de desarrollo. SOLO para probar el frontend contra el
// backend sin AWS. NO es para produccion.
//
// - Expone el router real sobre http://127.0.0.1:<port> (bind solo a loopback).
// - Usa memoryStore (datos en memoria, se pierden al reiniciar).
// - Bedrock SIMULADO para triaje y recomendaciones: no hay ninguna llamada a AWS ni tokens.
//   La simulacion vive SOLO aqui; los modulos de produccion no la conocen.
//
// Arranque: node dev-server.js   (o npm run dev:server)
'use strict';

const http = require('http');
const { createRouter } = require('./src/router');
const { createMemoryStore } = require('./src/store/memoryStore');
const { getContext } = require('./src/config');
const { ok, fail } = require('./src/http');

const HOST = '127.0.0.1'; // loopback unicamente: no expuesto a la red.
const PORT = Number(process.env.DEV_PORT || 4000);

// --- Guarda de seguridad: este servidor jamas debe correr como "produccion". ---
if (process.env.NODE_ENV === 'production') {
  console.error('dev-server.js no debe ejecutarse en produccion. Abortando.');
  process.exit(1);
}

// --- Bedrock SIMULADO (solo dev). Reemplaza triageModule/recommendationModule en el router. ---
const devTriageModule = {
  async triage(event, store, ctx) {
    const caseId = event?.pathParameters?.caseId;
    const existing = await store.getCase(ctx.demoUserId, caseId);
    if (!existing) return fail(404, 'NOT_FOUND', 'case not found');
    if (existing.triageResult) return ok(existing.triageResult);
    // Resultado simulado determinista (sin IA real). Marca el origen para transparencia.
    const note = (existing.note || '').toLowerCase();
    const priority = /urgent|cobro|fraude|caíd|caid|error/.test(note) ? 'High' : 'Medium';
    const triageResult = {
      priority,
      subtasks: [
        { id: 'st-1', text: 'Revisar el detalle del caso', done: false },
        { id: 'st-2', text: 'Contactar al cliente', done: false },
        { id: 'st-3', text: 'Documentar la resolucion', done: false },
      ],
      customerUpdateDraft:
        '[SIMULADO-DEV] Hemos recibido su caso y lo estamos revisando. Le daremos una actualizacion pronto.',
    };
    // Misma escritura condicional que produccion: no sobrescribe un triaje existente.
    const saved = await store.saveTriageResult(
      ctx.demoUserId, caseId, triageResult,
      new Date(ctx.now != null ? ctx.now : Date.now()).toISOString()
    );
    if (!saved.found) return fail(404, 'NOT_FOUND', 'case not found');
    return ok(saved.saved ? triageResult : saved.caseItem.triageResult);
  },
};

const devRecommendationModule = {
  async generate(event, store, ctx) {
    const analyticsModule = require('./src/modules/analyticsModule');
    const res = await analyticsModule.compute(event, store, ctx);
    if (res.statusCode !== 200) return res;
    const indicators = JSON.parse(res.body).data;
    const cases = await store.queryCases(ctx.demoUserId);
    const openCases = cases.filter((c) => c.status === 'open').length;
    const s = analyticsModule.buildNumericSummary(indicators, openCases);
    // Tres recomendaciones simuladas, derivadas de los numeros reales de la analitica.
    const recommendations = [
      s.contextSwitches > 0
        ? `[SIMULADO-DEV] Reduce los cambios de contexto (${s.contextSwitches} detectados hoy).`
        : '[SIMULADO-DEV] Mantienes buen foco: pocos cambios de contexto.',
      s.stalled > 0
        ? `[SIMULADO-DEV] Atiende primero los ${s.stalled} caso(s) estancado(s).`
        : '[SIMULADO-DEV] No hay casos estancados; prioriza por impacto.',
      `[SIMULADO-DEV] Agrupa subtareas del mismo caso para sostener bloques de enfoque.`,
    ];
    return ok({ recommendations, disclaimer: 'Sugerencias generadas por IA (SIMULADO en entorno local)' });
  },
};

// Store compartido en memoria para toda la sesion del servidor dev.
const store = createMemoryStore();
const router = createRouter({ triage: devTriageModule, recommendation: devRecommendationModule });

function ctxForRequest() {
  // ctx de dev: sin bedrockModelId real; now real; zona por defecto del sistema.
  return { ...getContext(), now: Date.now() };
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,PATCH,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type,x-session-id,Idempotency-Key',
  'Access-Control-Expose-Headers': 'Idempotent-Replayed',
};

const server = http.createServer((req, chunksRes) => {
  const bodyChunks = [];
  req.on('data', (c) => bodyChunks.push(c));
  req.on('end', async () => {
    const rawBody = Buffer.concat(bodyChunks).toString('utf8');
    // Adaptar la request HTTP al formato de evento que espera el router (API Gateway v2 like).
    const url = new URL(req.url, `http://${HOST}:${PORT}`);
    const event = {
      requestContext: { http: { method: req.method } },
      rawPath: url.pathname,
      headers: req.headers,
      body: rawBody.length ? rawBody : undefined,
    };
    try {
      const result = await router.dispatch(event, store, ctxForRequest());
      // Se conservan las cabeceras del modulo (p. ej. idempotent-replayed), como en API Gateway.
      chunksRes.writeHead(result.statusCode, { ...CORS, 'content-type': 'application/json', ...(result.headers || {}) });
      chunksRes.end(result.body || '');
    } catch (err) {
      chunksRes.writeHead(500, { 'Content-Type': 'application/json', ...CORS });
      chunksRes.end(JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: 'dev server error' } }));
    }
  });
});

server.listen(PORT, HOST, () => {
  console.log(`[dev-server] backend local en http://${HOST}:${PORT}  (memoryStore + Bedrock SIMULADO, sin AWS)`);
  console.log('[dev-server] usar solo para desarrollo. Configura el frontend con VITE_API_MODE=real y VITE_API_BASE_URL=http://127.0.0.1:' + PORT);
});

module.exports = { server };
