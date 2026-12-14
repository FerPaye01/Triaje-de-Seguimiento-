'use strict';

// Comportamiento del SDK real (@aws-sdk/client-dynamodb) frente a un servidor HTTP FALSO en
// 127.0.0.1: no contacta AWS ni necesita credenciales reales.
//
// Lo que demuestra: TransactWriteItems sale con ClientRequestToken y el reintento automatico del
// SDK (p. ej. tras un 500 o una respuesta perdida) reutiliza el MISMO token. DynamoDB trata las
// solicitudes con el mismo token como idempotentes durante 10 minutos, de modo que un reintento
// del SDK despues de un commit no vuelve a aplicar la transaccion.
//
// Lo que NO demuestra: que el servidor respete el token. Eso queda pendiente de DynamoDB Local o
// real (ver docs/store-guarantees.md).

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, TransactWriteCommand } = require('@aws-sdk/lib-dynamodb');

function startFakeDynamo(handler) {
  const seen = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      seen.push({ target: req.headers['x-amz-target'], body: JSON.parse(raw || '{}') });
      const { status, body } = handler(seen.length);
      res.writeHead(status, { 'content-type': 'application/x-amz-json-1.0' });
      res.end(JSON.stringify(body));
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, seen, port: server.address().port }));
  });
}

test('SDK: TransactWriteItems envia ClientRequestToken y lo reutiliza en el reintento automatico', async () => {
  const fake = await startFakeDynamo((attempt) => (attempt === 1
    ? { status: 500, body: { __type: 'com.amazonaws.dynamodb.v20120810#InternalServerError', message: 'boom' } }
    : { status: 200, body: {} }));
  try {
    const doc = DynamoDBDocumentClient.from(new DynamoDBClient({
      region: 'us-east-2',
      endpoint: `http://127.0.0.1:${fake.port}`,
      credentials: { accessKeyId: 'FAKE', secretAccessKey: 'FAKE' },
    }));
    await doc.send(new TransactWriteCommand({ TransactItems: [{ Put: { TableName: 't', Item: { PK: 'a', SK: 'b' } } }] }));

    assert.equal(fake.seen.length, 2, 'un intento fallido y un reintento');
    assert.ok(fake.seen.every((s) => s.target === 'DynamoDB_20120810.TransactWriteItems'));
    const tokens = fake.seen.map((s) => s.body.ClientRequestToken);
    assert.ok(tokens[0], 'el SDK genera ClientRequestToken');
    assert.equal(tokens[1], tokens[0], 'el reintento reutiliza el token');
  } finally {
    fake.server.close();
  }
});

test('SDK: dos comandos distintos llevan tokens distintos (los reintentos propios ante TransactionConflict no se confunden)', async () => {
  const fake = await startFakeDynamo(() => ({ status: 200, body: {} }));
  try {
    const doc = DynamoDBDocumentClient.from(new DynamoDBClient({
      region: 'us-east-2',
      endpoint: `http://127.0.0.1:${fake.port}`,
      credentials: { accessKeyId: 'FAKE', secretAccessKey: 'FAKE' },
    }));
    const input = { TransactItems: [{ Put: { TableName: 't', Item: { PK: 'a', SK: 'b' } } }] };
    await doc.send(new TransactWriteCommand(input));
    await doc.send(new TransactWriteCommand(input));
    const [a, b] = fake.seen.map((s) => s.body.ClientRequestToken);
    assert.ok(a && b);
    assert.notEqual(a, b);
  } finally {
    fake.server.close();
  }
});
