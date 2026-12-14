'use strict';

// Etapa 1: carrera de triaje. Bedrock simulado (prototype.send), memoryStore. Sin AWS.

const test = require('node:test');
const assert = require('node:assert/strict');
const { BedrockRuntimeClient } = require('@aws-sdk/client-bedrock-runtime');
const { createMemoryStore } = require('../src/store/memoryStore');
const { triage } = require('../src/modules/triageModule');
const casesModule = require('../src/modules/casesModule');
const { LIMITS } = require('../src/validation');

const USER = 'demo-user-001';
const ctx = { demoUserId: USER, awsRegion: 'us-east-2', bedrockModelId: 'us.amazon.nova-2-lite-v1:0' };
const req = (caseId) => ({ pathParameters: { caseId } });
const parse = (r) => JSON.parse(r.body);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function converse(priority, text) {
  return {
    stopReason: 'end_turn',
    output: { message: { role: 'assistant', content: [{ text: JSON.stringify({ priority, subtasks: [{ id: 'st-1', text }], customerUpdateDraft: text }) }] } },
  };
}

function storeWithCase(note = 'cobro duplicado') {
  return createMemoryStore({
    cases: [{ caseId: 'case-1', userId: USER, note, status: 'open', priority: null, subtasks: [], triageResult: null, createdAt: '2026-12-14T10:00:00.000Z', updatedAt: '2026-12-14T10:00:00.000Z' }],
  });
}

test('triaje concurrente: ambas solicitudes devuelven el MISMO resultado persistido (gana la primera escritura)', async (t) => {
  t.mock.method(console, 'error', () => {});
  let n = 0;
  t.mock.method(BedrockRuntimeClient.prototype, 'send', async () => {
    n += 1;
    const mine = n;
    // La primera invocacion tarda mas: la segunda escribe primero y debe ganar.
    await sleep(mine === 1 ? 60 : 10);
    return mine === 1 ? converse('Low', 'primera') : converse('High', 'segunda');
  });
  const store = storeWithCase();

  const [a, b] = await Promise.all([triage(req('case-1'), store, ctx), triage(req('case-1'), store, ctx)]);
  assert.equal(a.statusCode, 200);
  assert.equal(b.statusCode, 200);
  assert.deepEqual(parse(a).data, parse(b).data, 'ambos clientes ven el mismo triaje');
  assert.equal(parse(a).data.priority, 'High', 'gana la escritura que llego primero');
  const stored = await store.getCase(USER, 'case-1');
  assert.equal(stored.triageResult.priority, 'High');
  assert.equal(stored.subtasks[0].text, 'segunda');
});

test('triaje tardio no sobrescribe subtareas ya completadas', async (t) => {
  t.mock.method(console, 'error', () => {});
  let release;
  const slow = new Promise((r) => { release = r; });
  let n = 0;
  t.mock.method(BedrockRuntimeClient.prototype, 'send', async () => {
    n += 1;
    if (n === 1) { await slow; return converse('Low', 'tardio'); }
    return converse('High', 'rapido');
  });
  const store = storeWithCase();

  const late = triage(req('case-1'), store, ctx);          // queda esperando a Bedrock
  await sleep(5);
  const fast = await triage(req('case-1'), store, ctx);    // gana y persiste
  assert.equal(fast.statusCode, 200);
  const done = await casesModule.update({ pathParameters: { caseId: 'case-1' }, body: JSON.stringify({ subtaskId: 'st-1', done: true }) }, store, ctx);
  assert.equal(done.statusCode, 200);

  release();
  const lateRes = await late;
  assert.equal(lateRes.statusCode, 200);
  assert.equal(parse(lateRes).data.priority, 'High', 'devuelve el triaje ganador');
  const stored = await store.getCase(USER, 'case-1');
  assert.equal(stored.subtasks[0].done, true, 'la subtarea completada se conserva');
  assert.equal(stored.subtasks[0].text, 'rapido');
});

test('triaje: nota heredada mayor al limite => 400 sin invocar Bedrock', async (t) => {
  t.mock.method(console, 'error', () => {});
  const send = t.mock.method(BedrockRuntimeClient.prototype, 'send', async () => converse('Low', 'x'));
  const store = storeWithCase('x'.repeat(LIMITS.NOTE_MAX_CHARS + 1));
  const res = await triage(req('case-1'), store, ctx);
  assert.equal(res.statusCode, 400);
  assert.equal(parse(res).error.field, 'note');
  assert.equal(send.mock.calls.length, 0);
});

test('triaje: caseId con formato invalido => 400 field caseId', async () => {
  const res = await triage(req('case#1'), storeWithCase(), ctx);
  assert.equal(res.statusCode, 400);
  assert.equal(parse(res).error.field, 'caseId');
});
