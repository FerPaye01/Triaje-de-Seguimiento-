const { ok, fail, parseJsonBody } = require('../http');

async function ingest(event, store, ctx) {
  try {
    const parsed = parseJsonBody(event);
    if (!parsed.ok) {
      return fail(400, 'VALIDATION_ERROR', parsed.error);
    }
    const body = parsed.value;
    const { eventId, eventType, userId, caseId, sessionId, occurredAt } = body;

    // Validaciones básicas
    // Contrato (tarea 4.1 / Req 10): campo faltante => 400 indicando cual en `field`.
    const missing = ['eventId', 'eventType', 'userId', 'occurredAt'].find((f) => !body[f]);
    if (missing) {
      return fail(400, 'VALIDATION_ERROR', 'eventId, eventType, userId, and occurredAt are required', missing);
    }

    // Validar que el userId sea el demo user
    if (userId !== ctx.demoUserId) {
      return fail(400, 'VALIDATION_ERROR', 'invalid userId');
    }

    // Validar tipos de evento aceptados
    const validTypes = ['case_created', 'context_switch', 'subtask_completed'];
    if (!validTypes.includes(eventType)) {
      return fail(400, 'VALIDATION_ERROR', `eventType must be one of: ${validTypes.join(', ')}`);
    }

    // Validar caseId para los tipos que lo requieren
    if (['case_created', 'context_switch', 'subtask_completed'].includes(eventType) && !caseId) {
      return fail(400, 'VALIDATION_ERROR', `caseId is required for ${eventType}`, 'caseId');
    }

    // Validar formato de timestamp ISO 8601
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(occurredAt)) {
      return fail(400, 'VALIDATION_ERROR', 'occurredAt must be ISO 8601 UTC format (e.g., 2026-12-13T20:15:30Z)', 'occurredAt');
    }

    // Verificar que el caso existe si es un evento de caso
    if (caseId) {
      const existingCase = await store.getCase(userId, caseId);
      if (!existingCase && eventType !== 'case_created') {
        return fail(404, 'NOT_FOUND', 'case not found');
      }
    }

    // Persistir evento (idempotente por eventId)
    const eventItem = {
      eventId,
      eventType,
      userId,
      caseId,
      sessionId,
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

module.exports = { ingest };
