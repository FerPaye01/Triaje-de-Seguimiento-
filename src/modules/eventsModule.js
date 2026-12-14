const { ok, fail, parseJsonBody } = require('../http');

// Contrato (docs/api-contract.md, README): el FRONTEND solo emite context_switch.
// case_created y subtask_completed los emite el BACKEND de forma atomica con la escritura del
// caso. Aceptarlos por POST /events permitiria inflar el Indice de Enfoque con eventos falsos.
const FRONTEND_EVENT_TYPES = ['context_switch'];

// Prefijo de los eventId deterministas que genera el backend (evt-<caseId>-created,
// evt-<caseId>-<subtaskId>). Si un cliente ocupara uno, la transaccion del backend fallaria
// por la condicion attribute_not_exists y la subtarea nunca quedaria completada.
const RESERVED_EVENT_ID_PREFIX = 'evt-case-';

const MAX_ID_LENGTH = 128;
const ISO_UTC_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

// Tolerancia de reloj del cliente hacia el futuro.
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

// Valida formato Y que la fecha exista de verdad (rechaza 2026-13-45T99:99:99Z).
function isValidIsoUtc(value) {
  if (typeof value !== 'string' || !ISO_UTC_REGEX.test(value)) return false;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return false;
  // Date.parse normaliza fechas como 2026-02-30 -> 2026-03-02; comparar la parte de fecha.
  return new Date(ms).toISOString().slice(0, 19) === value.slice(0, 19);
}

async function ingest(event, store, ctx) {
  try {
    const parsed = parseJsonBody(event);
    if (!parsed.ok) {
      return fail(400, 'VALIDATION_ERROR', parsed.error);
    }
    const body = parsed.value;
    const { eventId, eventType, userId, caseId, sessionId, occurredAt } = body;

    // Obligatorios presentes
    if (!eventId || !eventType || !userId || !occurredAt) {
      return fail(400, 'VALIDATION_ERROR', 'eventId, eventType, userId, and occurredAt are required');
    }

    // Tipos: un eventId no-string se persistia y luego rompia GET /analytics (500 permanente).
    if (!isNonEmptyString(eventId) || eventId.length > MAX_ID_LENGTH) {
      return fail(400, 'VALIDATION_ERROR', `eventId must be a non-empty string (max ${MAX_ID_LENGTH})`, 'eventId');
    }
    if (eventId.startsWith(RESERVED_EVENT_ID_PREFIX)) {
      return fail(400, 'VALIDATION_ERROR', 'eventId uses a reserved prefix', 'eventId');
    }

    // Validar que el userId sea el demo user
    if (userId !== ctx.demoUserId) {
      return fail(400, 'VALIDATION_ERROR', 'invalid userId', 'userId');
    }

    // Validar tipos de evento aceptados desde el cliente
    if (!FRONTEND_EVENT_TYPES.includes(eventType)) {
      return fail(
        400,
        'VALIDATION_ERROR',
        `eventType must be one of: ${FRONTEND_EVENT_TYPES.join(', ')} (other types are emitted by the backend)`,
        'eventType'
      );
    }

    // caseId obligatorio y string
    if (!isNonEmptyString(caseId) || caseId.length > MAX_ID_LENGTH) {
      return fail(400, 'VALIDATION_ERROR', `caseId is required for ${eventType}`, 'caseId');
    }

    // Timestamp ISO 8601 UTC y fecha real
    if (!isValidIsoUtc(occurredAt)) {
      return fail(400, 'VALIDATION_ERROR', 'occurredAt must be a valid ISO 8601 UTC date (e.g., 2026-12-13T20:15:30Z)', 'occurredAt');
    }
    const nowMs = ctx.now != null ? ctx.now : Date.now();
    if (Date.parse(occurredAt) > nowMs + MAX_FUTURE_SKEW_MS) {
      return fail(400, 'VALIDATION_ERROR', 'occurredAt cannot be in the future', 'occurredAt');
    }

    if (sessionId !== undefined && sessionId !== null && typeof sessionId !== 'string') {
      return fail(400, 'VALIDATION_ERROR', 'sessionId must be a string', 'sessionId');
    }

    // El caso debe existir
    const existingCase = await store.getCase(userId, caseId);
    if (!existingCase) {
      return fail(404, 'NOT_FOUND', 'case not found');
    }

    // Persistir evento (idempotente por eventId)
    const eventItem = {
      eventId,
      eventType,
      userId,
      caseId,
      sessionId: sessionId ?? null,
      occurredAt,
    };

    const result = await store.putEvent(eventItem);

    return ok({
      accepted: true,
      duplicate: result.duplicate,
    });
  } catch (err) {
    console.error('eventsModule.ingest error:', err);
    if (err instanceof SyntaxError) {
      return fail(400, 'VALIDATION_ERROR', 'invalid JSON body');
    }
    return fail(500, 'INTERNAL_ERROR', 'failed to ingest event');
  }
}

module.exports = { ingest, isValidIsoUtc };
