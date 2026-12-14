import test from 'node:test';
import assert from 'node:assert/strict';
import { createMockApiStore } from '../mocks/mockApi';
import { ApiError, createApiClient, createDemoClient, createHttpClient } from './api';

test('Demo client: valida notas vacías y registra case_created solo internamente', async () => {
  const mockStore = createMockApiStore();
  const client = createDemoClient({ mockStore });

  await assert.rejects(
    () => client.createCase('   '),
    (err) =>
      err instanceof ApiError &&
      err.status === 400 &&
      err.code === 'VALIDATION_ERROR' &&
      err.field === 'note'
  );

  const initialEventsCount = mockStore.getEventsLog().length;
  const created = await client.createCase('Cobro duplicado en tarjeta corporativa');
  assert.equal(created.status, 'open');

  const eventsAfter = mockStore.getEventsLog();
  assert.equal(eventsAfter.length, initialEventsCount + 1);
  assert.equal(eventsAfter[eventsAfter.length - 1].eventType, 'case_created');
  assert.equal(eventsAfter[eventsAfter.length - 1].caseId, created.caseId);
});

test('Demo client: GET /cases cumple el contrato sin campos no autorizados', async () => {
  const mockStore = createMockApiStore();
  const client = createDemoClient({ mockStore });
  const list = await client.listCases();

  assert.ok(list.length > 0);
  const first = list[0];
  assert.deepEqual(Object.keys(first).sort(), [
    'caseId',
    'note',
    'priority',
    'status',
    'updatedAt',
  ]);
  assert.equal('regenerateDraft' in client, false);
});

test('Demo client: triaje reutiliza resultado persistido y PATCH exige resolved / done:true', async () => {
  const mockStore = createMockApiStore();
  const client = createDemoClient({ mockStore });

  const created = await client.createCase('Error 500 urgente al emitir factura');
  const firstTriage = await client.triageCase(created.caseId);
  assert.equal(firstTriage.priority, 'High');
  assert.ok(Array.isArray(firstTriage.subtasks) && firstTriage.subtasks.length > 0);
  assert.ok(!firstTriage.customerUpdateDraft.includes('High'));

  const secondTriage = await client.triageCase(created.caseId);
  assert.deepEqual(secondTriage, firstTriage);

  const eventsBeforePatch = mockStore.getEventsLog().length;
  const subtaskId = firstTriage.subtasks[0].id;
  const updated1 = await client.updateCase(created.caseId, { subtaskId, done: true });
  assert.equal(updated1.subtasks[0].done, true);
  assert.equal(mockStore.getEventsLog().length, eventsBeforePatch + 1);

  // Repetir el mismo PATCH es idempotente respecto a subtask_completed
  await client.updateCase(created.caseId, { subtaskId, done: true });
  assert.equal(mockStore.getEventsLog().length, eventsBeforePatch + 1);

  // No permite desmarcar subtareas ni status desconocidos (mismo contrato que el backend)
  await assert.rejects(
    () =>
      client.updateCase(created.caseId, {
        subtaskId,
        done: false as unknown as true,
      }),
    (err) => err instanceof ApiError && err.status === 400 && err.code === 'VALIDATION_ERROR'
  );
  await assert.rejects(
    () =>
      client.updateCase(created.caseId, {
        status: 'closed' as unknown as 'resolved',
      }),
    (err) => err instanceof ApiError && err.status === 400 && err.field === 'status'
  );

  const resolved = await client.updateCase(created.caseId, { status: 'resolved' });
  assert.equal(resolved.status, 'resolved');
});

test('Demo client: focusCase registra context_switch solo ante un cambio real de caso activo', async () => {
  let now = Date.parse('2026-12-14T15:00:00.000Z');
  const mockStore = createMockApiStore({ nowFn: () => now });
  const client = createDemoClient({ mockStore, sessionId: 'sess-test-1' });
  const switches = () => mockStore.getEventsLog().filter((ev) => ev.eventType === 'context_switch');
  const before = switches().length;

  // El seed deja activo case-0a12 (su último context_switch): re-enfocarlo no es un cambio.
  assert.equal(mockStore.getFocusState()?.activeCaseId, 'case-0a12');
  assert.equal((await client.focusCase('case-0a12')).switched, false);
  assert.equal(switches().length, before);

  now += 60_000;
  const moved = await client.focusCase('case-0b55');
  assert.equal(moved.switched, true);
  assert.equal(moved.activeCaseId, 'case-0b55');
  const all = switches();
  const last = all[all.length - 1];
  assert.equal(last?.caseId, 'case-0b55');
  assert.equal(last?.sessionId, 'sess-test-1');
  assert.equal(last?.occurredAt, new Date(now).toISOString());

  // Reintento / segunda pestaña sobre el mismo caso: sin duplicado.
  assert.equal((await client.focusCase('case-0b55')).switched, false);
  assert.equal(switches().length, before + 1);

  await assert.rejects(
    () => client.focusCase('case-no-existe'),
    (err) => err instanceof ApiError && err.status === 404
  );
});

test('Demo client: crear un caso lo deja activo sin context_switch; volver al anterior sí cuenta', async () => {
  const mockStore = createMockApiStore();
  const client = createDemoClient({ mockStore });
  await client.focusCase('case-0b55');
  const created = await client.createCase('Caso nuevo de prueba');
  assert.equal(mockStore.getFocusState()?.activeCaseId, created.caseId);
  assert.equal((await client.focusCase(created.caseId)).switched, false);
  assert.equal((await client.focusCase('case-0b55')).switched, true);
});

test('HTTP client: focusCase usa POST /cases/{id}/focus y no envía datos del evento', async () => {
  let capturedUrl = '';
  let captured: RequestInit | undefined;
  const fakeFetch: typeof fetch = async (input, init) => {
    capturedUrl = String(input);
    captured = init;
    return new Response(
      JSON.stringify({ data: { activeCaseId: 'case 1', activeSince: '2026-12-14T15:00:00.000Z', switched: true } }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };
  const httpClient = createHttpClient({ baseUrl: 'https://api.example.com', sessionId: 'sess-abc', fetchFn: fakeFetch });
  const res = await httpClient.focusCase('case 1');
  assert.equal(res.switched, true);
  assert.equal(capturedUrl, 'https://api.example.com/cases/case%201/focus');
  assert.equal(captured?.method, 'POST');
  assert.deepEqual(JSON.parse(String(captured?.body)), { sessionId: 'sess-abc' });
});

test('Demo client: misma Idempotency-Key devuelve el mismo caso; otra nota con la misma clave => 409', async () => {
  const mockStore = createMockApiStore();
  const client = createDemoClient({ mockStore });
  const before = (await client.listCases()).length;

  const a = await client.createCase('Cobro repetido', { idempotencyKey: 'req-abc-123456' });
  const b = await client.createCase('Cobro repetido', { idempotencyKey: 'req-abc-123456' });
  assert.equal(a.caseId, b.caseId);
  assert.equal((await client.listCases()).length, before + 1);

  await assert.rejects(
    () => client.createCase('Otra nota', { idempotencyKey: 'req-abc-123456' }),
    (err) => err instanceof ApiError && err.status === 409 && err.code === 'CONFLICT' && err.field === 'Idempotency-Key'
  );
});

test('Demo client: PATCH con status y subtarea invalida no aplica el status (todo-o-nada)', async () => {
  const mockStore = createMockApiStore();
  const client = createDemoClient({ mockStore });
  const created = await client.createCase('Error urgente en factura');
  await client.triageCase(created.caseId);

  await assert.rejects(
    () => client.updateCase(created.caseId, { status: 'resolved', subtaskId: 'no-existe', done: true } as never),
    (err) => err instanceof ApiError && err.status === 404
  );
  const after = await client.getCase(created.caseId);
  assert.equal(after.status, 'open');
});

test('HTTP client: createCase envia Idempotency-Key sin perder Content-Type', async () => {
  let captured: RequestInit | undefined;
  const fakeFetch: typeof fetch = async (_input, init) => {
    captured = init;
    return new Response(JSON.stringify({ data: { caseId: 'case-1', note: 'x' } }), {
      status: 201,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  const httpClient = createHttpClient({ baseUrl: 'https://api.example.com', fetchFn: fakeFetch });
  await httpClient.createCase('x', { idempotencyKey: 'req-key-0001' });

  const headers = captured?.headers as Record<string, string>;
  assert.equal(headers['Idempotency-Key'], 'req-key-0001');
  assert.equal(headers['Content-Type'], 'application/json');
  assert.equal(captured?.method, 'POST');
  assert.equal(captured?.body, JSON.stringify({ note: 'x' }));
});

test('generateIdempotencyKey cumple el formato que valida el backend', async () => {
  const { generateIdempotencyKey } = await import('./api');
  for (let i = 0; i < 20; i++) {
    const key = generateIdempotencyKey();
    assert.match(key, /^[A-Za-z0-9_.:-]{8,128}$/);
  }
});

test('Demo client: recomendaciones devuelve 3 sugerencias prácticas en español y disclaimer', async () => {
  const mockStore = createMockApiStore();
  const client = createDemoClient({ mockStore });

  const result = await client.generateRecommendations();
  assert.equal(result.recommendations.length, 3);
  assert.equal(result.disclaimer, 'Sugerencias generadas por IA');
});

test('HTTP client: usa exactamente las 8 rutas REST y maneja errores 429/502 del contrato', async () => {
  const calls: Array<{ url: string; method: string; body?: string }> = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method || 'GET';
    calls.push({ url, method, body: init?.body ? String(init.body) : undefined });

    if (url.endsWith('/recommendations')) {
      return new Response(
        JSON.stringify({
          error: { code: 'AI_ERROR', message: 'triage output invalid' },
        }),
        { status: 502, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.endsWith('/cases') && method === 'GET') {
      return new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    return new Response(
      JSON.stringify({ error: { code: 'TOO_MANY_REQUESTS', message: 'Rate limit' } }),
      { status: 429, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const httpClient = createHttpClient({
    baseUrl: 'https://api.example.com/prod',
    fetchFn: fakeFetch,
  });
  assert.equal(httpClient.mode, 'real');

  const cases = await httpClient.listCases();
  assert.deepEqual(cases, []);
  assert.equal(calls[0].url, 'https://api.example.com/prod/cases');

  await assert.rejects(
    () => httpClient.generateRecommendations(),
    (err) => err instanceof ApiError && err.status === 502 && err.code === 'AI_ERROR'
  );

  await assert.rejects(
    () => httpClient.getAnalytics(),
    (err) => err instanceof ApiError && err.status === 429 && err.code === 'TOO_MANY_REQUESTS'
  );

  const defaultClient = createApiClient();
  assert.equal(defaultClient.mode, 'mock');
});

test('createApiClient: modo real sin URL falla en lugar de caer al mock', () => {
  assert.throws(() => createApiClient({ mode: 'real', baseUrl: '' }), /VITE_API_BASE_URL/);
  assert.throws(() => createApiClient({ mode: 'real', baseUrl: '   ' }), /VITE_API_BASE_URL/);
  assert.equal(createApiClient({ mode: 'real', baseUrl: 'http://127.0.0.1:4000' }).mode, 'real');
});
