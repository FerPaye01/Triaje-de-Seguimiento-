// dynamoStoreAtomic.test.js — Etapa 4: verifica que createCaseWithEventAtomic del dynamoStore
// envia UNA sola transaccion con ambos Put (Case y evento), SIN invocar AWS.
// Se inyecta un docClient simulado que captura los comandos; no hay red ni credenciales.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createDynamoStore } = require('../src/store/dynamoStore');

// docClient falso: captura cada comando enviado sin contactar AWS.
function createFakeDocClient() {
  const sent = [];
  return {
    sent,
    async send(command) {
      sent.push(command);
      return {}; // respuesta vacia; no simula errores
    },
  };
}

test('createCaseWithEventAtomic envia UNA transaccion: Put caso + Put evento + Update caso activo, sin invocar AWS', async () => {
  const fake = createFakeDocClient();
  const store = createDynamoStore({ tableName: 'triage_app', region: 'us-east-2', docClient: fake });

  const caseItem = {
    caseId: 'case-xyz', userId: 'demo-user-001', note: 'n', status: 'open',
    priority: null, subtasks: [], triageResult: null,
    createdAt: '2026-12-13T20:00:00Z', updatedAt: '2026-12-13T20:00:00Z',
  };
  const eventItem = {
    eventId: 'evt-case-xyz-created', eventType: 'case_created', userId: 'demo-user-001',
    caseId: 'case-xyz', occurredAt: '2026-12-13T20:00:00Z', sessionId: null,
  };

  await store.createCaseWithEventAtomic(caseItem, eventItem);

  // Exactamente un comando enviado.
  assert.equal(fake.sent.length, 1, 'debe enviarse una sola operacion (una transaccion)');

  const command = fake.sent[0];
  // Es un TransactWriteCommand.
  assert.equal(command.constructor.name, 'TransactWriteCommand');

  const allItems = command.input.TransactItems;
  assert.equal(allItems.length, 3, 'la transaccion debe contener 2 Put + 1 Update del estado de foco');
  assert.equal(allItems[2].Update.Key.SK, 'STATE#focus');
  const items = allItems.slice(0, 2);

  // Ambos son Put.
  assert.ok(items[0].Put, 'primer item debe ser Put');
  assert.ok(items[1].Put, 'segundo item debe ser Put');

  // Uno es el Case (SK CASE#...) y el otro el evento (SK EVENT#...).
  const sks = items.map((it) => it.Put.Item.SK).sort();
  assert.deepEqual(sks, ['CASE#case-xyz', 'EVENT#evt-case-xyz-created']);

  // Ambos Put llevan la condicion de idempotencia attribute_not_exists(SK).
  for (const it of items) {
    assert.equal(it.Put.ConditionExpression, 'attribute_not_exists(SK)');
    assert.equal(it.Put.TableName, 'triage_app');
    assert.equal(it.Put.Item.PK, 'USER#demo-user-001');
  }

  // El Case conserva sus atributos de negocio en el Put.
  const casePut = items.find((it) => it.Put.Item.SK.startsWith('CASE#')).Put.Item;
  assert.equal(casePut.caseId, 'case-xyz');
  assert.equal(casePut.status, 'open');
});
