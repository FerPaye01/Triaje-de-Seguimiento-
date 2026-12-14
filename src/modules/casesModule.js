const crypto = require('node:crypto');
const { ok, fail, conflict, parseJsonBody, failParse, readCaseId } = require('../http');
const { LIMITS, isValidId, isValidIdempotencyKey, isValidSessionId, getHeader } = require('../validation');
const { ConflictError } = require('../errors');
const { requestNowIso } = require('../clock');

const VALID_STATUSES = ['open', 'resolved'];

function newRandomCaseId() {
  return `case-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
}

// caseId determinista a partir de la clave de idempotencia: una repeticion de la misma solicitud
// apunta al mismo item, de modo que la condicion attribute_not_exists(SK) de DynamoDB impide el
// duplicado aunque la primera respuesta se haya perdido.
function caseIdFromIdempotencyKey(userId, key) {
  const digest = crypto.createHash('sha256').update(`${userId}:${key}`).digest('hex');
  return `case-${digest.slice(0, 32)}`;
}

// Cabecera opcional `x-session-id` (metadato del evento). Un valor con formato invalido o demasiado
// largo no rechaza la operacion de negocio: se guarda null para no persistir datos no validados.
function sessionIdFromHeader(event) {
  const value = getHeader(event, 'x-session-id');
  return isValidSessionId(value) ? value : null;
}

function conflictResponse(err) {
  return conflict(err.message);
}

async function create(event, store, ctx) {
  try {
    const parsed = parseJsonBody(event);
    if (!parsed.ok) {
      return failParse(parsed);
    }

    const rawNote = parsed.value.note;
    if (rawNote !== undefined && rawNote !== null && typeof rawNote !== 'string') {
      return fail(400, 'VALIDATION_ERROR', 'note must be a string', 'note');
    }
    const note = (rawNote || '').trim();
    if (!note) {
      return fail(400, 'VALIDATION_ERROR', 'note is required', 'note');
    }
    if (note.length > LIMITS.NOTE_MAX_CHARS) {
      return fail(400, 'VALIDATION_ERROR', `note exceeds ${LIMITS.NOTE_MAX_CHARS} characters`, 'note');
    }

    const idempotencyKey = getHeader(event, 'idempotency-key');
    if (idempotencyKey !== undefined && !isValidIdempotencyKey(idempotencyKey)) {
      return fail(
        400,
        'VALIDATION_ERROR',
        `Idempotency-Key must be ${LIMITS.IDEMPOTENCY_KEY_MIN_CHARS}-${LIMITS.IDEMPOTENCY_KEY_MAX_CHARS} characters [A-Za-z0-9_.:-]`,
        'Idempotency-Key'
      );
    }

    const userId = ctx.demoUserId;
    const caseId = idempotencyKey ? caseIdFromIdempotencyKey(userId, idempotencyKey) : newRandomCaseId();
    const now = requestNowIso(ctx);

    const caseItem = {
      caseId,
      userId,
      note,
      status: 'open',
      priority: null,
      subtasks: [],
      triageResult: null,
      createdAt: now,
      updatedAt: now,
    };

    // Persistir el Case y emitir case_created de forma ATOMICA (todo-o-nada): un caso nunca
    // queda sin su evento de creacion. eventId determinista -> idempotente.
    const eventItem = {
      eventId: `evt-${caseId}-created`,
      eventType: 'case_created',
      userId,
      caseId,
      occurredAt: now,
      sessionId: sessionIdFromHeader(event),
    };

    const result = await store.createCaseWithEventAtomic(caseItem, eventItem);

    if (!result.created) {
      // El Case ya existe: solo es una repeticion valida si la clave coincide con el mismo contenido.
      if (!idempotencyKey || result.caseItem.note !== note) {
        return fail(409, 'CONFLICT', 'Idempotency-Key was already used with a different request', 'Idempotency-Key');
      }
      return ok(result.caseItem, 201, { 'idempotent-replayed': 'true' });
    }

    return ok(result.caseItem, 201);
  } catch (err) {
    if (err instanceof ConflictError) return conflictResponse(err);
    console.error('casesModule.create error:', err);
    return fail(500, 'INTERNAL_ERROR', 'failed to create case');
  }
}

async function list(event, store, ctx) {
  try {
    const cases = await store.queryCases(ctx.demoUserId);
    const summary = cases.map(c => ({
      caseId: c.caseId,
      status: c.status,
      priority: c.priority,
      note: c.note,
      updatedAt: c.updatedAt,
    }));
    return ok(summary);
  } catch (err) {
    console.error('casesModule.list error:', err);
    return fail(500, 'INTERNAL_ERROR', 'failed to list cases');
  }
}

async function get(event, store, ctx) {
  try {
    const id = readCaseId(event);
    if (!id.ok) return id.response;

    const caseItem = await store.getCase(ctx.demoUserId, id.caseId);
    if (!caseItem) {
      return fail(404, 'NOT_FOUND', 'case not found');
    }

    return ok(caseItem);
  } catch (err) {
    console.error('casesModule.get error:', err);
    return fail(500, 'INTERNAL_ERROR', 'failed to get case');
  }
}

/**
 * Valida el body del PATCH. Acepta `status`, `{ subtaskId, done: true }` o ambos juntos.
 * Resultado: `{ ok: true, status?, subtaskId? }` o `{ ok: false, response }`.
 */
function parseUpdateBody(body) {
  const { status, subtaskId, done } = body;

  if (status !== undefined && !VALID_STATUSES.includes(status)) {
    return { ok: false, response: fail(400, 'VALIDATION_ERROR', `status must be one of: ${VALID_STATUSES.join(', ')}`, 'status') };
  }
  if (subtaskId !== undefined) {
    if (!isValidId(subtaskId)) {
      return { ok: false, response: fail(400, 'VALIDATION_ERROR', 'subtaskId has an invalid format', 'subtaskId') };
    }
    if (done !== true) {
      return { ok: false, response: fail(400, 'VALIDATION_ERROR', 'done must be true: subtasks can only be marked as completed', 'done') };
    }
  } else if (done !== undefined) {
    return { ok: false, response: fail(400, 'VALIDATION_ERROR', 'subtaskId is required when done is sent', 'subtaskId') };
  }
  if (status === undefined && subtaskId === undefined) {
    return { ok: false, response: fail(400, 'VALIDATION_ERROR', 'nothing to update') };
  }
  return { ok: true, status, subtaskId };
}

async function update(event, store, ctx) {
  try {
    const id = readCaseId(event);
    if (!id.ok) return id.response;
    const { caseId } = id;

    const parsed = parseJsonBody(event);
    if (!parsed.ok) {
      return failParse(parsed);
    }
    const body = parseUpdateBody(parsed.value);
    if (!body.ok) return body.response;
    const { status, subtaskId } = body;

    const now = requestNowIso(ctx);

    if (subtaskId !== undefined) {
      const eventItem = {
        // eventId determinista: repetir el PATCH no crea un segundo evento.
        eventId: `evt-${caseId}-${subtaskId}`,
        eventType: 'subtask_completed',
        userId: ctx.demoUserId,
        caseId,
        occurredAt: now,
        sessionId: sessionIdFromHeader(event),
      };

      // status (si viene) se aplica en la MISMA transaccion que la subtarea.
      const result = await store.completeSubtaskAtomic(
        ctx.demoUserId,
        caseId,
        subtaskId,
        eventItem,
        now,
        status !== undefined ? { status } : {}
      );

      if (!result.found) {
        return fail(404, 'NOT_FOUND', 'case not found');
      }
      if (!result.subtaskFound) {
        return fail(404, 'NOT_FOUND', 'subtask not found');
      }

      // Repeticion idempotente: la subtarea ya estaba completada. Si ademas se pidio un status
      // distinto, se aplica (cambiar status es idempotente y no emite evento).
      if (result.duplicate && status !== undefined && result.caseItem.status !== status) {
        const updated = await store.updateCase(ctx.demoUserId, caseId, { status, updatedAt: now });
        if (!updated) return fail(404, 'NOT_FOUND', 'case not found');
        return ok(updated);
      }
      return ok(result.caseItem);
    }

    const updatedCase = await store.updateCase(ctx.demoUserId, caseId, { status, updatedAt: now });
    if (!updatedCase) {
      return fail(404, 'NOT_FOUND', 'case not found');
    }
    return ok(updatedCase);
  } catch (err) {
    if (err instanceof ConflictError) return conflictResponse(err);
    console.error('casesModule.update error:', err);
    return fail(500, 'INTERNAL_ERROR', 'failed to update case');
  }
}

module.exports = { create, list, get, update, caseIdFromIdempotencyKey };
