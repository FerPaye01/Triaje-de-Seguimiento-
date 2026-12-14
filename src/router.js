const { ok, notFound, fail } = require('./http');
const casesModule = require('./modules/casesModule');
const eventsModule = require('./modules/eventsModule');
const analyticsModule = require('./modules/analyticsModule');
const triageModule = require('./modules/triageModule');
const recommendationModule = require('./modules/recommendationModule');

function normalizePath(event) {
  let rawPath = event?.rawPath || event?.path || '/';
  const stage = event?.requestContext?.stage;
  if (stage && stage !== '$default' && rawPath.startsWith(`/${stage}`)) {
    rawPath = rawPath.slice(stage.length + 1) || '/';
  }
  if (rawPath.length > 1 && rawPath.endsWith('/')) {
    rawPath = rawPath.slice(0, -1);
  }
  return rawPath;
}

function getMethod(event) {
  return (
    event?.requestContext?.http?.method ||
    event?.httpMethod ||
    'GET'
  ).toUpperCase();
}

function createRouter(modules = {}) {
  const resolved = {
    cases: modules.cases || casesModule,
    events: modules.events || eventsModule,
    analytics: modules.analytics || analyticsModule,
    triage: modules.triage || triageModule,
    recommendation: modules.recommendation || recommendationModule,
  };

  const routes = [
    {
      method: 'GET',
      regex: /^\/health$/,
      paramNames: [],
      handler: async () => ok({ ok: true }),
    },
    {
      method: 'POST',
      regex: /^\/cases$/,
      paramNames: [],
      handler: (event, store, ctx) => resolved.cases.create(event, store, ctx),
    },
    {
      method: 'GET',
      regex: /^\/cases$/,
      paramNames: [],
      handler: (event, store, ctx) => resolved.cases.list(event, store, ctx),
    },
    {
      method: 'GET',
      regex: /^\/cases\/([^/]+)$/,
      paramNames: ['caseId'],
      handler: (event, store, ctx) => resolved.cases.get(event, store, ctx),
    },
    {
      method: 'PATCH',
      regex: /^\/cases\/([^/]+)$/,
      paramNames: ['caseId'],
      handler: (event, store, ctx) => resolved.cases.update(event, store, ctx),
    },
    {
      method: 'POST',
      regex: /^\/cases\/([^/]+)\/triage$/,
      paramNames: ['caseId'],
      handler: (event, store, ctx) => resolved.triage.triage(event, store, ctx),
    },
    {
      method: 'POST',
      regex: /^\/events$/,
      paramNames: [],
      handler: (event, store, ctx) => resolved.events.ingest(event, store, ctx),
    },
    {
      method: 'GET',
      regex: /^\/analytics$/,
      paramNames: [],
      handler: (event, store, ctx) => resolved.analytics.compute(event, store, ctx),
    },
    {
      method: 'POST',
      regex: /^\/recommendations$/,
      paramNames: [],
      handler: (event, store, ctx) => resolved.recommendation.generate(event, store, ctx),
    },
  ];

  async function dispatch(event, store, ctx) {
    const method = getMethod(event);
    const path = normalizePath(event);

    if (method === 'OPTIONS') {
      return { statusCode: 204, headers: {}, body: '' };
    }

    for (const route of routes) {
      if (route.method !== method) continue;
      const match = path.match(route.regex);
      if (!match) continue;

      const pathParameters = { ...(event?.pathParameters || {}) };
      try {
        route.paramNames.forEach((name, idx) => {
          pathParameters[name] = decodeURIComponent(match[idx + 1]);
        });
      } catch {
        // Una secuencia % invalida (p.ej. /cases/%E0%A4%A) lanzaba URIError FUERA del try del
        // handler: la Lambda fallaba y API Gateway devolvia 500 sin la envoltura {error}.
        return fail(400, 'VALIDATION_ERROR', 'malformed path parameter');
      }

      const enrichedEvent = {
        ...event,
        pathParameters,
      };

      try {
        return await route.handler(enrichedEvent, store, ctx);
      } catch (err) {
        console.error('Unhandled route error', {
          method,
          path,
          errorName: err?.name,
          errorMessage: err?.message,
        });
        return fail(500, 'INTERNAL_ERROR', 'internal server error');
      }
    }

    return notFound('route not found');
  }

  return { dispatch };
}

module.exports = { createRouter, normalizePath, getMethod };
