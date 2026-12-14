'use strict';

// dev-server.js sobre un puerto aleatorio de 127.0.0.1: comprueba que propaga las cabeceras del
// modulo (igual que API Gateway) y las de CORS. Sin AWS.

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DEV_PORT = '0';
const { server } = require('../dev-server');

function listening() {
  return new Promise((ok) => (server.listening ? ok() : server.once('listening', ok)));
}

async function post(path, body, headers = {}) {
  const { port } = server.address();
  const res = await fetch(`http://127.0.0.1:${port}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  return { status: res.status, headers: res.headers, body: await res.json() };
}

test.after(() => new Promise((ok) => server.close(ok)));

test('dev-server: repetir POST /cases con la misma Idempotency-Key devuelve idempotent-replayed y CORS', async () => {
  await listening();
  const headers = { 'Idempotency-Key': 'req-dev-server-0001' };
  const first = await post('/cases', { note: 'nota dev-server' }, headers);
  const second = await post('/cases', { note: 'nota dev-server' }, headers);

  assert.equal(first.status, 201);
  assert.equal(first.headers.get('idempotent-replayed'), null);
  assert.equal(second.status, 201);
  assert.equal(second.body.data.caseId, first.body.data.caseId);
  assert.equal(second.headers.get('idempotent-replayed'), 'true');
  assert.equal(second.headers.get('access-control-expose-headers'), 'Idempotent-Replayed');
  assert.match(second.headers.get('content-type'), /application\/json/);
});
