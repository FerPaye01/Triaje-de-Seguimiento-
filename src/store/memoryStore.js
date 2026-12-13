function clone(obj) {
  return obj === undefined ? undefined : JSON.parse(JSON.stringify(obj));
}

function createMemoryStore(seed = {}) {
  const cases = new Map();
  const events = new Map();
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

  async function putCase(caseItem) {
    const copy = clone(caseItem);
    cases.set(`${copy.userId}#${copy.caseId}`, copy);
    return clone(copy);
  }

  // Crea Case + evento case_created de forma todo-o-nada (espejo de la transaccion DynamoDB).
  // Si setFailNextTransaction esta armado, no aplica NINGUNA escritura (simula fallo atomico).
  async function createCaseWithEventAtomic(caseItem, eventItem) {
    if (failNextTransactionError) {
      const err = failNextTransactionError;
      failNextTransactionError = null;
      throw err;
    }
    const caseCopy = clone(caseItem);
    const eventCopy = clone(eventItem);
    cases.set(`${caseCopy.userId}#${caseCopy.caseId}`, caseCopy);
    events.set(`${eventCopy.userId}#${eventCopy.eventId}`, eventCopy);
    return clone(caseCopy);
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

  async function completeSubtaskAtomic(userId, caseId, subtaskId, eventItem, updatedAt) {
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

    if (failNextTransactionError) {
      const err = failNextTransactionError;
      failNextTransactionError = null;
      throw err;
    }

    const eventKey = `${userId}#${eventItem.eventId}`;
    if (events.has(eventKey)) {
      return {
        found: true,
        subtaskFound: true,
        duplicate: true,
        caseItem: clone(existing),
      };
    }

    // All-or-nothing in-memory commit
    const nextCase = clone(existing);
    nextCase.subtasks[idx].done = true;
    nextCase.updatedAt = updatedAt;

    cases.set(caseKey, nextCase);
    events.set(eventKey, clone(eventItem));

    return {
      found: true,
      subtaskFound: true,
      duplicate: false,
      caseItem: clone(nextCase),
    };
  }

  return {
    putCase,
    createCaseWithEventAtomic,
    getCase,
    queryCases,
    updateCase,
    putEvent,
    queryEvents,
    completeSubtaskAtomic,
    setFailNextTransaction,
  };
}

module.exports = { createMemoryStore };
