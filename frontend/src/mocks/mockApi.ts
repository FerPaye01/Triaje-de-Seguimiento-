import {
  DEMO_USER_ID,
  DISPLAY_TIMEZONE,
  STALLED_THRESHOLD_MINUTES,
} from '../config/config';
import type {
  ActivityEvent,
  AnalyticsIndicators,
  CaseItem,
  CasePriority,
  CaseStatus,
  CaseSummary,
  FocusResult,
  NumericSummary,
  RecommendationsResponse,
  TriageResult,
} from '../types/triaje';
import {
  computeAnalyticsIndicators,
  deriveNumericSummary,
} from '../utils/analytics';
import { nowUtcIso } from '../utils/time';
import { createInitialMockSeed } from './mockData';

function clone<T>(obj: T): T {
  return JSON.parse(JSON.stringify(obj)) as T;
}

// Caso activo inicial: el del context_switch mas reciente del seed.
function focusFromSeed(
  seedEvents: ActivityEvent[]
): { activeCaseId: string; activeSince: string } | null {
  const last = seedEvents
    .filter((ev) => ev.eventType === 'context_switch')
    .sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt))
    .pop();
  return last ? { activeCaseId: last.caseId, activeSince: last.occurredAt } : null;
}

const PRIORITY_SPANISH_LABEL: Record<CasePriority, string> = {
  High: 'alta',
  Medium: 'media',
  Low: 'baja',
};

function generateMockTriageFromNote(note: string): TriageResult {
  const lower = String(note || '').toLowerCase();
  let priority: CasePriority = 'Medium';
  if (
    lower.includes('cobro') ||
    lower.includes('duplicad') ||
    lower.includes('caíd') ||
    lower.includes('urgente') ||
    lower.includes('bloque') ||
    lower.includes('error 500') ||
    lower.includes('fraude')
  ) {
    priority = 'High';
  } else if (
    lower.includes('consulta') ||
    lower.includes('ampliación') ||
    lower.includes('cambio de correo') ||
    lower.includes('actualizar')
  ) {
    priority = 'Low';
  }

  const subtasks = [
    {
      id: 'st-1',
      text: 'Validar antecedentes y alcance del caso en el registro operativo',
      done: false,
    },
    {
      id: 'st-2',
      text: 'Ejecutar verificación técnica o administrativa correspondiente',
      done: false,
    },
    {
      id: 'st-3',
      text: 'Confirmar resolución y enviar actualización al cliente',
      done: false,
    },
  ];

  const trimmedNote = String(note || '').trim();
  const excerpt = trimmedNote.length > 90 ? `${trimmedNote.slice(0, 87)}...` : trimmedNote;

  return {
    priority,
    subtasks,
    customerUpdateDraft: `Hola, hemos registrado tu solicitud ("${excerpt}") con prioridad ${PRIORITY_SPANISH_LABEL[priority]}. Nuestro equipo operativo ya está atendiendo los pasos necesarios y te informará cualquier novedad.`,
  };
}

function buildMockRecommendations(summary: NumericSummary): string[] {
  const rec1 =
    summary.stalled > 0
      ? `Atiende primero los ${summary.stalled} casos estancados (más de ${summary.thresholdMinutes} min sin movimiento) antes de abrir nuevas tareas.`
      : 'Mantén el ritmo actual: no tienes casos estancados por encima del umbral configurado.';

  const rec2 =
    summary.contextSwitches > 0
      ? `Agrupa la atención por lotes para reducir los ${summary.contextSwitches} episodios de dispersión entre casos en ventanas de 20 minutos.`
      : 'Buen control de cambios de contexto: continúa evitando saltos frecuentes entre más de 3 casos distintos.';

  const rec3 =
    summary.focusBlocks > 0
      ? `Refuerza los bloques de trabajo continuo (llevas ${summary.focusBlocks} bloque(s) con ${summary.subtasksInBlocks} subtareas completadas en secuencia) cerrando subtareas de un mismo caso antes de cambiar.`
      : 'Completa al menos 2 subtareas consecutivas dentro del mismo caso antes de cambiar de contexto para consolidar bloques de enfoque.';

  return [rec1, rec2, rec3];
}

export interface ApiEnvelope<T> {
  status: number;
  body:
    | { data: T }
    | { error: { code: string; message: string; field?: string } };
}

export function createMockApiStore(options: { nowFn?: () => number } = {}) {
  const nowFn = options.nowFn || (() => Date.now());
  const seed = createInitialMockSeed(nowFn());
  let cases: CaseItem[] = clone(seed.cases);
  let events: ActivityEvent[] = clone(seed.events);
  let caseCounter = 100;
  // Idempotency-Key -> caseId, igual que el backend (repetir la creacion devuelve el mismo caso).
  let idempotencyIndex = new Map<string, string>();
  // Caso activo del usuario (equivale al item STATE#focus del backend).
  let focus: { activeCaseId: string; activeSince: string } | null = focusFromSeed(events);
  let switchCounter = 0;

  return {
    getEventsLog(): ActivityEvent[] {
      return clone(events);
    },

    getFocusState(): { activeCaseId: string; activeSince: string } | null {
      return focus ? { ...focus } : null;
    },

    reset(): void {
      const fresh = createInitialMockSeed(nowFn());
      cases = clone(fresh.cases);
      events = clone(fresh.events);
      caseCounter = 100;
      idempotencyIndex = new Map();
      focus = focusFromSeed(events);
      switchCounter = 0;
    },

    async createCase(payload: { note?: string; idempotencyKey?: string }): Promise<ApiEnvelope<CaseItem>> {
      const note = typeof payload?.note === 'string' ? payload.note.trim() : '';
      if (!note) {
        return {
          status: 400,
          body: {
            error: {
              code: 'VALIDATION_ERROR',
              message: 'La nota operativa es obligatoria.',
              field: 'note',
            },
          },
        };
      }

      const key = payload?.idempotencyKey;
      if (key && idempotencyIndex.has(key)) {
        const existing = cases.find((c) => c.caseId === idempotencyIndex.get(key));
        if (existing && existing.note === note) {
          return { status: 201, body: { data: clone(existing) } };
        }
        return {
          status: 409,
          body: {
            error: {
              code: 'CONFLICT',
              message: 'Idempotency-Key was already used with a different request',
              field: 'Idempotency-Key',
            },
          },
        };
      }

      caseCounter += 1;
      const nowIso = nowUtcIso(nowFn());
      const caseId = `case-${caseCounter.toString(16)}`;
      if (key) idempotencyIndex.set(key, caseId);
      const newCase: CaseItem = {
        caseId,
        userId: DEMO_USER_ID,
        note,
        status: 'open',
        priority: null,
        subtasks: [],
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      cases.unshift(newCase);
      events.push({
        eventId: `evt-created-${caseId}`,
        eventType: 'case_created',
        userId: DEMO_USER_ID,
        caseId,
        occurredAt: nowIso,
      });
      // Igual que el backend: el caso creado pasa a ser el activo, sin context_switch.
      focus = { activeCaseId: caseId, activeSince: nowIso };

      return { status: 201, body: { data: clone(newCase) } };
    },

    async listCases(): Promise<ApiEnvelope<CaseSummary[]>> {
      const summaryList: CaseSummary[] = cases
        .slice()
        .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
        .map((c) => ({
          caseId: c.caseId,
          status: c.status,
          priority: c.priority,
          note: c.note,
          updatedAt: c.updatedAt,
        }));

      return { status: 200, body: { data: summaryList } };
    },

    async getCase(caseId: string): Promise<ApiEnvelope<CaseItem>> {
      const found = cases.find((c) => c.caseId === caseId);
      if (!found) {
        return {
          status: 404,
          body: {
            error: {
              code: 'NOT_FOUND',
              message: 'Caso no encontrado.',
            },
          },
        };
      }
      return { status: 200, body: { data: clone(found) } };
    },

    async triageCase(caseId: string): Promise<ApiEnvelope<TriageResult>> {
      const found = cases.find((c) => c.caseId === caseId);
      if (!found) {
        return {
          status: 404,
          body: {
            error: {
              code: 'NOT_FOUND',
              message: 'Caso no encontrado.',
            },
          },
        };
      }

      if (found.triageResult) {
        return { status: 200, body: { data: clone(found.triageResult) } };
      }

      const generated = generateMockTriageFromNote(found.note);
      found.triageResult = clone(generated);
      found.priority = generated.priority;
      found.subtasks = clone(generated.subtasks);
      found.updatedAt = nowUtcIso(nowFn());

      return { status: 200, body: { data: clone(generated) } };
    },

    async updateCase(
      caseId: string,
      payload: { status?: CaseStatus; subtaskId?: string; done?: boolean }
    ): Promise<ApiEnvelope<CaseItem>> {
      const found = cases.find((c) => c.caseId === caseId);
      if (!found) {
        return {
          status: 404,
          body: {
            error: {
              code: 'NOT_FOUND',
              message: 'Caso no encontrado.',
            },
          },
        };
      }

      const hasStatus = payload && typeof payload.status === 'string';
      const hasSubtask =
        payload && typeof payload.subtaskId === 'string' && typeof payload.done === 'boolean';

      if (!hasStatus && !hasSubtask) {
        return {
          status: 400,
          body: {
            error: {
              code: 'VALIDATION_ERROR',
              message: 'Se requiere un cambio de estado o de subtarea.',
            },
          },
        };
      }

      const nowIso = nowUtcIso(nowFn());

      // Igual que el backend: se valida TODO antes de aplicar nada, y status + subtarea se
      // aplican juntos (no queda un cambio a medias si la subtarea no es valida).
      if (hasStatus && payload.status !== 'resolved' && payload.status !== 'open') {
        return {
          status: 400,
          body: {
            error: {
              code: 'VALIDATION_ERROR',
              message: 'status must be one of: open, resolved',
              field: 'status',
            },
          },
        };
      }

      let target: CaseItem['subtasks'][number] | undefined;
      if (hasSubtask && payload.subtaskId) {
        if (payload.done !== true) {
          return {
            status: 400,
            body: {
              error: {
                code: 'VALIDATION_ERROR',
                message: 'Solo se permite marcar subtareas como completadas (done: true).',
                field: 'done',
              },
            },
          };
        }

        target = found.subtasks.find((st) => st.id === payload.subtaskId);
        if (!target) {
          return {
            status: 404,
            body: {
              error: {
                code: 'NOT_FOUND',
                message: 'Subtarea no encontrada.',
              },
            },
          };
        }
      }

      if (hasStatus && payload.status) {
        found.status = payload.status;
        found.updatedAt = nowIso;
      }

      if (target && !target.done) {
        target.done = true;
        if (found.triageResult && Array.isArray(found.triageResult.subtasks)) {
          const triageSubtask = found.triageResult.subtasks.find(
            (st) => st.id === payload.subtaskId
          );
          if (triageSubtask) {
            triageSubtask.done = true;
          }
        }
        found.updatedAt = nowIso;

        const deterministicEventId = `evt-subtask-${caseId}-${payload.subtaskId}`;
        const alreadyExists = events.some((ev) => ev.eventId === deterministicEventId);
        if (!alreadyExists) {
          events.push({
            eventId: deterministicEventId,
            eventType: 'subtask_completed',
            userId: DEMO_USER_ID,
            caseId,
            occurredAt: nowIso,
          });
        }
      }

      return { status: 200, body: { data: clone(found) } };
    },

    // Igual que POST /cases/{caseId}/focus del backend: context_switch solo si cambia el caso
    // activo, con hora del "servidor" (nowFn) estrictamente creciente.
    async focusCase(
      caseId: string,
      options: { sessionId?: string } = {}
    ): Promise<ApiEnvelope<FocusResult>> {
      if (focus && focus.activeCaseId === caseId) {
        return { status: 200, body: { data: { ...focus, switched: false } } };
      }
      if (!cases.some((c) => c.caseId === caseId)) {
        return {
          status: 404,
          body: { error: { code: 'NOT_FOUND', message: 'Caso no encontrado.' } },
        };
      }
      const prevMs = focus ? Date.parse(focus.activeSince) : NaN;
      const nowMs = nowFn();
      // Con milisegundos (como el backend) para que el +1 ms conserve el orden.
      const occurredAt = new Date(
        Number.isFinite(prevMs) && prevMs >= nowMs ? prevMs + 1 : nowMs
      ).toISOString();
      switchCounter += 1;
      events.push({
        eventId: `evt-switch-mock-${switchCounter}`,
        eventType: 'context_switch',
        userId: DEMO_USER_ID,
        caseId,
        sessionId: options.sessionId,
        occurredAt,
      });
      focus = { activeCaseId: caseId, activeSince: occurredAt };
      return { status: 200, body: { data: { ...focus, switched: true } } };
    },

    async getAnalytics(): Promise<ApiEnvelope<AnalyticsIndicators>> {
      const indicators = computeAnalyticsIndicators({
        cases,
        events,
        nowMs: nowFn(),
        thresholdMinutes: STALLED_THRESHOLD_MINUTES,
        displayTimezone: DISPLAY_TIMEZONE,
      });
      return { status: 200, body: { data: indicators } };
    },

    async generateRecommendations(): Promise<ApiEnvelope<RecommendationsResponse>> {
      const indicators = computeAnalyticsIndicators({
        cases,
        events,
        nowMs: nowFn(),
        thresholdMinutes: STALLED_THRESHOLD_MINUTES,
        displayTimezone: DISPLAY_TIMEZONE,
      });
      const summary = deriveNumericSummary(cases, indicators);
      const recommendations = buildMockRecommendations(summary);

      return {
        status: 200,
        body: {
          data: {
            recommendations,
            disclaimer: 'Sugerencias generadas por IA',
          },
        },
      };
    },
  };
}

export const defaultMockStore = createMockApiStore();
