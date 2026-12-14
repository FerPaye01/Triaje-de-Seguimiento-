'use strict';

const crypto = require('node:crypto');
const { ok, fail, conflict, parseJsonBody, failParse, readCaseId } = require('../http');
const { isValidSessionId } = require('../validation');
const { ConflictError } = require('../errors');
const { requestNowIso } = require('../clock');

/**
 * POST /cases/{caseId}/focus — el cliente informa que el usuario abrio un caso.
 *
 * El backend es el unico que escribe context_switch: lo registra solo cuando el caso enfocado es
 * distinto del caso activo guardado para el usuario. Re-enfocar el caso activo (reintento, otra
 * pestana, recarga de pagina) responde 200 con `switched: false` y no escribe nada, por lo que la
 * operacion es idempotente sin clave de idempotencia. occurredAt y eventId los genera el servidor.
 *
 * Body opcional: `{ "sessionId": "sess-..." }` (se guarda en el evento como metadato).
 * Respuesta 200: `{ data: { activeCaseId, activeSince, switched } }`.
 */
async function focus(event, store, ctx) {
  try {
    const id = readCaseId(event);
    if (!id.ok) return id.response;

    const parsed = parseJsonBody(event);
    if (!parsed.ok) return failParse(parsed);

    const { sessionId } = parsed.value;
    if (sessionId !== undefined && sessionId !== null && !isValidSessionId(sessionId)) {
      return fail(400, 'VALIDATION_ERROR', 'sessionId has an invalid format', 'sessionId');
    }

    const result = await store.focusCaseAtomic(ctx.demoUserId, id.caseId, {
      now: requestNowIso(ctx),
      eventId: `evt-switch-${crypto.randomUUID()}`,
      sessionId: sessionId || null,
    });

    if (!result.found) {
      return fail(404, 'NOT_FOUND', 'case not found');
    }

    return ok({
      activeCaseId: result.state.activeCaseId,
      activeSince: result.state.activeSince,
      switched: result.switched,
    });
  } catch (err) {
    if (err instanceof ConflictError) return conflict(err.message);
    console.error('focusModule.focus error:', err);
    return fail(500, 'INTERNAL_ERROR', 'failed to register case focus');
  }
}

module.exports = { focus };
