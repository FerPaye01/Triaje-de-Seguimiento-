'use strict';

// Suite de contrato de los stores. Los MISMOS escenarios se ejecutan contra memoryStore
// (storeContract.memory.test.js) y contra DynamoDB Local (storeContract.dynamodbLocal.test.js),
// para que las garantias que afirmamos no dependan de la implementacion en memoria.
//
// Cada escenario usa un userId unico, de modo que la suite puede compartir una sola tabla de
// DynamoDB Local sin limpiar entre pruebas.

const assert = require('node:assert/strict');
const { ConflictError } = require('../src/errors');

let counter = 0;
function uniqueUser(label) {
  counter += 1;
  return `contract-${label}-${process.pid}-${Date.now()}-${counter}`;
}

function caseFixture(userId, caseId, overrides = {}) {
  return {
    caseId,
    userId,
    note: 'nota de contrato',
    status: 'open',
    priority: 'High',
    subtasks: [
      { id: 'st-1', text: 'uno', done: false },
      { id: 'st-2', text: 'dos', done: false },
    ],
    triageResult: null,
    createdAt: '2026-12-14T10:00:00.000Z',
    updatedAt: '2026-12-14T10:00:00.000Z',
    ...overrides,
  };
}

function subtaskEvent(userId, caseId, subtaskId) {
  return {
    eventId: `evt-${caseId}-${subtaskId}`,
    eventType: 'subtask_completed',
    userId,
    caseId,
    occurredAt: '2026-12-14T10:05:00.000Z',
    sessionId: null,
  };
}

/**
 * @param {Function} test node:test
 * @param {string} label nombre del store para los titulos
 * @param {() => Promise<object>} makeStore devuelve un store listo para usar
 */
function runStoreContract(test, label, makeStore) {
  const t = (name, fn) => test(`[${label}] ${name}`, fn);

  t('createCaseWithEventAtomic: crea caso y evento juntos', async () => {
    const store = await makeStore();
    const userId = uniqueUser('create');
    const c = caseFixture(userId, 'case-c1', { subtasks: [], priority: null });
    const ev = { eventId: 'evt-case-c1-created', eventType: 'case_created', userId, caseId: 'case-c1', occurredAt: c.createdAt, sessionId: null };

    const res = await store.createCaseWithEventAtomic(c, ev);
    assert.equal(res.created, true);
    assert.equal(res.caseItem.caseId, 'case-c1');
    assert.equal((await store.queryCases(userId)).length, 1);
    assert.equal((await store.queryEvents(userId)).length, 1);
  });

  t('createCaseWithEventAtomic: repetir con el mismo caseId no duplica y devuelve el existente', async () => {
    const store = await makeStore();
    const userId = uniqueUser('replay');
    const c = caseFixture(userId, 'case-r1', { subtasks: [], note: 'original' });
    const ev = { eventId: 'evt-case-r1-created', eventType: 'case_created', userId, caseId: 'case-r1', occurredAt: c.createdAt, sessionId: null };

    await store.createCaseWithEventAtomic(c, ev);
    const again = await store.createCaseWithEventAtomic({ ...c, note: 'otra' }, ev);
    assert.equal(again.created, false);
    assert.equal(again.caseItem.note, 'original', 'no se sobrescribe el caso existente');
    assert.equal((await store.queryCases(userId)).length, 1);
    assert.equal((await store.queryEvents(userId)).length, 1);
  });

  t('createCaseWithEventAtomic: evento existente sin caso => ConflictError y nada escrito', async () => {
    const store = await makeStore();
    const userId = uniqueUser('orphan');
    const ev = { eventId: 'evt-case-o1-created', eventType: 'case_created', userId, caseId: 'case-o1', occurredAt: '2026-12-14T10:00:00.000Z', sessionId: null };
    await store.putEvent(ev);

    await assert.rejects(
      () => store.createCaseWithEventAtomic(caseFixture(userId, 'case-o1'), ev),
      (err) => err instanceof ConflictError && err.reason === 'EVENT_ID_COLLISION'
    );
    assert.equal((await store.queryCases(userId)).length, 0);
  });

  t('completeSubtaskAtomic: aplica subtarea, evento y status en la misma operacion', async () => {
    const store = await makeStore();
    const userId = uniqueUser('complete');
    await store.putCase(caseFixture(userId, 'case-s1'));

    const res = await store.completeSubtaskAtomic(userId, 'case-s1', 'st-1', subtaskEvent(userId, 'case-s1', 'st-1'), '2026-12-14T10:05:00.000Z', { status: 'resolved' });
    assert.equal(res.found, true);
    assert.equal(res.subtaskFound, true);
    assert.equal(res.duplicate, false);
    assert.equal(res.caseItem.subtasks[0].done, true);
    assert.equal(res.caseItem.subtasks[1].done, false);
    assert.equal(res.caseItem.status, 'resolved');
    assert.equal(res.caseItem.updatedAt, '2026-12-14T10:05:00.000Z');

    const events = await store.queryEvents(userId);
    assert.equal(events.length, 1);
    assert.equal(events[0].eventType, 'subtask_completed');
  });

  t('completeSubtaskAtomic: repetir sobre subtarea completada => duplicate sin segundo evento', async () => {
    const store = await makeStore();
    const userId = uniqueUser('retry');
    await store.putCase(caseFixture(userId, 'case-s2'));
    const ev = subtaskEvent(userId, 'case-s2', 'st-1');

    await store.completeSubtaskAtomic(userId, 'case-s2', 'st-1', ev, '2026-12-14T10:05:00.000Z');
    const again = await store.completeSubtaskAtomic(userId, 'case-s2', 'st-1', ev, '2026-12-14T10:06:00.000Z');
    assert.equal(again.duplicate, true);
    assert.equal(again.caseItem.subtasks[0].done, true);
    assert.equal(again.caseItem.updatedAt, '2026-12-14T10:05:00.000Z', 'la repeticion no modifica el caso');
    assert.equal((await store.queryEvents(userId)).length, 1);
  });

  t('completeSubtaskAtomic: eventId ya usado con la subtarea pendiente => ConflictError y caso intacto', async () => {
    const store = await makeStore();
    const userId = uniqueUser('collision');
    await store.putCase(caseFixture(userId, 'case-s3'));
    const ev = subtaskEvent(userId, 'case-s3', 'st-2');
    await store.putEvent({ ...ev, eventType: 'context_switch' });

    await assert.rejects(
      () => store.completeSubtaskAtomic(userId, 'case-s3', 'st-2', ev, '2026-12-14T10:05:00.000Z', { status: 'resolved' }),
      (err) => err instanceof ConflictError && err.reason === 'EVENT_ID_COLLISION'
    );
    const after = await store.getCase(userId, 'case-s3', { consistent: true });
    assert.equal(after.subtasks[1].done, false, 'la subtarea no se marca');
    assert.equal(after.status, 'open', 'el status no se aplica (todo-o-nada)');
    assert.equal(after.updatedAt, '2026-12-14T10:00:00.000Z');
  });

  t('completeSubtaskAtomic: caso o subtarea inexistentes', async () => {
    const store = await makeStore();
    const userId = uniqueUser('missing');
    await store.putCase(caseFixture(userId, 'case-s4'));

    const noCase = await store.completeSubtaskAtomic(userId, 'case-none', 'st-1', subtaskEvent(userId, 'case-none', 'st-1'), '2026-12-14T10:05:00.000Z');
    assert.deepEqual({ found: noCase.found, subtaskFound: noCase.subtaskFound }, { found: false, subtaskFound: false });
    const noSub = await store.completeSubtaskAtomic(userId, 'case-s4', 'st-9', subtaskEvent(userId, 'case-s4', 'st-9'), '2026-12-14T10:05:00.000Z');
    assert.deepEqual({ found: noSub.found, subtaskFound: noSub.subtaskFound }, { found: true, subtaskFound: false });
    assert.equal((await store.queryEvents(userId)).length, 0);
  });

  t('saveTriageResult: solo el primer triaje se guarda; el segundo recibe el ganador', async () => {
    const store = await makeStore();
    const userId = uniqueUser('triage');
    await store.putCase(caseFixture(userId, 'case-t1', { subtasks: [], priority: null, triageResult: null }));

    const first = { priority: 'High', subtasks: [{ id: 'st-1', text: 'A', done: false }], customerUpdateDraft: 'A' };
    const second = { priority: 'Low', subtasks: [{ id: 'st-1', text: 'B', done: false }], customerUpdateDraft: 'B' };

    const r1 = await store.saveTriageResult(userId, 'case-t1', first, '2026-12-14T10:01:00.000Z');
    const r2 = await store.saveTriageResult(userId, 'case-t1', second, '2026-12-14T10:02:00.000Z');
    assert.equal(r1.saved, true);
    assert.equal(r2.saved, false);
    assert.deepEqual(r2.caseItem.triageResult, first);

    const stored = await store.getCase(userId, 'case-t1', { consistent: true });
    assert.equal(stored.priority, 'High');
    assert.equal(stored.subtasks[0].text, 'A');
    assert.equal(stored.updatedAt, '2026-12-14T10:01:00.000Z');
  });

  t('saveTriageResult: no sobrescribe subtareas ya completadas', async () => {
    const store = await makeStore();
    const userId = uniqueUser('triage-keep');
    await store.putCase(caseFixture(userId, 'case-t2', { subtasks: [], priority: null, triageResult: null }));
    const first = { priority: 'High', subtasks: [{ id: 'st-1', text: 'A', done: false }], customerUpdateDraft: 'A' };
    await store.saveTriageResult(userId, 'case-t2', first, '2026-12-14T10:01:00.000Z');
    await store.completeSubtaskAtomic(userId, 'case-t2', 'st-1', subtaskEvent(userId, 'case-t2', 'st-1'), '2026-12-14T10:03:00.000Z');

    const late = await store.saveTriageResult(userId, 'case-t2', { ...first, priority: 'Low' }, '2026-12-14T10:04:00.000Z');
    assert.equal(late.saved, false);
    const stored = await store.getCase(userId, 'case-t2', { consistent: true });
    assert.equal(stored.subtasks[0].done, true);
    assert.equal(stored.priority, 'High');
  });

  t('saveTriageResult: caso inexistente => found false', async () => {
    const store = await makeStore();
    const res = await store.saveTriageResult(uniqueUser('triage-none'), 'case-none', { priority: 'Low', subtasks: [], customerUpdateDraft: 'x' }, '2026-12-14T10:01:00.000Z');
    assert.equal(res.found, false);
  });

  t('updateCase: caso inexistente => null; existente => devuelve el caso actualizado', async () => {
    const store = await makeStore();
    const userId = uniqueUser('update');
    assert.equal(await store.updateCase(userId, 'case-none', { status: 'resolved' }), null);
    await store.putCase(caseFixture(userId, 'case-u1'));
    const updated = await store.updateCase(userId, 'case-u1', { status: 'resolved', updatedAt: '2026-12-14T11:00:00.000Z' });
    assert.equal(updated.status, 'resolved');
    assert.equal(updated.updatedAt, '2026-12-14T11:00:00.000Z');
  });

  t('focusCaseAtomic: primer foco, re-foco y cambio real', async () => {
    const store = await makeStore();
    const userId = uniqueUser('focus');
    await store.putCase(caseFixture(userId, 'case-f1'));
    await store.putCase(caseFixture(userId, 'case-f2'));

    const first = await store.focusCaseAtomic(userId, 'case-f1', { now: '2026-12-14T10:00:00.000Z', eventId: 'evt-switch-f1' });
    assert.equal(first.switched, true);
    assert.equal(first.event.occurredAt, '2026-12-14T10:00:00.000Z');
    assert.equal(first.state.version, 1);

    const same = await store.focusCaseAtomic(userId, 'case-f1', { now: '2026-12-14T10:01:00.000Z', eventId: 'evt-switch-f1b' });
    assert.equal(same.switched, false);

    const other = await store.focusCaseAtomic(userId, 'case-f2', { now: '2026-12-14T10:02:00.000Z', eventId: 'evt-switch-f2', sessionId: 'sess-x' });
    assert.equal(other.switched, true);
    assert.equal(other.state.version, 2);

    const state = await store.getFocusState(userId);
    assert.deepEqual(
      { activeCaseId: state.activeCaseId, activeSince: state.activeSince, version: state.version },
      { activeCaseId: 'case-f2', activeSince: '2026-12-14T10:02:00.000Z', version: 2 }
    );
    const events = (await store.queryEvents(userId)).filter((e) => e.eventType === 'context_switch');
    assert.deepEqual(events.map((e) => e.eventId).sort(), ['evt-switch-f1', 'evt-switch-f2']);
    assert.equal(events.find((e) => e.eventId === 'evt-switch-f2').sessionId, 'sess-x');
    assert.equal((await store.queryCases(userId)).length, 2, 'el estado de foco no aparece como caso');
  });

  t('focusCaseAtomic: caso inexistente => found false y estado intacto', async () => {
    const store = await makeStore();
    const userId = uniqueUser('focus-missing');
    const res = await store.focusCaseAtomic(userId, 'case-none', { now: '2026-12-14T10:00:00.000Z', eventId: 'evt-switch-n' });
    assert.equal(res.found, false);
    assert.equal(await store.getFocusState(userId), null);
    assert.equal((await store.queryEvents(userId)).length, 0);
  });

  t('focusCaseAtomic: occurredAt nunca anterior al cambio previo (relojes desfasados)', async () => {
    const store = await makeStore();
    const userId = uniqueUser('focus-clock');
    await store.putCase(caseFixture(userId, 'case-k1'));
    await store.putCase(caseFixture(userId, 'case-k2'));
    await store.focusCaseAtomic(userId, 'case-k1', { now: '2026-12-14T10:00:00.000Z', eventId: 'evt-switch-k1' });
    const late = await store.focusCaseAtomic(userId, 'case-k2', { now: '2026-12-14T09:59:00.000Z', eventId: 'evt-switch-k2' });
    assert.equal(late.event.occurredAt, '2026-12-14T10:00:00.001Z');
  });

  t('focusCaseAtomic: eventId ya usado => ConflictError y estado intacto', async () => {
    const store = await makeStore();
    const userId = uniqueUser('focus-collision');
    await store.putCase(caseFixture(userId, 'case-x1'));
    await store.putEvent({ eventId: 'evt-switch-dup', eventType: 'subtask_completed', userId, caseId: 'case-x1', occurredAt: '2026-12-14T09:00:00.000Z' });
    await assert.rejects(
      () => store.focusCaseAtomic(userId, 'case-x1', { now: '2026-12-14T10:00:00.000Z', eventId: 'evt-switch-dup' }),
      (err) => err instanceof ConflictError && err.reason === 'EVENT_ID_COLLISION'
    );
    assert.equal(await store.getFocusState(userId), null);
  });

  t('createCaseWithEventAtomic: el caso creado pasa a ser el activo sin context_switch', async () => {
    const store = await makeStore();
    const userId = uniqueUser('create-focus');
    await store.putCase(caseFixture(userId, 'case-p1'));
    await store.focusCaseAtomic(userId, 'case-p1', { now: '2026-12-14T10:00:00.000Z', eventId: 'evt-switch-p1' });

    const c = caseFixture(userId, 'case-p2', { subtasks: [] });
    const ev = { eventId: 'evt-case-p2-created', eventType: 'case_created', userId, caseId: 'case-p2', occurredAt: '2026-12-14T10:05:00.000Z', sessionId: null };
    await store.createCaseWithEventAtomic(c, ev);

    const state = await store.getFocusState(userId);
    assert.equal(state.activeCaseId, 'case-p2');
    assert.equal(state.activeSince, '2026-12-14T10:00:00.000Z', 'la creacion no mueve la base del orden');
    assert.equal(state.version, 2);
    const types = (await store.queryEvents(userId)).map((e) => e.eventType).sort();
    assert.deepEqual(types, ['case_created', 'context_switch']);

    // Repetir la creacion (caso ya existente) no toca el estado.
    await store.focusCaseAtomic(userId, 'case-p1', { now: '2026-12-14T10:06:00.000Z', eventId: 'evt-switch-p1b' });
    await store.createCaseWithEventAtomic(c, ev);
    assert.equal((await store.getFocusState(userId)).activeCaseId, 'case-p1');
  });

  t('completeSubtaskAtomic: subtarea sin atributo done cuenta como pendiente', async () => {
    const store = await makeStore();
    const userId = uniqueUser('no-done');
    await store.putCase(caseFixture(userId, 'case-nd', { subtasks: [{ id: 'st-1', text: 'sin done' }] }));
    const res = await store.completeSubtaskAtomic(userId, 'case-nd', 'st-1', subtaskEvent(userId, 'case-nd', 'st-1'), '2026-12-14T10:05:00.000Z');
    assert.equal(res.duplicate, false);
    assert.equal(res.caseItem.subtasks[0].done, true);
  });

  t('foco tras una creacion con reloj atrasado: el context_switch sigue siendo posterior al anterior', async () => {
    const store = await makeStore();
    const userId = uniqueUser('create-skew');
    await store.putCase(caseFixture(userId, 'case-q1'));
    await store.focusCaseAtomic(userId, 'case-q1', { now: '2026-12-14T10:00:00.000Z', eventId: 'evt-switch-q1' });
    // Creacion en una instancia con el reloj 1 min atrasado.
    const c = caseFixture(userId, 'case-q2', { subtasks: [] });
    await store.createCaseWithEventAtomic(c, { eventId: 'evt-case-q2-created', eventType: 'case_created', userId, caseId: 'case-q2', occurredAt: '2026-12-14T09:59:00.000Z', sessionId: null });
    const back = await store.focusCaseAtomic(userId, 'case-q1', { now: '2026-12-14T09:59:30.000Z', eventId: 'evt-switch-q1b' });
    assert.equal(back.switched, true);
    assert.equal(back.event.occurredAt, '2026-12-14T10:00:00.001Z');
  });

  t('createCaseWithEventAtomic sin estado previo: activeSince = hora de la creacion', async () => {
    const store = await makeStore();
    const userId = uniqueUser('create-first');
    const c = caseFixture(userId, 'case-f0', { subtasks: [] });
    await store.createCaseWithEventAtomic(c, { eventId: 'evt-case-f0-created', eventType: 'case_created', userId, caseId: 'case-f0', occurredAt: '2026-12-14T08:00:00.000Z', sessionId: null });
    const state = await store.getFocusState(userId);
    assert.deepEqual({ a: state.activeCaseId, s: state.activeSince, v: state.version }, { a: 'case-f0', s: '2026-12-14T08:00:00.000Z', v: 1 });
  });

  t('putEvent: idempotente por eventId', async () => {
    const store = await makeStore();
    const userId = uniqueUser('put');
    const ev = { eventId: 'evt-x', eventType: 'context_switch', userId, caseId: 'case-x', occurredAt: '2026-12-14T10:00:00.000Z' };
    assert.equal((await store.putEvent(ev)).duplicate, false);
    assert.equal((await store.putEvent(ev)).duplicate, true);
    assert.equal((await store.queryEvents(userId)).length, 1);
  });
}

module.exports = { runStoreContract };
