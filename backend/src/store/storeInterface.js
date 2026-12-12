// storeInterface.js
// Shared store contract (P3 proposal for P1's task 1.4). This file documents the EXACT shape
// P3 modules expect, so P1 can implement the real DynamoDB-backed store as a drop-in replacement.
//
// IMPORTANT: this is a specification, not an implementation. Do NOT add behavior here.
// The real store (P1) talks to DynamoDB table `triage_app` (PK=USER#<userId>, SK per item).
// The fake store (test/dev) keeps items in memory but MUST honor the same contract, especially
// the conditional-write semantics used for event idempotency.
'use strict';

/**
 * Error thrown when a conditional write fails because the item already exists.
 * Mirrors DynamoDB's ConditionalCheckFailedException so callers can branch on `.name`.
 * Both fakeStore and the real P1 store MUST surface this same shape for duplicate writes.
 */
class ConditionalCheckFailedError extends Error {
  constructor(message = 'conditional check failed') {
    super(message);
    this.name = 'ConditionalCheckFailedException';
  }
}

/**
 * @typedef {Object} ActivityEvent
 * @property {string} eventId     - idempotency key; becomes SK `EVENT#<eventId>`
 * @property {string} eventType   - 'case_created' | 'context_switch' | 'subtask_completed'
 * @property {string} userId      - partition owner; demo uses 'demo-user-001'
 * @property {string} caseId      - required for all MVP event types
 * @property {string} occurredAt  - UTC ISO 8601
 * @property {string} [sessionId] - optional
 */

/**
 * Store contract expected by P3 modules.
 *
 * putEventConditional(event):
 *   Persist an ActivityEvent ONLY if no event with the same eventId exists (SK EVENT#<eventId>).
 *   Real store: PutItem with ConditionExpression attribute_not_exists(SK).
 *   On duplicate: MUST throw ConditionalCheckFailedError (name 'ConditionalCheckFailedException').
 *   Returns the persisted event on success.
 *
 * queryEvents(userId):
 *   Return an array of all ActivityEvents for the user (any order). P3 sorts in memory.
 *
 * queryCases(userId):
 *   Return an array of all Case items for the user (used by analyticsModule 5.3).
 *
 * @typedef {Object} Store
 * @property {(event: ActivityEvent) => Promise<ActivityEvent>} putEventConditional
 * @property {(userId: string) => Promise<ActivityEvent[]>} queryEvents
 * @property {(userId: string) => Promise<object[]>} queryCases
 */

module.exports = { ConditionalCheckFailedError };
