'use strict';

// dynamoStore con un docClient simulado: verifica los COMANDOS que se envian (condiciones,
// lecturas consistentes, alias de nombres) y el manejo de cada respuesta de error que DynamoDB
// puede devolver. No contacta AWS. La semantica real de las condiciones se verifica con
// storeContract.dynamodbLocal.test.js (DynamoDB Local).

const test = require('node:test');
const assert = require('node:assert/strict');
const { createDynamoStore } = require('../src/store/dynamoStore');
const { ConflictError } = require('../src/errors');

function canceled(...codes) {
  const err = new Error('Transaction cancelled');
  err.name = 'TransactionCanceledException';
  err.CancellationReasons = codes.map((Code) => ({ Code }));
  return err;
}

function conditionalFailed() {
  const err = new Error('The conditional request failed');
  err.name = 'ConditionalCheckFailedException';
  return err;
}

// docClient programable: `handler(command, sentSoFar)` devuelve la respuesta o lanza.
function fakeDocClient(handler) {
  const sent = [];
  return {
    sent,
    async send(command) {
      sent.push(command);
      return handler(command, sent);
    },
  };
}

const USER = 'demo-user-001';
const baseCase = (subtaskDone = false, overrides = {}) => ({
  PK: `USER#${USER}`,
  SK: 'CASE#case-1',
  caseId: 'case-1',
  userId: USER,
  note: 'n',
  status: 'open',
  subtasks: [{ id: 'st-1', text: 'uno', done: subtaskDone }],
  triageResult: null,
  updatedAt: '2026-12-14T10:00:00.000Z',
  ...overrides,
});
const evt = { eventId: 'evt-case-1-st-1', eventType: 'subtask_completed', userId: USER, caseId: 'case-1', occurredAt: '2026-12-14T10:05:00.000Z' };
const name = (c) => c.constructor.name;

test('completeSubtaskAtomic: lectura consistente, condicion "no completada", status en la misma transaccion', async () => {
  const fake = fakeDocClient((c) => {
    if (name(c) === 'GetCommand') return { Item: baseCase(false) };
    return {};
  });
  const store = createDynamoStore({ tableName: 't', docClient: fake });
  await store.completeSubtaskAtomic(USER, 'case-1', 'st-1', evt, '2026-12-14T10:05:00.000Z', { status: 'resolved' });

  const gets = fake.sent.filter((c) => name(c) === 'GetCommand');
  assert.ok(gets.length >= 1 && gets.every((g) => g.input.ConsistentRead === true));

  const tx = fake.sent.find((c) => name(c) === 'TransactWriteCommand');
  const [{ Update }, { Put }] = tx.input.TransactItems;
  assert.match(Update.ConditionExpression, /attribute_exists\(SK\)/);
  assert.match(Update.ConditionExpression, /#subtasks\[0\]\.#id = :subtaskId/);
  assert.match(Update.ConditionExpression, /#subtasks\[0\]\.#done <> :done/);
  assert.match(Update.ConditionExpression, /attribute_not_exists\(#subtasks\[0\]\.#done\) OR/);
  assert.match(Update.UpdateExpression, /#subtasks\[0\]\.#done = :done/);
  // `status` es palabra reservada de DynamoDB: debe ir con alias.
  const statusAlias = Object.entries(Update.ExpressionAttributeNames).find(([, v]) => v === 'status')?.[0];
  assert.ok(statusAlias, 'status usa alias');
  assert.match(Update.UpdateExpression, new RegExp(`${statusAlias} = :`));
  assert.equal(Put.ConditionExpression, 'attribute_not_exists(SK)');
  assert.equal(Put.Item.SK, 'EVENT#evt-case-1-st-1');
});

test('completeSubtaskAtomic: subtarea ya completada en la primera lectura => duplicate sin transaccion', async () => {
  const fake = fakeDocClient(() => ({ Item: baseCase(true) }));
  const store = createDynamoStore({ tableName: 't', docClient: fake });
  const res = await store.completeSubtaskAtomic(USER, 'case-1', 'st-1', evt, '2026-12-14T10:05:00.000Z');
  assert.equal(res.duplicate, true);
  assert.equal(fake.sent.some((c) => name(c) === 'TransactWriteCommand'), false);
});

test('completeSubtaskAtomic: cancelada [None, ConditionalCheckFailed] con subtarea pendiente => ConflictError EVENT_ID_COLLISION', async () => {
  const fake = fakeDocClient((c) => {
    if (name(c) === 'TransactWriteCommand') throw canceled('None', 'ConditionalCheckFailed');
    return { Item: baseCase(false) };
  });
  const store = createDynamoStore({ tableName: 't', docClient: fake });
  await assert.rejects(
    () => store.completeSubtaskAtomic(USER, 'case-1', 'st-1', evt, '2026-12-14T10:05:00.000Z'),
    (err) => err instanceof ConflictError && err.reason === 'EVENT_ID_COLLISION'
  );
});

test('completeSubtaskAtomic: cancelada porque otra solicitud la completo antes => duplicate (exito idempotente)', async () => {
  let gets = 0;
  const fake = fakeDocClient((c) => {
    if (name(c) === 'TransactWriteCommand') throw canceled('ConditionalCheckFailed', 'ConditionalCheckFailed');
    gets += 1;
    return { Item: baseCase(gets > 1) }; // primera lectura: pendiente; relectura: completada
  });
  const store = createDynamoStore({ tableName: 't', docClient: fake });
  const res = await store.completeSubtaskAtomic(USER, 'case-1', 'st-1', evt, '2026-12-14T10:05:00.000Z');
  assert.equal(res.duplicate, true);
  assert.equal(res.caseItem.subtasks[0].done, true);
});

test('completeSubtaskAtomic: cancelada por cambio del caso sin colision de evento => ConflictError CONCURRENT_UPDATE', async () => {
  const fake = fakeDocClient((c) => {
    if (name(c) === 'TransactWriteCommand') throw canceled('ConditionalCheckFailed', 'None');
    return { Item: baseCase(false) };
  });
  const store = createDynamoStore({ tableName: 't', docClient: fake });
  await assert.rejects(
    () => store.completeSubtaskAtomic(USER, 'case-1', 'st-1', evt, '2026-12-14T10:05:00.000Z'),
    (err) => err instanceof ConflictError && err.reason === 'CONCURRENT_UPDATE'
  );
});

test('transacciones: TransactionConflict se reintenta y termina bien', async () => {
  let txAttempts = 0;
  const fake = fakeDocClient((c) => {
    if (name(c) === 'TransactWriteCommand') {
      txAttempts += 1;
      if (txAttempts < 3) throw canceled('TransactionConflict', 'None');
      return {};
    }
    return { Item: baseCase(false) };
  });
  const store = createDynamoStore({ tableName: 't', docClient: fake });
  const res = await store.completeSubtaskAtomic(USER, 'case-1', 'st-1', evt, '2026-12-14T10:05:00.000Z');
  assert.equal(txAttempts, 3);
  assert.equal(res.duplicate, false);
});

test('transacciones: TransactionConflict persistente => ConflictError CONCURRENT_UPDATE tras 3 intentos', async () => {
  let txAttempts = 0;
  const fake = fakeDocClient((c) => {
    if (name(c) === 'TransactWriteCommand') {
      txAttempts += 1;
      throw canceled('TransactionConflict', 'None');
    }
    return { Item: baseCase(false) };
  });
  const store = createDynamoStore({ tableName: 't', docClient: fake });
  await assert.rejects(
    () => store.completeSubtaskAtomic(USER, 'case-1', 'st-1', evt, '2026-12-14T10:05:00.000Z'),
    (err) => err instanceof ConflictError && err.reason === 'CONCURRENT_UPDATE'
  );
  assert.equal(txAttempts, 3);
});

test('createCaseWithEventAtomic: cancelada [ConditionalCheckFailed, ConditionalCheckFailed] => created false con el caso existente', async () => {
  const fake = fakeDocClient((c) => {
    if (name(c) === 'TransactWriteCommand') throw canceled('ConditionalCheckFailed', 'ConditionalCheckFailed');
    return { Item: baseCase(false, { note: 'original' }) };
  });
  const store = createDynamoStore({ tableName: 't', docClient: fake });
  const res = await store.createCaseWithEventAtomic(
    { caseId: 'case-1', userId: USER, note: 'original' },
    { eventId: 'evt-case-1-created', userId: USER }
  );
  assert.equal(res.created, false);
  assert.equal(res.caseItem.note, 'original');
  assert.equal(res.caseItem.PK, undefined, 'sin claves internas');
  const get = fake.sent.find((c) => name(c) === 'GetCommand');
  assert.equal(get.input.ConsistentRead, true);
});

test('createCaseWithEventAtomic: cancelada solo por el evento => ConflictError', async () => {
  const fake = fakeDocClient((c) => {
    if (name(c) === 'TransactWriteCommand') throw canceled('None', 'ConditionalCheckFailed');
    return {};
  });
  const store = createDynamoStore({ tableName: 't', docClient: fake });
  await assert.rejects(
    () => store.createCaseWithEventAtomic({ caseId: 'case-1', userId: USER }, { eventId: 'e', userId: USER }),
    (err) => err instanceof ConflictError && err.reason === 'EVENT_ID_COLLISION'
  );
});

test('saveTriageResult: Update condicional (sin triaje previo o NULL) y nombres con alias', async () => {
  const fake = fakeDocClient(() => ({ Attributes: baseCase(false, { triageResult: { priority: 'High' } }) }));
  const store = createDynamoStore({ tableName: 't', docClient: fake });
  const res = await store.saveTriageResult(USER, 'case-1', { priority: 'High', subtasks: [] }, '2026-12-14T10:01:00.000Z');
  assert.equal(res.saved, true);
  const upd = fake.sent[0];
  assert.equal(name(upd), 'UpdateCommand');
  assert.match(upd.input.ConditionExpression, /attribute_not_exists\(#tr\) OR attribute_type\(#tr, :nullType\)/);
  assert.equal(upd.input.ExpressionAttributeValues[':nullType'], 'NULL');
  assert.equal(upd.input.ExpressionAttributeNames['#tr'], 'triageResult');
});

test('saveTriageResult: ConditionalCheckFailed => saved false con el triaje ganador (lectura consistente)', async () => {
  const winner = { priority: 'Low', subtasks: [], customerUpdateDraft: 'w' };
  const fake = fakeDocClient((c) => {
    if (name(c) === 'UpdateCommand') throw conditionalFailed();
    return { Item: baseCase(false, { triageResult: winner }) };
  });
  const store = createDynamoStore({ tableName: 't', docClient: fake });
  const res = await store.saveTriageResult(USER, 'case-1', { priority: 'High', subtasks: [] }, '2026-12-14T10:01:00.000Z');
  assert.equal(res.saved, false);
  assert.deepEqual(res.caseItem.triageResult, winner);
  assert.equal(fake.sent[1].input.ConsistentRead, true);
});

test('queryCases y queryEvents usan lectura consistente y paginan', async () => {
  let calls = 0;
  const fake = fakeDocClient(() => {
    calls += 1;
    return calls === 1
      ? { Items: [{ PK: 'p', SK: 'EVENT#a', eventId: 'a' }], LastEvaluatedKey: { PK: 'p', SK: 'EVENT#a' } }
      : { Items: [{ PK: 'p', SK: 'EVENT#b', eventId: 'b' }] };
  });
  const store = createDynamoStore({ tableName: 't', docClient: fake });
  const events = await store.queryEvents(USER);
  assert.deepEqual(events.map((e) => e.eventId), ['a', 'b']);
  assert.ok(fake.sent.every((c) => c.input.ConsistentRead === true));
  assert.deepEqual(fake.sent[1].input.ExclusiveStartKey, { PK: 'p', SK: 'EVENT#a' });
});

// ---------- Foco (POST /cases/{caseId}/focus) ----------
const focusState = (activeCaseId, version, activeSince = '2026-12-14T10:00:00.000Z') => ({
  PK: `USER#${USER}`, SK: 'STATE#focus', userId: USER, activeCaseId, activeSince, version,
});
const focusOpts = { now: '2026-12-14T10:05:00.000Z', eventId: 'evt-switch-1', sessionId: 'sess-1' };

test('focusCaseAtomic: sin estado previo => ConditionCheck del caso + Put estado (no existe) + Put evento', async () => {
  const fake = fakeDocClient((c) => (name(c) === 'GetCommand' ? {} : {}));
  const store = createDynamoStore({ tableName: 't', docClient: fake });
  const res = await store.focusCaseAtomic(USER, 'case-1', focusOpts);
  assert.equal(res.switched, true);

  const get = fake.sent.find((c) => name(c) === 'GetCommand');
  assert.equal(get.input.ConsistentRead, true);
  assert.deepEqual(get.input.Key, { PK: `USER#${USER}`, SK: 'STATE#focus' });

  const tx = fake.sent.find((c) => name(c) === 'TransactWriteCommand');
  const [check, state, event] = tx.input.TransactItems;
  assert.deepEqual(check.ConditionCheck.Key, { PK: `USER#${USER}`, SK: 'CASE#case-1' });
  assert.equal(check.ConditionCheck.ConditionExpression, 'attribute_exists(SK)');
  assert.equal(state.Put.ConditionExpression, 'attribute_not_exists(SK)');
  assert.equal(state.Put.Item.activeCaseId, 'case-1');
  assert.equal(state.Put.Item.version, 1);
  assert.equal(event.Put.Item.SK, 'EVENT#evt-switch-1');
  assert.equal(event.Put.Item.eventType, 'context_switch');
  assert.equal(event.Put.Item.occurredAt, '2026-12-14T10:05:00.000Z');
  assert.equal(event.Put.ConditionExpression, 'attribute_not_exists(SK)');
});

test('focusCaseAtomic: con estado previo => condicion por version esperada (alias, version es reservada)', async () => {
  const fake = fakeDocClient((c) => (name(c) === 'GetCommand' ? { Item: focusState('case-0', 4) } : {}));
  const store = createDynamoStore({ tableName: 't', docClient: fake });
  const res = await store.focusCaseAtomic(USER, 'case-1', focusOpts);
  assert.equal(res.state.version, 5);
  const [, state] = fake.sent.find((c) => name(c) === 'TransactWriteCommand').input.TransactItems;
  assert.equal(state.Put.ConditionExpression, '#version = :expected');
  assert.deepEqual(state.Put.ExpressionAttributeNames, { '#version': 'version' });
  assert.deepEqual(state.Put.ExpressionAttributeValues, { ':expected': 4 });
});

test('focusCaseAtomic: mismo caso activo => switched false sin transaccion', async () => {
  const fake = fakeDocClient(() => ({ Item: focusState('case-1', 2) }));
  const store = createDynamoStore({ tableName: 't', docClient: fake });
  const res = await store.focusCaseAtomic(USER, 'case-1', focusOpts);
  assert.equal(res.switched, false);
  assert.equal(res.state.PK, undefined, 'sin claves internas');
  assert.equal(fake.sent.some((c) => name(c) === 'TransactWriteCommand'), false);
});

test('focusCaseAtomic: caso inexistente (ConditionCheck falla) => found false', async () => {
  const fake = fakeDocClient((c) => {
    if (name(c) === 'TransactWriteCommand') throw canceled('ConditionalCheckFailed', 'None', 'None');
    return {};
  });
  const store = createDynamoStore({ tableName: 't', docClient: fake });
  assert.deepEqual(await store.focusCaseAtomic(USER, 'case-x', focusOpts), { found: false });
});

test('focusCaseAtomic: otra pestana cambio el estado entre lectura y escritura => relee y decide de nuevo', async () => {
  let reads = 0;
  const fake = fakeDocClient((c) => {
    if (name(c) === 'GetCommand') {
      reads += 1;
      // 1a lectura: activo case-0; 2a: la otra pestana ya dejo activo case-1 (el mismo destino)
      return { Item: reads === 1 ? focusState('case-0', 1) : focusState('case-1', 2) };
    }
    throw canceled('None', 'ConditionalCheckFailed', 'None');
  });
  const store = createDynamoStore({ tableName: 't', docClient: fake });
  const res = await store.focusCaseAtomic(USER, 'case-1', focusOpts);
  assert.equal(res.switched, false, 'no se duplica el cambio que ya registro la otra pestana');
  assert.equal(reads, 2);
});

test('focusCaseAtomic: el estado cambia en cada intento => ConflictError CONCURRENT_UPDATE tras 3 intentos', async () => {
  let reads = 0;
  const fake = fakeDocClient((c) => {
    if (name(c) === 'GetCommand') {
      reads += 1;
      return { Item: focusState(`case-other-${reads}`, reads) };
    }
    throw canceled('None', 'ConditionalCheckFailed', 'None');
  });
  const store = createDynamoStore({ tableName: 't', docClient: fake });
  await assert.rejects(
    () => store.focusCaseAtomic(USER, 'case-1', focusOpts),
    (err) => err instanceof ConflictError && err.reason === 'CONCURRENT_UPDATE'
  );
  assert.equal(reads, 3);
});

test('focusCaseAtomic: evento ya existente => ConflictError EVENT_ID_COLLISION', async () => {
  const fake = fakeDocClient((c) => {
    if (name(c) === 'TransactWriteCommand') throw canceled('None', 'None', 'ConditionalCheckFailed');
    return {};
  });
  const store = createDynamoStore({ tableName: 't', docClient: fake });
  await assert.rejects(
    () => store.focusCaseAtomic(USER, 'case-1', focusOpts),
    (err) => err instanceof ConflictError && err.reason === 'EVENT_ID_COLLISION'
  );
});

test('focusCaseAtomic: occurredAt = activeSince + 1 ms si el reloj local va atrasado', async () => {
  const fake = fakeDocClient((c) => (name(c) === 'GetCommand' ? { Item: focusState('case-0', 1, '2026-12-14T10:10:00.000Z') } : {}));
  const store = createDynamoStore({ tableName: 't', docClient: fake });
  const res = await store.focusCaseAtomic(USER, 'case-1', focusOpts);
  assert.equal(res.event.occurredAt, '2026-12-14T10:10:00.001Z');
});

test('createCaseWithEventAtomic: la transaccion incluye el estado de foco (SET activo + ADD version)', async () => {
  const fake = fakeDocClient(() => ({}));
  const store = createDynamoStore({ tableName: 't', docClient: fake });
  await store.createCaseWithEventAtomic(
    { caseId: 'case-9', userId: USER, note: 'n' },
    { eventId: 'evt-case-9-created', userId: USER, occurredAt: '2026-12-14T11:00:00.000Z' }
  );
  const items = fake.sent[0].input.TransactItems;
  assert.equal(items.length, 3);
  const upd = items[2].Update;
  assert.deepEqual(upd.Key, { PK: `USER#${USER}`, SK: 'STATE#focus' });
  assert.match(upd.UpdateExpression, /ADD #version :one/);
  assert.match(upd.UpdateExpression, /#since = if_not_exists\(#since, :since\)/, 'la creacion no sobrescribe activeSince');
  assert.equal(upd.ExpressionAttributeValues[':caseId'], 'case-9');
  assert.equal(upd.ExpressionAttributeValues[':since'], '2026-12-14T11:00:00.000Z');
});
