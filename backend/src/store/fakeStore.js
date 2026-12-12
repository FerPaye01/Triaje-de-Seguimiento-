// fakeStore.js
// In-memory store honoring the storeInterface contract. For dev/tests only (no AWS).
// Simulates DynamoDB single-table layout: key = `${PK}|${SK}` with PK=USER#<userId>.
// putEventConditional simulates PutItem + ConditionExpression attribute_not_exists(SK):
// a second write with the same eventId throws ConditionalCheckFailedError (as DynamoDB would).
'use strict';

const { ConditionalCheckFailedError } = require('./storeInterface');

function createFakeStore(seed = {}) {
  // Map<string key, item>. key = `${PK}|${SK}`.
  const items = new Map();

  const pk = (userId) => `USER#${userId}`;
  const eventSk = (eventId) => `EVENT#${eventId}`;
  const caseSk = (caseId) => `CASE#${caseId}`;
  const keyOf = (userId, sk) => `${pk(userId)}|${sk}`;

  // Optional seeding for tests.
  for (const c of seed.cases || []) {
    items.set(keyOf(c.userId, caseSk(c.caseId)), { ...c });
  }
  for (const e of seed.events || []) {
    items.set(keyOf(e.userId, eventSk(e.eventId)), { ...e });
  }

  return {
    async putEventConditional(event) {
      const k = keyOf(event.userId, eventSk(event.eventId));
      if (items.has(k)) {
        // Mirrors DynamoDB ConditionalCheckFailedException on attribute_not_exists(SK).
        throw new ConditionalCheckFailedError();
      }
      const stored = { ...event };
      items.set(k, stored);
      return stored;
    },

    async queryEvents(userId) {
      const prefix = `${pk(userId)}|EVENT#`;
      return [...items.entries()]
        .filter(([k]) => k.startsWith(prefix))
        .map(([, v]) => ({ ...v }));
    },

    async queryCases(userId) {
      const prefix = `${pk(userId)}|CASE#`;
      return [...items.entries()]
        .filter(([k]) => k.startsWith(prefix))
        .map(([, v]) => ({ ...v }));
    },

    // test helper only (not part of the store contract)
    _size() {
      return items.size;
    },
  };
}

module.exports = { createFakeStore };
