const { ok, fail, parseJsonBody } = require('../http');

async function create(event, store, ctx) {
  try {
    const parsed = parseJsonBody(event);
    if (!parsed.ok) {
      return fail(400, 'VALIDATION_ERROR', parsed.error);
    }
    const note = (parsed.value.note || '').trim();

    if (!note) {
      return fail(400, 'VALIDATION_ERROR', 'note is required', 'note');
    }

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
    // Enviarlos evita un GET /cases/{id} por caso al cargar la lista (N+1), que con el
    // throttling del stage (burst 10) produce 429 con ~10 casos.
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

    // Verificar que el caso existe
    const existingCase = await store.getCase(ctx.demoUserId, caseId);
    if (!existingCase) {
      return fail(404, 'NOT_FOUND', 'case not found');
    }

    const updates = {};
    const now = new Date().toISOString();

    if (status && ['open', 'resolved'].includes(status)) {
      updates.status = status;
      updates.updatedAt = now;
    }

    // Procesar subtarea si se especifica
    if (subtaskId !== undefined && done === true) {
      // Determinar eventId determinista para idempotencia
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
        return fail(404, 'NOT_FOUND', 'subtask not found');
      }

      // Si fue duplicado idempotente, usar el caso existente
      const updatedCase = result.caseItem || existingCase;
      return ok(updatedCase);
    }

    // Si solo hay updates de status (no subtask)
    if (Object.keys(updates).length > 0) {
      const updatedCase = await store.updateCase(ctx.demoUserId, caseId, updates);
      return ok(updatedCase || existingCase);
    }

    return fail(400, 'VALIDATION_ERROR', 'nothing to update');
  } catch (err) {
    console.error('casesModule.update error:', err);
    if (err.name === 'ConditionalCheckFailedException') {
      return fail(404, 'NOT_FOUND', 'case not found');
    }
    return fail(500, 'INTERNAL_ERROR', 'failed to update case');
  }
}

module.exports = { create, list, get, update };
