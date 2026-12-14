const { ok, fail, parseJsonBody } = require('../http');

// Limite de la nota operativa. Protege el item de DynamoDB (max 400 KB por item) y el costo
// de Bedrock (la nota completa se envia en el prompt de triaje).
const MAX_NOTE_LENGTH = 4000;

// Caracteres invisibles que no cuentan como contenido (zero-width, BOM, NBSP).
const INVISIBLE_CHARS = /[​-‍⁠﻿ ]/g;

const VALID_STATUSES = ['open', 'resolved'];

function normalizeNote(rawNote) {
  if (rawNote === undefined || rawNote === null) {
    return { ok: false, message: 'note is required' };
  }
  if (typeof rawNote !== 'string') {
    return { ok: false, message: 'note must be a string' };
  }
  const note = rawNote.replace(INVISIBLE_CHARS, ' ').trim();
  if (!note) {
    return { ok: false, message: 'note is required' };
  }
  if (note.length > MAX_NOTE_LENGTH) {
    return { ok: false, message: `note must be at most ${MAX_NOTE_LENGTH} characters` };
  }
  return { ok: true, value: note };
}

async function create(event, store, ctx) {
  try {
    const parsed = parseJsonBody(event);
    if (!parsed.ok) {
      return fail(400, 'VALIDATION_ERROR', parsed.error);
    }

    const noteResult = normalizeNote(parsed.value.note);
    if (!noteResult.ok) {
      return fail(400, 'VALIDATION_ERROR', noteResult.message, 'note');
    }
    const note = noteResult.value;

    const caseId = `case-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const now = new Date().toISOString();
    const userId = ctx.demoUserId;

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
    const eventId = `evt-${caseId}-created`;
    const eventItem = {
      eventId,
      eventType: 'case_created',
      userId,
      caseId,
      occurredAt: now,
      sessionId: event?.headers?.['x-session-id'] || null,
    };

    await store.createCaseWithEventAtomic(caseItem, eventItem);

    return ok(caseItem, 201);
  } catch (err) {
    console.error('casesModule.create error:', err);
    return fail(500, 'INTERNAL_ERROR', 'failed to create case');
  }
}

async function list(event, store, ctx) {
  try {
    const cases = await store.queryCases(ctx.demoUserId);
    // subtasksCount / subtasksDoneCount ya estan tipados en el frontend (CaseSummary).
    // Enviarlos aqui evita que el frontend haga un GET /cases/{id} por cada caso al cargar
    // la lista (N+1), que con el throttling del stage (burst 10) produce 429 con >9 casos.
    const summary = cases.map((c) => {
      const subtasks = Array.isArray(c.subtasks) ? c.subtasks : [];
      return {
        caseId: c.caseId,
        status: c.status,
        priority: c.priority,
        note: c.note,
        updatedAt: c.updatedAt,
        subtasksCount: subtasks.length,
        subtasksDoneCount: subtasks.filter((s) => s && s.done === true).length,
      };
    });
    return ok(summary);
  } catch (err) {
    console.error('casesModule.list error:', err);
    return fail(500, 'INTERNAL_ERROR', 'failed to list cases');
  }
}

async function get(event, store, ctx) {
  try {
    const caseId = event?.pathParameters?.caseId;
    if (!caseId) {
      return fail(400, 'VALIDATION_ERROR', 'caseId is required');
    }

    const caseItem = await store.getCase(ctx.demoUserId, caseId);
    if (!caseItem) {
      return fail(404, 'NOT_FOUND', 'case not found');
    }

    return ok(caseItem);
  } catch (err) {
    console.error('casesModule.get error:', err);
    return fail(500, 'INTERNAL_ERROR', 'failed to get case');
  }
}

async function update(event, store, ctx) {
  try {
    const caseId = event?.pathParameters?.caseId;
    if (!caseId) {
      return fail(400, 'VALIDATION_ERROR', 'caseId is required');
    }

    const parsed = parseJsonBody(event);
    if (!parsed.ok) {
      return fail(400, 'VALIDATION_ERROR', parsed.error);
    }
    const { status, subtaskId, done } = parsed.value;

    // --- Validacion explicita (antes se ignoraban valores invalidos en silencio) ---
    if (status !== undefined && !VALID_STATUSES.includes(status)) {
      return fail(400, 'VALIDATION_ERROR', `status must be one of: ${VALID_STATUSES.join(', ')}`, 'status');
    }
    if (subtaskId !== undefined) {
      if (typeof subtaskId !== 'string' || !subtaskId.trim()) {
        return fail(400, 'VALIDATION_ERROR', 'subtaskId must be a non-empty string', 'subtaskId');
      }
      if (done !== true) {
        // El MVP solo soporta completar subtareas (Req 3.2); desmarcar no esta en el contrato.
        return fail(400, 'VALIDATION_ERROR', 'only done: true is supported', 'done');
      }
    }
    if (status === undefined && subtaskId === undefined) {
      return fail(400, 'VALIDATION_ERROR', 'nothing to update');
    }

    // Verificar que el caso existe
    const existingCase = await store.getCase(ctx.demoUserId, caseId);
    if (!existingCase) {
      return fail(404, 'NOT_FOUND', 'case not found');
    }

    const now = new Date().toISOString();
    let currentCase = existingCase;

    // 1) Subtarea (si viene). Atomica con su evento subtask_completed.
    if (subtaskId !== undefined) {
      const eventId = `evt-${caseId}-${subtaskId}`;
      const eventItem = {
        eventId,
        eventType: 'subtask_completed',
        userId: ctx.demoUserId,
        caseId,
        occurredAt: now,
        sessionId: event?.headers?.['x-session-id'] || null,
      };

      const result = await store.completeSubtaskAtomic(
        ctx.demoUserId,
        caseId,
        subtaskId,
        eventItem,
        now
      );

      if (!result.found) {
        return fail(404, 'NOT_FOUND', 'case not found');
      }
      if (!result.subtaskFound) {
        return fail(404, 'NOT_FOUND', 'subtask not found', 'subtaskId');
      }

      currentCase = result.caseItem || (await store.getCase(ctx.demoUserId, caseId)) || existingCase;
    }

    // 2) Status (si viene). Antes se descartaba cuando venia junto con subtaskId.
    if (status !== undefined && status !== currentCase.status) {
      const updatedCase = await store.updateCase(ctx.demoUserId, caseId, {
        status,
        updatedAt: now,
      });
      currentCase = updatedCase || { ...currentCase, status, updatedAt: now };
    }

    return ok(currentCase);
  } catch (err) {
    console.error('casesModule.update error:', err);
    if (err.name === 'ConditionalCheckFailedException') {
      return fail(404, 'NOT_FOUND', 'case not found');
    }
    return fail(500, 'INTERNAL_ERROR', 'failed to update case');
  }
}

module.exports = { create, list, get, update, MAX_NOTE_LENGTH };
