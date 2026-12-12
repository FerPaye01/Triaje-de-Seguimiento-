// eventsModule.js
// Persona 3 (P3) — Event ingestion. Validation + idempotency. Storage is INJECTED (store),
// so this module has no AWS dependency and the fakeStore can be swapped for P1's real store.
//
// Contract: docs/event-contract.md, requirements Req 4 & Req 10, error envelope Req 11.
// MVP event types: case_created, context_switch, subtask_completed. All require caseId.
// The frontend sends only context_switch to POST /events; case_created and subtask_completed
// are emitted by the backend (P1 casesModule). This module validates/persists whatever arrives.
'use strict';

const VALID_EVENT_TYPES = new Set([
  'case_created',
  'context_switch',
  'subtask_completed',
]);

// Required fields for every MVP event (Req 10.1): caseId is required for all three MVP types.
const REQUIRED_FIELDS = ['eventId', 'eventType', 'userId', 'occurredAt', 'caseId'];

function validationError(message, field) {
  return {
    ok: false,
    error: { code: 'VALIDATION_ERROR', message, field },
  };
}

/**
 * Validate an incoming Activity_Event against the shared contract.
 * Returns { ok: true } or { ok: false, error: {...} } (error envelope per Req 11).
 */
function validateEvent(event) {
  if (event == null || typeof event !== 'object') {
    return validationError('event body is required', 'event');
  }

  // Presence of required fields (first missing field reported).
  for (const f of REQUIRED_FIELDS) {
    const v = event[f];
    if (v === undefined || v === null || (typeof v === 'string' && v.trim() === '')) {
      return validationError(`${f} is required for ${event.eventType || 'event'}`, f);
    }
  }

  if (!VALID_EVENT_TYPES.has(event.eventType)) {
    return validationError(`unknown eventType: ${event.eventType}`, 'eventType');
  }

  // occurredAt must be a parseable UTC ISO 8601 timestamp.
  if (Number.isNaN(Date.parse(event.occurredAt))) {
    return validationError('occurredAt must be a valid ISO 8601 timestamp', 'occurredAt');
  }

  return { ok: true };
}

/**
 * Keep only the contract fields when persisting (drop anything extra the caller sent).
 * sessionId is optional and preserved when present (Req 10.2).
 */
function normalizeEvent(event) {
  const normalized = {
    eventId: event.eventId,
    eventType: event.eventType,
    userId: event.userId,
    caseId: event.caseId,
    occurredAt: event.occurredAt,
  };
  if (event.sessionId !== undefined && event.sessionId !== null && event.sessionId !== '') {
    normalized.sessionId = event.sessionId;
  }
  return normalized;
}

/**
 * Ingest one Activity_Event.
 * @param {object} event - the incoming event
 * @param {import('../store/storeInterface').Store} store - injected store
 * @returns {Promise<{statusCode:number, body:object}>} API-shaped result with {data}/{error} envelope
 *
 * Behavior:
 * - invalid -> 400 VALIDATION_ERROR with field (Req 4.4, 10.1)
 * - new event -> persisted, 200 { data: { accepted:true, duplicate:false } } (Req 4.1/4.5)
 * - duplicate eventId -> idempotent success, 200 { data: { accepted:true, duplicate:true } } (Req 4.3)
 *   (relies on the store's conditional write throwing ConditionalCheckFailedException)
 */
async function ingestEvent(event, store) {
  const v = validateEvent(event);
  if (!v.ok) {
    return { statusCode: 400, body: { error: v.error } };
  }

  const toStore = normalizeEvent(event);

  try {
    await store.putEventConditional(toStore);
    return { statusCode: 200, body: { data: { accepted: true, duplicate: false } } };
  } catch (err) {
    if (err && err.name === 'ConditionalCheckFailedException') {
      // Same eventId already persisted -> idempotent success, no second record (Req 4.3).
      return { statusCode: 200, body: { data: { accepted: true, duplicate: true } } };
    }
    throw err; // any other error propagates (Req: errors are logged/handled upstream)
  }
}

module.exports = {
  VALID_EVENT_TYPES,
  REQUIRED_FIELDS,
  validateEvent,
  normalizeEvent,
  ingestEvent,
};
