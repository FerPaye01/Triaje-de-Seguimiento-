// e2eFlow.test.js — Recorrido E2E local del backend completo a traves del ROUTER real,
// con memoryStore y Bedrock SIMULADO (modulos triage/recommendation inyectados). CERO AWS.
//
// Modulos reales ejercitados: router, casesModule, focusModule, analyticsModule (incl. bottlenecks).
// Simulado: SOLO la salida de Bedrock (triage/recommendation), para no invocar el modelo ni la red.
//
// Flujo cubierto (un solo recorrido, en orden):
//   1. POST /cases                 crea caso (emite case_created atomico)
//   2. POST /cases/{id}/triage     triaje (Bedrock simulado) -> persiste priority/subtasks/draft
//   3. GET  /cases/{id}            detalle con triageResult
//   4. POST /cases/{id}/focus      foco; el backend registra context_switch solo si cambia el caso activo
//   5. PATCH /cases/{id}           completa subtarea (emite subtask_completed atomico)
//   6. PATCH /cases/{id}           resuelve el caso
//   7. GET  /analytics             indicadores + bottlenecks sobre los eventos reales del dia
//   8. POST /recommendations       exactamente 3 (Bedrock simulado) desde el Numeric_Summary real
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createRouter } = require('../src/router');
const { createMemoryStore } = require('../src/store/memoryStore');
const { getContext } = require('../src/config');

// --- Bedrock SIMULADO: modulos triage/recommendation inyectados en el router ---
// Reproducen el contrato de salida que bedrock.js produciria, sin red ni tokens.
const fakeTriageModule = {
  async triage(event, store, ctx) {
    const { ok, fail } = require('../src/http');
    const caseId = event?.pathParameters?.caseId;
    const existing = await store.getCase(ctx.demoUserId, caseId);
    if (!existing) return fail(404, 'NOT_FOUND', 'case not found');
    if (existing.triageResult) return ok(existing.triageResult);
    const triageResult = {
      priority: 'High',
      subtasks: [
        { id: 'st-1', text: 'Verificar transaccion en pasarela', done: false },
        { id: 'st-2', text: 'Contactar al cliente', done: false },
      ],
      customerUpdateDraft: 'Estamos revisando su caso.',
    };
    await store.updateCase(ctx.demoUserId, caseId, {
      triageResult, priority: triageResult.priority, subtasks: triageResult.subtasks,
      updatedAt: new Date(ctx.now).toISOString(),
    });
    return ok(triageResult);
  },
};
const fakeRecommendationModule = {
  async generate(event, store, ctx) {
    const { ok } = require('../src/http');
    const analyticsModule = require('../src/modules/analyticsModule');
    // Ejercita la analitica REAL para construir el Numeric_Summary, luego simula la salida IA.
    const res = await analyticsModule.compute(event, store, ctx);
    const indicators = JSON.parse(res.body).data;
    const cases = await store.queryCases(ctx.demoUserId);
    const openCases = cases.filter((c) => c.status === 'open').length;
    const summary = analyticsModule.buildNumericSummary(indicators, openCases);
    // Verificamos que el summary real tiene las 7 claves esperadas antes de "recomendar".
    assert.equal(Object.keys(summary).length, 7);
    return ok({
      recommendations: [
        'Agrupa los casos similares para reducir cambios de contexto.',
        'Atiende primero los casos estancados del dia.',
        'Reserva bloques sin interrupciones para avanzar subtareas.',
      ],
      disclaimer: 'Sugerencias generadas por IA',
    });
  },
};

function makeEvent(method, rawPath, body, headers) {
  return {
    requestContext: { http: { method } },
    rawPath,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    headers,
  };
}

test('E2E: recorrido completo del backend via router (memoryStore + Bedrock simulado, sin AWS)', async () => {
  const store = createMemoryStore();
  const ctx = {
    ...getContext(),
    demoUserId: 'demo-user-001',
    defaultTimeZone: 'America/Bogota',
    bedrockModelId: 'fake-model',
    now: Date.parse('2026-12-13T23:00:00Z'), // dia local Bogota del 13
  };
  const router = createRouter({ triage: fakeTriageModule, recommendation: fakeRecommendationModule });
  const call = async (m, p, b, h) => {
    const res = await router.dispatch(makeEvent(m, p, b, h), store, ctx);
    return { status: res.statusCode, body: JSON.parse(res.body) };
  };

  // 1. Crear caso principal
  const created = await call('POST', '/cases', { note: 'Cliente reporta cobro duplicado' });
  assert.equal(created.status, 201);
  const caseId = created.body.data.caseId;
  assert.equal(created.body.data.status, 'open');

  // Crear un segundo caso (destino del context_switch)
  const other = await call('POST', '/cases', { note: 'Otro caso operativo' });
  const otherId = other.body.data.caseId;

  // 2. Triaje del caso principal (Bedrock simulado)
  const triaged = await call('POST', `/cases/${caseId}/triage`);
  assert.equal(triaged.status, 200);
  assert.equal(triaged.body.data.priority, 'High');
  assert.equal(triaged.body.data.subtasks.length, 2);

  // 2b. Reutilizacion: segundo triaje NO cambia el resultado (mismo objeto persistido)
  const triagedAgain = await call('POST', `/cases/${caseId}/triage`);
  assert.deepEqual(triagedAgain.body.data, triaged.body.data);

  // 3. Detalle del caso con triageResult y subtareas
  const detail = await call('GET', `/cases/${caseId}`);
  assert.equal(detail.status, 200);
  assert.ok(detail.body.data.triageResult);
  assert.equal(detail.body.data.subtasks.length, 2);

  // 4. Foco: el otro caso acaba de crearse, ya es el caso activo => no hay cambio de contexto.
  const focusOther = await call('POST', `/cases/${otherId}/focus`);
  assert.equal(focusOther.status, 200);
  assert.equal(focusOther.body.data.switched, false);

  // 4b. Volver al caso principal SI es un cambio real: el backend registra context_switch.
  const focusMain = await call('POST', `/cases/${caseId}/focus`, { sessionId: 'sess-e2e' });
  assert.equal(focusMain.status, 200);
  assert.equal(focusMain.body.data.switched, true);
  assert.equal(focusMain.body.data.activeCaseId, caseId);

  // 4c. Reintento (o segunda pestana) sobre el mismo caso: no duplica.
  const focusRetry = await call('POST', `/cases/${caseId}/focus`, { sessionId: 'sess-e2e' });
  assert.equal(focusRetry.body.data.switched, false);

  // 5. Completar una subtarea del caso principal (emite subtask_completed atomico)
  const patchSub = await call('PATCH', `/cases/${caseId}`, { subtaskId: 'st-1', done: true });
  assert.equal(patchSub.status, 200);
  const doneSub = patchSub.body.data.subtasks.find((s) => s.id === 'st-1');
  assert.equal(doneSub.done, true);

  // 6. Resolver el caso principal
  const resolved = await call('PATCH', `/cases/${caseId}`, { status: 'resolved' });
  assert.equal(resolved.status, 200);
  assert.equal(resolved.body.data.status, 'resolved');

  // 7. Analitica sobre los eventos reales del dia (incluye bottlenecks)
  const analytics = await call('GET', '/analytics');
  assert.equal(analytics.status, 200);
  const d = analytics.body.data;
  // forma del contrato: 5 indicadores + bottlenecks
  assert.deepEqual(Object.keys(d).sort(), [
    'bottlenecks', 'contextSwitches', 'displayTimezone', 'focusIndex', 'hourlyChart', 'resolvedVsStalled',
  ]);
  assert.equal(d.displayTimezone, 'America/Bogota');
  // hubo eventos del dia -> el grafico horario tiene al menos un bucket
  assert.ok(d.hourlyChart.length >= 1);
  // bottlenecks reporta un estado valido del contrato de 4 estados
  assert.ok(['insufficient_data', 'no_pressure_observed', 'inconclusive', 'pressure_observed'].includes(d.bottlenecks.status));

  // 8. Recomendaciones: exactamente 3, construidas desde el Numeric_Summary real
  const recs = await call('POST', '/recommendations');
  assert.equal(recs.status, 200);
  assert.equal(recs.body.data.recommendations.length, 3);
  assert.equal(recs.body.data.disclaimer, 'Sugerencias generadas por IA');

  // --- Verificacion del estado final persistido en el store (consistencia del recorrido) ---
  const allCases = await store.queryCases('demo-user-001');
  const allEvents = await store.queryEvents('demo-user-001');
  assert.equal(allCases.length, 2, 'dos casos creados');
  // eventos esperados: 2x case_created (backend) + 1 context_switch + 1 subtask_completed = 4
  const byType = allEvents.reduce((acc, e) => { acc[e.eventType] = (acc[e.eventType] || 0) + 1; return acc; }, {});
  assert.equal(byType.case_created, 2, 'un case_created por caso');
  assert.equal(byType.context_switch, 1, 'un context_switch: solo el cambio real de caso activo');
  const sw = allEvents.find((e) => e.eventType === 'context_switch');
  assert.equal(sw.caseId, caseId);
  assert.equal(sw.sessionId, 'sess-e2e');
  assert.ok(Date.parse(sw.occurredAt) >= ctx.now, 'occurredAt lo fija el servidor (nunca antes del cambio previo)');
  assert.equal(byType.subtask_completed, 1, 'un subtask_completed por la subtarea completada');
});
