// analyticsModule.test.js — deterministic unit tests (node:test, no AWS).
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../src/modules/analyticsModule');
const { ev, kase } = require('./fixtures/sampleData');

// Fixed base instant for deterministic timestamps.
const BASE = Date.parse('2026-12-13T20:00:00Z');
const at = (minOffset) => new Date(BASE + minOffset * 60 * 1000).toISOString();

// ---------- Req 5: Context Switch dispersion (episodes, non-overlapping) ----------
test('Req5: 4 distinct cases via context_switch within 18 min => >=1 episode', () => {
  const events = [
    ev('context_switch', 'A', at(0), 'e1'),
    ev('context_switch', 'B', at(5), 'e2'),
    ev('context_switch', 'C', at(10), 'e3'),
    ev('context_switch', 'D', at(18), 'e4'), // 4th distinct within 20 min
  ];
  const r = A.computeContextSwitches(events);
  assert.equal(r.insufficientData, false);
  assert.ok(r.value >= 1, `expected >=1, got ${r.value}`);
});

test('Req5: 3 distinct cases in 10 min => 0 (not more than 3)', () => {
  const events = [
    ev('context_switch', 'A', at(0), 'e1'),
    ev('context_switch', 'B', at(5), 'e2'),
    ev('context_switch', 'C', at(10), 'e3'),
  ];
  assert.equal(A.computeContextSwitches(events).value, 0);
});

test('Req5: 5 context_switch of same case in 5 min => 0 (1 distinct)', () => {
  const events = [
    ev('context_switch', 'A', at(0), 'e1'),
    ev('context_switch', 'A', at(1), 'e2'),
    ev('context_switch', 'A', at(2), 'e3'),
    ev('context_switch', 'A', at(3), 'e4'),
    ev('context_switch', 'A', at(4), 'e5'),
  ];
  assert.equal(A.computeContextSwitches(events).value, 0);
});

test('Req5: 4 case_created distinct, no context_switch => 0 and insufficientData', () => {
  const events = [
    ev('case_created', 'A', at(0), 'e1'),
    ev('case_created', 'B', at(2), 'e2'),
    ev('case_created', 'C', at(4), 'e3'),
    ev('case_created', 'D', at(6), 'e4'),
  ];
  const r = A.computeContextSwitches(events);
  assert.equal(r.value, 0);
  assert.equal(r.insufficientData, true);
});

test('Req5: distinct cases spread beyond 20 min do NOT form an episode', () => {
  const events = [
    ev('context_switch', 'A', at(0), 'e1'),
    ev('context_switch', 'B', at(8), 'e2'),
    ev('context_switch', 'C', at(16), 'e3'),
    ev('context_switch', 'D', at(25), 'e4'), // 25 min from window start => outside
  ];
  assert.equal(A.computeContextSwitches(events).value, 0);
});

test('Req5: two separate dispersion episodes counted independently', () => {
  const events = [
    // episode 1: A,B,C,D within 18 min
    ev('context_switch', 'A', at(0), 'e1'),
    ev('context_switch', 'B', at(4), 'e2'),
    ev('context_switch', 'C', at(8), 'e3'),
    ev('context_switch', 'D', at(12), 'e4'),
    // episode 2: E,F,G,H within next window
    ev('context_switch', 'E', at(40), 'e5'),
    ev('context_switch', 'F', at(44), 'e6'),
    ev('context_switch', 'G', at(48), 'e7'),
    ev('context_switch', 'H', at(52), 'e8'),
  ];
  assert.equal(A.computeContextSwitches(events).value, 2);
});

// ---------- Req 6: Focus Index ----------
test('Req6: AAA => 1 block, 3 subtasks', () => {
  const events = [
    ev('subtask_completed', 'A', at(0), 'e1'),
    ev('subtask_completed', 'A', at(1), 'e2'),
    ev('subtask_completed', 'A', at(2), 'e3'),
  ];
  const r = A.computeFocusIndex(events);
  assert.equal(r.focusBlocks, 1);
  assert.equal(r.subtasksInBlocks, 3);
});

test('Req6: A, switch(B), A => 0 blocks (interruption breaks run)', () => {
  const events = [
    ev('subtask_completed', 'A', at(0), 'e1'),
    ev('context_switch', 'B', at(1), 'e2'),
    ev('subtask_completed', 'A', at(2), 'e3'),
  ];
  assert.equal(A.computeFocusIndex(events).focusBlocks, 0);
});

test('Req6: A then B => 0 blocks (different caseId)', () => {
  const events = [
    ev('subtask_completed', 'A', at(0), 'e1'),
    ev('subtask_completed', 'B', at(1), 'e2'),
  ];
  assert.equal(A.computeFocusIndex(events).focusBlocks, 0);
});

test('Req6: case_created does NOT break a focus run', () => {
  const events = [
    ev('subtask_completed', 'A', at(0), 'e1'),
    ev('case_created', 'Z', at(1), 'e2'), // unrelated, must not break
    ev('subtask_completed', 'A', at(2), 'e3'),
  ];
  const r = A.computeFocusIndex(events);
  assert.equal(r.focusBlocks, 1);
  assert.equal(r.subtasksInBlocks, 2);
});

test('Req6: two separate blocks counted', () => {
  const events = [
    ev('subtask_completed', 'A', at(0), 'e1'),
    ev('subtask_completed', 'A', at(1), 'e2'),
    ev('context_switch', 'B', at(2), 'e3'),
    ev('subtask_completed', 'B', at(3), 'e4'),
    ev('subtask_completed', 'B', at(4), 'e5'),
  ];
  const r = A.computeFocusIndex(events);
  assert.equal(r.focusBlocks, 2);
  assert.equal(r.subtasksInBlocks, 4);
});

// ---------- Req 7: Resolved vs Stalled ----------
test('Req7 (threshold 20): open 25 min ago => stalled', () => {
  const now = Date.parse('2026-12-13T21:00:00Z');
  const cases = [kase('A', 'open', '2026-12-13T20:35:00Z')]; // 25 min old
  const r = A.computeResolvedVsStalled(cases, now, 20);
  assert.equal(r.stalled, 1);
  assert.equal(r.resolved, 0);
  assert.equal(r.thresholdMinutes, 20);
});

test('Req7: open 5 min ago => not stalled', () => {
  const now = Date.parse('2026-12-13T21:00:00Z');
  const cases = [kase('A', 'open', '2026-12-13T20:55:00Z')];
  assert.equal(A.computeResolvedVsStalled(cases, now, 20).stalled, 0);
});

test('Req7: resolved 60 min ago => resolved, not stalled', () => {
  const now = Date.parse('2026-12-13T21:00:00Z');
  const cases = [kase('A', 'resolved', '2026-12-13T20:00:00Z')];
  const r = A.computeResolvedVsStalled(cases, now, 20);
  assert.equal(r.resolved, 1);
  assert.equal(r.stalled, 0);
});

// ---------- Req 8: Hourly chart (America/Bogota, UTC-5) ----------
test('Req8: 02:30Z => local hour 21 (UTC-5)', () => {
  assert.equal(A.localHourInTimezone('2026-12-13T02:30:00Z', 'America/Bogota'), 21);
});

test('Req8: 3 events 21:00-21:59 local => hour 21 count 3', () => {
  const events = [
    ev('context_switch', 'A', '2026-12-14T02:05:00Z', 'e1'), // 21:05 local
    ev('context_switch', 'B', '2026-12-14T02:30:00Z', 'e2'), // 21:30 local
    ev('subtask_completed', 'C', '2026-12-14T02:59:00Z', 'e3'), // 21:59 local
  ];
  const chart = A.computeHourlyChart(events, 'America/Bogota');
  const h21 = chart.find((x) => x.hourLocal === 21);
  assert.ok(h21, 'expected an hour-21 bucket');
  assert.equal(h21.count, 3);
});

// ---------- Edge cases & invariants ----------
test('Edge: empty inputs => zeros and insufficientData', () => {
  const ind = A.buildAnalyticsIndicators([], [], { now: BASE, thresholdMinutes: 20 });
  assert.equal(ind.contextSwitches.value, 0);
  assert.equal(ind.contextSwitches.insufficientData, true);
  assert.equal(ind.focusIndex.focusBlocks, 0);
  assert.equal(ind.focusIndex.insufficientData, true);
  assert.equal(ind.resolvedVsStalled.resolved, 0);
  assert.equal(ind.resolvedVsStalled.stalled, 0);
  assert.deepEqual(ind.hourlyChart, []);
  assert.equal(ind.displayTimezone, 'America/Bogota');
});

test('Invariant: result independent of input order (Req 6.1 ordering)', () => {
  const inOrder = [
    ev('subtask_completed', 'A', at(0), 'e1'),
    ev('subtask_completed', 'A', at(1), 'e2'),
    ev('subtask_completed', 'A', at(2), 'e3'),
  ];
  const shuffled = [inOrder[2], inOrder[0], inOrder[1]];
  assert.deepEqual(A.computeFocusIndex(shuffled), A.computeFocusIndex(inOrder));
});

test('Invariant: subtasksInBlocks never exceeds total subtask_completed', () => {
  const events = [
    ev('subtask_completed', 'A', at(0), 'e1'),
    ev('subtask_completed', 'A', at(1), 'e2'),
    ev('context_switch', 'B', at(2), 'e3'),
    ev('subtask_completed', 'B', at(3), 'e4'),
  ];
  const totalSub = events.filter((e) => e.eventType === 'subtask_completed').length;
  assert.ok(A.computeFocusIndex(events).subtasksInBlocks <= totalSub);
});

test('Invariant: hourlyChart counts sum to total events', () => {
  const events = [
    ev('context_switch', 'A', '2026-12-14T02:05:00Z', 'e1'),
    ev('context_switch', 'B', '2026-12-14T05:30:00Z', 'e2'),
    ev('subtask_completed', 'C', '2026-12-14T15:59:00Z', 'e3'),
  ];
  const chart = A.computeHourlyChart(events, 'America/Bogota');
  const sum = chart.reduce((acc, x) => acc + x.count, 0);
  assert.equal(sum, events.length);
});

// ---------- Numeric_Summary ----------
test('Numeric_Summary: shape and openCases derivation', () => {
  const cases = [
    kase('A', 'open', '2026-12-13T19:00:00Z'),
    kase('B', 'open', '2026-12-13T20:59:00Z'),
    kase('C', 'resolved', '2026-12-13T18:00:00Z'),
  ];
  const now = Date.parse('2026-12-13T21:00:00Z');
  const s = A.buildNumericSummary(cases, [], { now, thresholdMinutes: 20 });
  assert.deepEqual(Object.keys(s).sort(), [
    'contextSwitches', 'focusBlocks', 'openCases', 'resolved',
    'stalled', 'subtasksInBlocks', 'thresholdMinutes',
  ]);
  assert.equal(s.openCases, 2);
  assert.equal(s.resolved, 1);
  assert.equal(s.stalled, 1); // case A open since 19:00, >20 min before 21:00
});

// ---------- Bottlenecks (observed operational pressure pattern, whole-day) ----------
const STALLED_NOW = Date.parse('2026-12-13T21:00:00Z');

test('Bottlenecks: interruptions concentrated + stalled cases => pattern with evidence', () => {
  // All events are BEFORE STALLED_NOW (2026-12-13T21:00:00Z). Bogota is UTC-5, so local hour = UTC-5h.
  const events = [
    // context_switch concentrated at local hour 15: 20:xxZ -> 15 local
    ev('context_switch', 'A', '2026-12-13T20:05:00Z', 'e1'),
    ev('context_switch', 'B', '2026-12-13T20:20:00Z', 'e2'),
    ev('context_switch', 'C', '2026-12-13T20:40:00Z', 'e3'),
    // one interruption at local hour 14: 19:10Z -> 14 local
    ev('context_switch', 'D', '2026-12-13T19:10:00Z', 'e4'),
    // non-interruption events must be ignored
    ev('subtask_completed', 'A', '2026-12-13T20:06:00Z', 'e5'),
    ev('case_created', 'E', '2026-12-13T20:07:00Z', 'e6'),
  ];
  const cases = [kase('A', 'open', '2026-12-13T19:00:00Z')]; // stalled (>20 min before NOW)
  const r = A.computeBottlenecks(cases, events, { now: STALLED_NOW, thresholdMinutes: 20 });

  assert.equal(r.status, 'pressure_observed');
  assert.equal(r.totalContextSwitches, 4); // only context_switch counted
  assert.equal(r.activeHours, 2); // hours 14 and 15
  assert.deepEqual(r.peakHours, [{ hourLocal: 15, count: 3 }]);
  assert.equal(r.peakConcentrationPct, 75); // 3 of 4
  assert.equal(r.stalledCaseCount, 1);
  assert.deepEqual(r.stalledCaseIds, ['A']);
  assert.ok(r.pressureNote.length > 0);
});

test('Bottlenecks: tie in peak hours includes all max hours', () => {
  const events = [
    ev('context_switch', 'A', '2026-12-13T19:05:00Z', 'e1'), // 14 local
    ev('context_switch', 'B', '2026-12-13T19:15:00Z', 'e2'), // 14 local
    ev('context_switch', 'C', '2026-12-13T20:05:00Z', 'e3'), // 15 local
    ev('context_switch', 'D', '2026-12-13T20:15:00Z', 'e4'), // 15 local
  ];
  const cases = [kase('A', 'open', '2026-12-13T19:00:00Z')];
  const r = A.computeBottlenecks(cases, events, { now: STALLED_NOW, thresholdMinutes: 20 });
  assert.equal(r.status, 'pressure_observed');
  assert.deepEqual(r.peakHours.map((h) => h.hourLocal).sort((a, b) => a - b), [14, 15]);
  assert.equal(r.peakConcentrationPct, 100); // both peak hours hold all 4
});

test('Bottlenecks: no events at all => insufficient_data', () => {
  // even with stalled cases, no events means nothing to evaluate
  const cases = [kase('A', 'open', '2026-12-13T19:00:00Z')];
  const r = A.computeBottlenecks(cases, [], { now: STALLED_NOW, thresholdMinutes: 20 });
  assert.equal(r.status, 'insufficient_data');
  assert.equal(r.totalContextSwitches, 0);
  assert.deepEqual(r.peakHours, []);
  assert.equal(r.peakConcentrationPct, 0);
});

test('Bottlenecks: stalled cases but NO context_switch => inconclusive', () => {
  // events exist (subtask_completed / case_created) but no context_switch; cases are stalled
  const events = [
    ev('subtask_completed', 'A', '2026-12-13T20:06:00Z', 'e1'),
    ev('case_created', 'B', '2026-12-13T20:07:00Z', 'e2'),
  ];
  const cases = [
    kase('A', 'open', '2026-12-13T19:00:00Z'),
    kase('B', 'open', '2026-12-13T19:30:00Z'),
  ];
  const r = A.computeBottlenecks(cases, events, { now: STALLED_NOW, thresholdMinutes: 20 });
  assert.equal(r.status, 'inconclusive');
  assert.equal(r.totalContextSwitches, 0);
  assert.equal(r.stalledCaseCount, 2);
  assert.deepEqual(r.stalledCaseIds.sort(), ['A', 'B']);
});

test('Bottlenecks: context_switch but no stalled cases => no_pressure_observed', () => {
  const events = [ev('context_switch', 'A', '2026-12-13T20:05:00Z', 'e1')];
  const cases = [kase('A', 'open', '2026-12-13T20:59:00Z')]; // 1 min old => not stalled
  const r = A.computeBottlenecks(cases, events, { now: STALLED_NOW, thresholdMinutes: 20 });
  assert.equal(r.status, 'no_pressure_observed');
  assert.equal(r.stalledCaseCount, 0);
  assert.equal(r.totalContextSwitches, 1); // interruptions still counted as evidence
});

test('Bottlenecks: events but no switches and no stalled => no_pressure_observed', () => {
  const events = [ev('subtask_completed', 'A', '2026-12-13T20:06:00Z', 'e1')];
  const cases = [kase('A', 'resolved', '2026-12-13T10:00:00Z')];
  const r = A.computeBottlenecks(cases, events, { now: STALLED_NOW, thresholdMinutes: 20 });
  assert.equal(r.status, 'no_pressure_observed');
  assert.equal(r.stalledCaseCount, 0);
  assert.equal(r.totalContextSwitches, 0);
});

test('Bottlenecks: timezone — 02:30Z counts in local hour 21', () => {
  const events = [ev('context_switch', 'A', '2026-12-13T02:30:00Z', 'e1')];
  const cases = [kase('A', 'open', '2026-12-13T00:00:00Z')];
  const r = A.computeBottlenecks(cases, events, { now: STALLED_NOW, thresholdMinutes: 20 });
  assert.equal(r.interruptionsByHour[0].hourLocal, 21);
});

test('Bottlenecks: context_switch without caseId still counts in hourly totals', () => {
  const noCase = { eventId: 'e1', eventType: 'context_switch', userId: 'demo-user-001', occurredAt: '2026-12-13T20:05:00Z' };
  const cases = [kase('A', 'open', '2026-12-13T19:00:00Z')];
  const r = A.computeBottlenecks(cases, [noCase], { now: STALLED_NOW, thresholdMinutes: 20 });
  assert.equal(r.totalContextSwitches, 1);
});

test('Bottlenecks: present in buildAnalyticsIndicators without breaking existing fields', () => {
  const ind = A.buildAnalyticsIndicators([], [], { now: STALLED_NOW, thresholdMinutes: 20 });
  // the 5 original fields remain, plus bottlenecks
  assert.deepEqual(Object.keys(ind).sort(), [
    'bottlenecks', 'contextSwitches', 'displayTimezone', 'focusIndex', 'hourlyChart', 'resolvedVsStalled',
  ]);
});

test('Numeric_Summary unchanged: still exactly 7 numeric keys (P2 untouched)', () => {
  const cases = [kase('A', 'open', '2026-12-13T19:00:00Z')];
  const events = [ev('context_switch', 'A', '2026-12-13T20:05:00Z', 'e1')];
  const s = A.buildNumericSummary(cases, events, { now: STALLED_NOW, thresholdMinutes: 20 });
  assert.deepEqual(Object.keys(s).sort(), [
    'contextSwitches', 'focusBlocks', 'openCases', 'resolved',
    'stalled', 'subtasksInBlocks', 'thresholdMinutes',
  ]);
  for (const k of Object.keys(s)) assert.equal(typeof s[k], 'number');
});
