// analyticsHandler.js
// Persona 3 (P3) — GET /analytics handler (task 5.3).
// Thin layer: reads cases + events from the INJECTED store and delegates ALL math to
// analyticsModule (buildAnalyticsIndicators / buildNumericSummary). No formulas are duplicated here.
//
// Storage is injected (store) exactly like eventsModule, so the fakeStore can be swapped for
// P1's real store without touching this file. No router/route registration here (that is P1).
//
// Contracts: Analytics_Indicators and Numeric_Summary (docs/data-contracts.md, Req 12).
// Error envelope: { error: { code, message } } (Req 11).
'use strict';

const analytics = require('./analyticsModule');

const DEMO_USER_ID = 'demo-user-001';

/**
 * Build the options object consumed by analyticsModule from the handler context.
 * ctx may carry: now, STALLED_THRESHOLD_MINUTES, DISPLAY_TIMEZONE (injected by P1 later).
 * Defaults inside analyticsModule apply when these are absent (threshold 20, America/Bogota).
 */
function optsFromCtx(ctx = {}) {
  const opts = {};
  if (ctx.now != null) opts.now = ctx.now;
  if (ctx.thresholdMinutes != null) opts.thresholdMinutes = ctx.thresholdMinutes;
  else if (ctx.STALLED_THRESHOLD_MINUTES != null) opts.thresholdMinutes = Number(ctx.STALLED_THRESHOLD_MINUTES);
  if (ctx.displayTimezone != null) opts.displayTimezone = ctx.displayTimezone;
  else if (ctx.DISPLAY_TIMEZONE != null) opts.displayTimezone = ctx.DISPLAY_TIMEZONE;
  return opts;
}

/**
 * GET /analytics handler.
 * @param {object} _event   - HTTP event (unused for GET /analytics; demo userId is fixed)
 * @param {import('../store/storeInterface').Store} store - injected store
 * @param {object} [ctx]    - optional config: { now, thresholdMinutes|STALLED_THRESHOLD_MINUTES, displayTimezone|DISPLAY_TIMEZONE, userId }
 * @returns {Promise<{statusCode:number, body:object}>} { data: Analytics_Indicators } or { error }
 *
 * On any store failure, responds 500 INTERNAL_ERROR with the {error} envelope (does not leak details).
 */
async function getAnalytics(_event, store, ctx = {}) {
  const userId = ctx.userId || DEMO_USER_ID;
  const opts = optsFromCtx(ctx);

  let cases;
  let events;
  try {
    // Reads are independent; run them together.
    [cases, events] = await Promise.all([
      store.queryCases(userId),
      store.queryEvents(userId),
    ]);
  } catch (err) {
    return {
      statusCode: 500,
      body: { error: { code: 'INTERNAL_ERROR', message: 'failed to read analytics data' } },
    };
  }

  const indicators = analytics.buildAnalyticsIndicators(cases, events, opts);
  return { statusCode: 200, body: { data: indicators } };
}

/**
 * Helper for P2: produce the Numeric_Summary (numbers only) consumed by recommendationModule.
 * Same store + ctx contract. Kept here so P2 can obtain the summary via a stable P3 entry point
 * instead of reaching into analyticsModule directly.
 * @returns {Promise<{statusCode:number, body:object}>} { data: Numeric_Summary } or { error }
 */
async function getNumericSummary(_event, store, ctx = {}) {
  const userId = ctx.userId || DEMO_USER_ID;
  const opts = optsFromCtx(ctx);

  let cases;
  let events;
  try {
    [cases, events] = await Promise.all([
      store.queryCases(userId),
      store.queryEvents(userId),
    ]);
  } catch (err) {
    return {
      statusCode: 500,
      body: { error: { code: 'INTERNAL_ERROR', message: 'failed to read analytics data' } },
    };
  }

  const summary = analytics.buildNumericSummary(cases, events, opts);
  return { statusCode: 200, body: { data: summary } };
}

module.exports = {
  DEMO_USER_ID,
  optsFromCtx,
  getAnalytics,
  getNumericSummary,
};
