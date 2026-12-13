// analyticsHandler.test.js — deterministic tests for GET /analytics handler (node:test, no AWS).
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('../src/modules/analyticsHandler');
const { createFakeStore } = require('../src/store/fakeStore');
const { ev, kase } = require('./fixtures/sampleData');

const USER = 'demo-user-001';
const NOW = Date.parse('2026-12-13T21:00:00Z');

// ---------- Correct response with data ----------
test('5.3: returns Analytics_Indicators with data', async () => {
  const store = createFakeStore({
    cases: [
      kase('A', 'open', '2026-12-13T19:00:00Z'),      // stalled (>20 min before NOW)
      kase('B', 'resolved', '2026-12-13T18:00:00Z'),  // resolved
    ],
    events: [
      ev('context_switch', 'A', '2026-12-13T20:05:00Z', 'e1'), // 15:05 local Bogota, before NOW
      ev('subtask_completed', 'A', '2026-12-13T20:10:00Z', 'e2'),
      ev('subtask_completed', 'A', '2026-12-13T20:12:00Z', 'e3'),
    ],
  });

  const r = await H.getAnalytics({}, store, { now: NOW, thresholdMinutes: 20 });
  assert.equal(r.statusCode, 200);
  const d = r.body.data;
  // exact top-level shape of Analytics_Indicators (bottlenecks added additively)
  assert.deepEqual(Object.keys(d).sort(), [
    'bottlenecks', 'contextSwitches', 'displayTimezone', 'focusIndex', 'hourlyChart', 'resolvedVsStalled',
  ]);
  assert.equal(d.displayTimezone, 'America/Bogota');
  assert.equal(d.resolvedVsStalled.resolved, 1);
  assert.equal(d.resolvedVsStalled.stalled, 1);
  assert.equal(d.resolvedVsStalled.thresholdMinutes, 20);
  // focus: 2 consecutive subtask_completed of A => 1 block, 2 subtasks
  assert.equal(d.focusIndex.focusBlocks, 1);
  assert.equal(d.focusIndex.subtasksInBlocks, 2);
});

// ---------- Empty: no events, no cases ----------
test('5.3: empty store => zeros and insufficientData', async () => {
  const store = createFakeStore();
  const r = await H.getAnalytics({}, store, { now: NOW, thresholdMinutes: 20 });
  assert.equal(r.statusCode, 200);
  const d = r.body.data;
  assert.equal(d.contextSwitches.value, 0);
  assert.equal(d.contextSwitches.insufficientData, true);
  assert.equal(d.focusIndex.focusBlocks, 0);
  assert.equal(d.focusIndex.insufficientData, true);
  assert.equal(d.resolvedVsStalled.resolved, 0);
  assert.equal(d.resolvedVsStalled.stalled, 0);
  assert.deepEqual(d.hourlyChart, []);
});

// ---------- Resolved & stalled counting ----------
test('5.3: resolved and stalled counted correctly with injected now', async () => {
  const store = createFakeStore({
    cases: [
      kase('A', 'open', '2026-12-13T20:35:00Z'),   // 25 min before NOW => stalled
      kase('B', 'open', '2026-12-13T20:55:00Z'),   // 5 min => not stalled
      kase('C', 'resolved', '2026-12-13T10:00:00Z'),
      kase('D', 'resolved', '2026-12-13T11:00:00Z'),
    ],
  });
  const r = await H.getAnalytics({}, store, { now: NOW, thresholdMinutes: 20 });
  assert.equal(r.body.data.resolvedVsStalled.resolved, 2);
  assert.equal(r.body.data.resolvedVsStalled.stalled, 1);
});

test('5.3: threshold is configurable via ctx (STALLED_THRESHOLD_MINUTES)', async () => {
  const store = createFakeStore({
    cases: [kase('A', 'open', '2026-12-13T20:45:00Z')], // 15 min before NOW
  });
  // threshold 10 => stalled; threshold 20 => not stalled
  const r10 = await H.getAnalytics({}, store, { now: NOW, STALLED_THRESHOLD_MINUTES: 10 });
  assert.equal(r10.body.data.resolvedVsStalled.stalled, 1);
  assert.equal(r10.body.data.resolvedVsStalled.thresholdMinutes, 10);
  const r20 = await H.getAnalytics({}, store, { now: NOW, STALLED_THRESHOLD_MINUTES: 20 });
  assert.equal(r20.body.data.resolvedVsStalled.stalled, 0);
});

// ---------- Store errors ----------
test('5.3: store failure => 500 INTERNAL_ERROR envelope', async () => {
  const brokenStore = {
    async queryCases() { throw new Error('dynamo down'); },
    async queryEvents() { return []; },
  };
  const r = await H.getAnalytics({}, brokenStore, { now: NOW });
  assert.equal(r.statusCode, 500);
  assert.equal(r.body.error.code, 'INTERNAL_ERROR');
  assert.ok(r.body.error.message); // message present, no internal leak asserted
});

test('5.3: queryEvents failure also => 500', async () => {
  const brokenStore = {
    async queryCases() { return []; },
    async queryEvents() { throw new Error('dynamo down'); },
  };
  const r = await H.getAnalytics({}, brokenStore, { now: NOW });
  assert.equal(r.statusCode, 500);
  assert.equal(r.body.error.code, 'INTERNAL_ERROR');
});

// ---------- Numeric_Summary via handler (for P2) ----------
test('5.3: getNumericSummary returns numbers-only summary shape', async () => {
  const store = createFakeStore({
    cases: [
      kase('A', 'open', '2026-12-13T19:00:00Z'),
      kase('B', 'open', '2026-12-13T20:59:00Z'),
      kase('C', 'resolved', '2026-12-13T18:00:00Z'),
    ],
  });
  const r = await H.getNumericSummary({}, store, { now: NOW, thresholdMinutes: 20 });
  assert.equal(r.statusCode, 200);
  const s = r.body.data;
  assert.deepEqual(Object.keys(s).sort(), [
    'contextSwitches', 'focusBlocks', 'openCases', 'resolved',
    'stalled', 'subtasksInBlocks', 'thresholdMinutes',
  ]);
  for (const k of Object.keys(s)) {
    assert.equal(typeof s[k], 'number', `${k} must be a number`);
  }
  assert.equal(s.openCases, 2);
  assert.equal(s.resolved, 1);
});

// ---------- Default userId ----------
test('5.3: defaults to demo-user-001 when ctx.userId absent', async () => {
  const store = createFakeStore({
    events: [ev('context_switch', 'A', '2026-12-13T20:05:00Z', 'e1')],
  });
  const r = await H.getAnalytics({}, store, { now: NOW });
  assert.equal(r.statusCode, 200);
  // the single event should be grouped in the hourly chart (hour 21 local)
  const sum = r.body.data.hourlyChart.reduce((a, x) => a + x.count, 0);
  assert.equal(sum, 1);
});

// ---------- Bottlenecks exposed via GET /analytics (additive contract) ----------
test('5.3: response includes data.bottlenecks and keeps the 5 existing fields', async () => {
  const store = createFakeStore({
    cases: [kase('A', 'open', '2026-12-13T19:00:00Z')],
    events: [ev('context_switch', 'A', '2026-12-13T20:05:00Z', 'e1')],
  });
  const r = await H.getAnalytics({}, store, { now: NOW, thresholdMinutes: 20 });
  assert.equal(r.statusCode, 200);
  const d = r.body.data;
  // additive: 5 original fields + bottlenecks
  assert.deepEqual(Object.keys(d).sort(), [
    'bottlenecks', 'contextSwitches', 'displayTimezone', 'focusIndex', 'hourlyChart', 'resolvedVsStalled',
  ]);
  // bottlenecks shape (status replaces the old insufficientData boolean)
  assert.deepEqual(Object.keys(d.bottlenecks).sort(), [
    'activeHours', 'interruptionsByHour', 'peakConcentrationPct', 'peakHours',
    'pressureNote', 'stalledCaseCount', 'stalledCaseIds', 'status', 'totalContextSwitches',
  ]);
});

test('5.3: getNumericSummary still returns exactly the 7 numeric keys (P2 untouched)', async () => {
  const store = createFakeStore({
    cases: [kase('A', 'open', '2026-12-13T19:00:00Z')],
    events: [ev('context_switch', 'A', '2026-12-13T20:05:00Z', 'e1')],
  });
  const r = await H.getNumericSummary({}, store, { now: NOW, thresholdMinutes: 20 });
  const s = r.body.data;
  assert.deepEqual(Object.keys(s).sort(), [
    'contextSwitches', 'focusBlocks', 'openCases', 'resolved',
    'stalled', 'subtasksInBlocks', 'thresholdMinutes',
  ]);
});
