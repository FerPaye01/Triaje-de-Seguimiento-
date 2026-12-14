'use strict';

// Suite de contrato contra DynamoDB Local. OPCIONAL: solo se ejecuta si se define
// DYNAMODB_LOCAL_ENDPOINT, y SOLO acepta un endpoint en loopback. Nunca usa credenciales ni
// recursos de una cuenta AWS real.
//
// Ejecutar (ver README, seccion "Pruebas con DynamoDB Local"):
//   java -Djava.library.path=./DynamoDBLocal_lib -jar DynamoDBLocal.jar -inMemory -port 8000
//   $env:DYNAMODB_LOCAL_ENDPOINT = "http://127.0.0.1:8000"; npm test

const test = require('node:test');
const { runStoreContract } = require('./storeContract.shared');

const endpoint = process.env.DYNAMODB_LOCAL_ENDPOINT;
const TABLE = 'triage_app_contract_tests';

function isLoopback(url) {
  try {
    const { hostname, protocol } = new URL(url);
    return protocol === 'http:' && ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(hostname);
  } catch {
    return false;
  }
}

if (!endpoint) {
  test('[dynamodb-local] suite omitida: define DYNAMODB_LOCAL_ENDPOINT para ejecutarla', { skip: true }, () => {});
} else if (!isLoopback(endpoint)) {
  test('[dynamodb-local] endpoint rechazado: debe ser http://127.0.0.1 o http://localhost', () => {
    throw new Error(`DYNAMODB_LOCAL_ENDPOINT=${endpoint} no es loopback; esta suite nunca se ejecuta contra AWS`);
  });
} else {
  const { DynamoDBClient, CreateTableCommand, DescribeTableCommand } = require('@aws-sdk/client-dynamodb');
  const { DynamoDBDocumentClient } = require('@aws-sdk/lib-dynamodb');
  const { createDynamoStore } = require('../src/store/dynamoStore');

  const client = new DynamoDBClient({
    endpoint,
    region: 'local',
    credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
  });
  const docClient = DynamoDBDocumentClient.from(client, { marshallOptions: { removeUndefinedValues: true } });

  let ready;
  async function ensureTable() {
    if (!ready) {
      ready = (async () => {
        try {
          await client.send(new DescribeTableCommand({ TableName: TABLE }));
        } catch (err) {
          if (err.name !== 'ResourceNotFoundException') throw err;
          await client.send(new CreateTableCommand({
            TableName: TABLE,
            BillingMode: 'PAY_PER_REQUEST',
            AttributeDefinitions: [
              { AttributeName: 'PK', AttributeType: 'S' },
              { AttributeName: 'SK', AttributeType: 'S' },
            ],
            KeySchema: [
              { AttributeName: 'PK', KeyType: 'HASH' },
              { AttributeName: 'SK', KeyType: 'RANGE' },
            ],
          }));
        }
      })();
    }
    return ready;
  }

  runStoreContract(test, 'dynamodb-local', async () => {
    await ensureTable();
    return createDynamoStore({ tableName: TABLE, docClient });
  });
}
