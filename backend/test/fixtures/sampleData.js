// sampleData.js — simulated data for analyticsModule tests (no AWS).
// Shapes follow docs/data-contracts.md and docs/event-contract.md.
'use strict';

const USER = 'demo-user-001';

function ev(eventType, caseId, occurredAt, eventId) {
  return { eventId, eventType, userId: USER, caseId, occurredAt };
}

function kase(caseId, status, updatedAt) {
  return {
    caseId,
    userId: USER,
    note: `note ${caseId}`,
    status,
    priority: 'Medium',
    subtasks: [],
    createdAt: updatedAt,
    updatedAt,
  };
}

module.exports = { USER, ev, kase };
