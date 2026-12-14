import test from 'node:test';
import assert from 'node:assert/strict';
import { createFocusQueue } from './focusQueue';
import type { FocusResult } from '../types/triaje';

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const result = (caseId: string): FocusResult => ({
  activeCaseId: caseId,
  activeSince: '2026-12-14T15:00:00.000Z',
  switched: true,
});

test('focusQueue: no envía el foco siguiente hasta que termina el anterior (orden de clics)', async () => {
  const started: string[] = [];
  const pending = new Map<string, ReturnType<typeof deferred<FocusResult>>>();
  const queue = createFocusQueue((caseId) => {
    started.push(caseId);
    const d = deferred<FocusResult>();
    pending.set(caseId, d);
    return d.promise;
  });

  const a = queue.focus('A');
  const b = queue.focus('B');
  await Promise.resolve();
  assert.deepEqual(started, ['A'], 'B espera a que A termine');

  pending.get('A')!.resolve(result('A'));
  assert.equal((await a).activeCaseId, 'A');
  await Promise.resolve();
  assert.deepEqual(started, ['A', 'B']);

  pending.get('B')!.resolve(result('B'));
  assert.equal((await b).activeCaseId, 'B');
});

test('focusQueue: un fallo se propaga a su llamada y no bloquea los siguientes', async () => {
  const queue = createFocusQueue(async (caseId) => {
    if (caseId === 'X') throw new Error('red caída');
    return result(caseId);
  });
  const failed = queue.focus('X');
  const next = queue.focus('Y');
  await assert.rejects(failed, /red caída/);
  assert.equal((await next).activeCaseId, 'Y');
});

test('focusQueue: no descarta focos intermedios', async () => {
  const sent: string[] = [];
  const queue = createFocusQueue(async (caseId) => {
    sent.push(caseId);
    return result(caseId);
  });
  await Promise.all([queue.focus('A'), queue.focus('B'), queue.focus('C')]);
  assert.deepEqual(sent, ['A', 'B', 'C']);
});
