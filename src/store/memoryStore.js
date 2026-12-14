const { ConflictError } = require('../errors');
const { nextFocusInstant } = require('./focusState');

function clone(obj) {
  return obj === undefined ? undefined : JSON.parse(JSON.stringify(obj));
}

// Store en memoria para pruebas y dev-server. Debe reproducir la SEMANTICA de dynamoStore
// (condiciones, todo-o-nada, resultados y errores), no solo su forma: las pruebas que corren
// contra este store no deben afirmar garantias que DynamoDB no da. Las dos implementaciones se
// verifican con la misma suite (tests/storeContract.*.test.js).
function createMemoryStore(seed = {}) {
  const cases = new Map();
  const events = new Map();
  const focusStates = new Map(); // userId -> estado de foco (ver focusState.js)
  let failNextTransactionError = null;

  if (Array.isArray(seed.cases)) {
    for (const c of seed.cases) {
      cases.set(`${c.userId}#${c.caseId}`, clone(c));
    }
  }
  if (Array.isArray(seed.events)) {
    for (const e of seed.events) {
      events.set(`${e.userId}#${e.eventId}`, clone(e));
    }
  }

  function setFailNextTransaction(err) {
    failNextTransactionError = err;
  }

  function takeArmedFailure() {
    if (!failNextTransactionError) return null;
    const err = failNextTransactionError;
    failNextTransactionError = null;
    return err;
  }

  async function putCase(caseItem) {
    const copy = clone(caseItem);
    cases.set(`${copy.userId}#${copy.caseId}`, copy);
    return clone(copy);
  }

  // Espejo de la transaccion DynamoDB: si el Case ya existe no escribe nada y devuelve el existente.
  async function createCaseWithEventAtomic(caseItem, eventItem) {
    const armed = takeArmedFailure();
    if (armed) throw armed;
    const caseKey = `${caseItem.userId}#${caseItem.caseId}`;
    const eventKey = `${eventItem.userId}#${eventItem.eventId}`;
    if (cases.has(caseKey)) {
      return { created: false, caseItem: clone(cases.get(caseKey)) };
    }
    if (events.has(eventKey)) {
      throw new ConflictError('EVENT_ID_COLLISION', 'the creation event already exists without its case');
    }
    cases.set(caseKey, clone(caseItem));
    events.set(eventKey, clone(eventItem));
    const prev = focusStates.get(caseItem.userId);
    focusStates.set(caseItem.userId, {
      userId: caseItem.userId,
      activeCaseId: caseItem.caseId,
      // Igual que dynamoStore (if_not_exists): la creacion no mueve la base del orden de los context_switch.
      activeSince: prev?.activeSince ?? eventItem.occurredAt,
      version: (prev?.version || 0) + 1,
    });
    return { created: true, caseItem: clone(caseItem) };
  }

  async function getCase(userId, caseId) {
    const found = cases.get(`${userId}#${caseId}`);
    return found ? clone(found) : null;
  }

  async function queryCases(userId) {
    const prefix = `${userId}#`;
    const result = [];
    for (const [key, value] of cases.entries()) {
      if (key.startsWith(prefix)) {
        result.push(clone(value));
      }
    }
    return result;
  }

  async function updateCase(userId, caseId, fields) {
    const key = `${userId}#${caseId}`;
    const existing = cases.get(key);
    if (!existing) {
      return null;
    }
    const updated = { ...clone(existing) };
    for (const [k, v] of Object.entries(fields)) {
      if (v !== undefined) {
        updated[k] = clone(v);
      }
    }
    cases.set(key, updated);
    return clone(updated);
  }

  // Espejo de la escritura condicional: solo guarda si el caso no tiene triageResult.
  async function saveTriageResult(userId, caseId, triageResult, updatedAt) {
    const key = `${userId}#${caseId}`;
    const existing = cases.get(key);
    if (!existing) return { found: false };
    if (existing.triageResult !== undefined && existing.triageResult !== null) {
      return { found: true, saved: false, caseItem: clone(existing) };
    }
    const updated = {
      ...clone(existing),
      triageResult: clone(triageResult),
      priority: triageResult.priority,
      subtasks: clone(triageResult.subtasks),
      updatedAt,
    };
    cases.set(key, updated);
    return { found: true, saved: true, caseItem: clone(updated) };
  }

  async function putEvent(eventItem) {
    const key = `${eventItem.userId}#${eventItem.eventId}`;
    if (events.has(key)) {
      return { accepted: true, duplicate: true };
    }
    events.set(key, clone(eventItem));
    return { accepted: true, duplicate: false };
  }

  async function queryEvents(userId) {
    const prefix = `${userId}#`;
    const result = [];
    for (const [key, value] of events.entries()) {
      if (key.startsWith(prefix)) {
        result.push(clone(value));
      }
    }
    return result;
  }

  async function completeSubtaskAtomic(userId, caseId, subtaskId, eventItem, updatedAt, extraFields = {}) {
    const caseKey = `${userId}#${caseId}`;
    const existing = cases.get(caseKey);
    if (!existing) {
      return { found: false, subtaskFound: false };
    }

    const subtasks = Array.isArray(existing.subtasks) ? existing.subtasks : [];
    const idx = subtasks.findIndex((s) => s.id === subtaskId);
    if (idx === -1) {
      return { found: true, subtaskFound: false };
    }
    if (subtasks[idx].done === true) {
      return { found: true, subtaskFound: true, duplicate: true, caseItem: clone(existing) };
    }

    const armed = takeArmedFailure();
    if (armed) throw armed;

    const eventKey = `${userId}#${eventItem.eventId}`;
    if (events.has(eventKey)) {
      // La subtarea NO esta completada y el evento ya existe: no se responde exito.
      throw new ConflictError('EVENT_ID_COLLISION', 'an event with this id already exists but the subtask is not completed');
    }

    // Commit todo-o-nada en memoria
    const nextCase = clone(existing);
    nextCase.subtasks[idx].done = true;
    nextCase.updatedAt = updatedAt;
    for (const [k, v] of Object.entries(extraFields)) {
      if (v !== undefined) nextCase[k] = clone(v);
    }

    cases.set(caseKey, nextCase);
    events.set(eventKey, clone(eventItem));

    return {
      found: true,
      subtaskFound: true,
      duplicate: false,
      caseItem: clone(nextCase),
    };
  }

  async function getFocusState(userId) {
    const state = focusStates.get(userId);
    return state ? clone(state) : null;
  }

  // Espejo de dynamoStore.focusCaseAtomic. En memoria la lectura y la escritura no se intercalan
  // con otras solicitudes (no hay await entre ellas), equivalente a la transaccion condicional.
  async function focusCaseAtomic(userId, caseId, { now, eventId, sessionId = null }) {
    const state = focusStates.get(userId) || null;
    if (state && state.activeCaseId === caseId) {
      return { found: true, switched: false, state: clone(state) };
    }
    if (!cases.has(`${userId}#${caseId}`)) {
      return { found: false };
    }
    const armed = takeArmedFailure();
    if (armed) throw armed;
    const eventKey = `${userId}#${eventId}`;
    if (events.has(eventKey)) {
      throw new ConflictError('EVENT_ID_COLLISION', 'the context_switch event id already exists');
    }

    const occurredAt = nextFocusInstant(now, state?.activeSince);
    const nextState = { userId, activeCaseId: caseId, activeSince: occurredAt, version: (state?.version || 0) + 1 };
    const eventItem = { eventId, eventType: 'context_switch', userId, caseId, sessionId, occurredAt };
    focusStates.set(userId, nextState);
    events.set(eventKey, clone(eventItem));
    return { found: true, switched: true, event: clone(eventItem), state: clone(nextState) };
  }

  return {
    putCase,
    createCaseWithEventAtomic,
    getCase,
    queryCases,
    updateCase,
    saveTriageResult,
    putEvent,
    queryEvents,
    completeSubtaskAtomic,
    getFocusState,
    focusCaseAtomic,
    setFailNextTransaction,
  };
}

module.exports = { createMemoryStore };
