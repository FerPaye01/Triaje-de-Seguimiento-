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
