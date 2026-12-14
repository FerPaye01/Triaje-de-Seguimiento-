import { API_BASE_URL, API_MODE, DEMO_USER_ID } from '../config/config';
import { type ApiEnvelope, createMockApiStore, defaultMockStore } from '../mocks/mockApi';
import type {
  AnalyticsIndicators,
  ApiMode,
  CaseItem,
  CaseSummary,
  ContextSwitchEvent,
  RecommendationsResponse,
  TriageResult,
} from '../types/triaje';
import { nowUtcIso } from '../utils/time';

export class ApiError extends Error {
  status: number;
  code: string;
  field: string | null;

  constructor({
    status = 500,
    code = 'API_ERROR',
    message = 'Error al procesar la solicitud.',
    field = null,
  }: {
    status?: number;
    code?: string;
    message?: string;
    field?: string | null;
  }) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.field = field;
  }
}

export interface ApiClient {
  readonly mode: ApiMode;
  getSessionId(): string;
  /**
   * Crea un caso. `idempotencyKey` se envia como cabecera `Idempotency-Key`: reintentar la MISMA
   * creacion con la misma clave devuelve el caso ya creado en lugar de duplicarlo.
   */
  createCase(note: string, options?: { idempotencyKey?: string }): Promise<CaseItem>;
  listCases(): Promise<CaseSummary[]>;
  getCase(caseId: string): Promise<CaseItem>;
  updateCase(
    caseId: string,
    payload: { status: 'resolved' } | { subtaskId: string; done: true }
  ): Promise<CaseItem>;
  triageCase(caseId: string): Promise<TriageResult>;
  emitContextSwitch(
    caseId: string,
    retryPayload?: { eventId?: string; occurredAt?: string } | string | null
  ): Promise<{ result: { accepted: boolean; duplicate: boolean }; event: ContextSwitchEvent }>;
  getAnalytics(): Promise<AnalyticsIndicators>;
  generateRecommendations(): Promise<RecommendationsResponse>;
}

export function generateIdempotentEventId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `evt-${crypto.randomUUID()}`;
  }
  const rand = Math.random().toString(16).slice(2, 10);
  return `evt-${Date.now().toString(16)}-${rand}`;
}

/** Clave para la cabecera Idempotency-Key (8-128 caracteres [A-Za-z0-9_.:-]). */
export function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `req-${crypto.randomUUID()}`;
  }
  return `req-${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 12)}`;
}

export function createSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `sess-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `sess-${Date.now().toString(36)}`;
}

function formatContractErrorMessage(
  status: number,
  code?: string,
  serverMessage?: string
): string {
  if (status === 429 || code === 'TOO_MANY_REQUESTS') {
    return 'Demasiadas solicitudes en este momento. Intenta nuevamente en unos segundos.';
  }
  if (status === 502 || code === 'AI_ERROR') {
    return serverMessage || 'El servicio de IA devolvió una respuesta inválida.';
  }
  if (status === 404 || code === 'NOT_FOUND') {
    return serverMessage || 'El recurso solicitado no existe.';
  }
  if (status === 400 || code === 'VALIDATION_ERROR') {
    return serverMessage || 'Los datos enviados no son válidos.';
  }
  return serverMessage || `Error HTTP ${status}`;
}

function unwrapEnvelope<T>(status: number, body: ApiEnvelope<T>['body'] | unknown): T {
  if (
    status >= 200 &&
    status < 300 &&
    body &&
    typeof body === 'object' &&
    'data' in body
  ) {
    return (body as { data: T }).data;
  }

  const errObj =
    body && typeof body === 'object' && 'error' in body
      ? (body as { error: { code?: string; message?: string; field?: string } }).error
      : { code: 'API_ERROR', message: `Error HTTP ${status}` };

  const code = errObj?.code || 'API_ERROR';
  throw new ApiError({
    status,
    code,
    message: formatContractErrorMessage(status, code, errObj?.message),
    field: errObj?.field || null,
  });
}

function validateRecommendationsPayload(payload: RecommendationsResponse): RecommendationsResponse {
  if (
    !payload ||
    !Array.isArray(payload.recommendations) ||
    payload.recommendations.length !== 3 ||
    payload.recommendations.some((item) => typeof item !== 'string' || !item.trim()) ||
    typeof payload.disclaimer !== 'string' ||
    !payload.disclaimer.trim()
  ) {
    throw new ApiError({
      status: 502,
      code: 'AI_ERROR',
      message: 'Las recomendaciones recibidas no cumplen el formato de 3 elementos del contrato.',
    });
  }
  return payload;
}

function resolveEventTiming(
  retryPayload: { eventId?: string; occurredAt?: string } | string | null | undefined,
  nowFn: () => number
): { eventId: string; occurredAt: string } {
  if (typeof retryPayload === 'string' && retryPayload.trim()) {
    return {
      eventId: retryPayload,
      occurredAt: nowUtcIso(nowFn()),
    };
  }
  if (retryPayload && typeof retryPayload === 'object') {
    return {
      eventId: retryPayload.eventId || generateIdempotentEventId(),
      occurredAt: retryPayload.occurredAt || nowUtcIso(nowFn()),
    };
  }
  return {
    eventId: generateIdempotentEventId(),
    occurredAt: nowUtcIso(nowFn()),
  };
}

export function createDemoClient(
  options: {
    mockStore?: ReturnType<typeof createMockApiStore>;
    nowFn?: () => number;
    sessionId?: string;
  } = {}
): ApiClient {
  const mockStore = options.mockStore || defaultMockStore;
  const nowFn = options.nowFn || (() => Date.now());
  const sessionId = options.sessionId || createSessionId();

  return {
    mode: 'mock',

    getSessionId(): string {
      return sessionId;
    },

    async createCase(note: string, options: { idempotencyKey?: string } = {}): Promise<CaseItem> {
      const res = await mockStore.createCase({ note, idempotencyKey: options.idempotencyKey });
      return unwrapEnvelope(res.status, res.body);
    },

    async listCases(): Promise<CaseSummary[]> {
      const res = await mockStore.listCases();
      return unwrapEnvelope(res.status, res.body);
    },

    async getCase(caseId: string): Promise<CaseItem> {
      const res = await mockStore.getCase(caseId);
      return unwrapEnvelope(res.status, res.body);
    },

    async updateCase(
      caseId: string,
      payload: { status: 'resolved' } | { subtaskId: string; done: true }
    ): Promise<CaseItem> {
      const res = await mockStore.updateCase(caseId, payload);
      return unwrapEnvelope(res.status, res.body);
    },

    async triageCase(caseId: string): Promise<TriageResult> {
      const res = await mockStore.triageCase(caseId);
      return unwrapEnvelope(res.status, res.body);
    },

    async emitContextSwitch(
      caseId: string,
      retryPayload: { eventId?: string; occurredAt?: string } | string | null = null
    ): Promise<{ result: { accepted: boolean; duplicate: boolean }; event: ContextSwitchEvent }> {
      const { eventId, occurredAt } = resolveEventTiming(retryPayload, nowFn);
      const eventPayload: ContextSwitchEvent = {
        eventId,
        eventType: 'context_switch',
        userId: DEMO_USER_ID,
        caseId,
        sessionId,
        occurredAt,
      };
      const res = await mockStore.ingestEvent(eventPayload);
      return {
        result: unwrapEnvelope(res.status, res.body),
        event: eventPayload,
      };
    },

    async getAnalytics(): Promise<AnalyticsIndicators> {
      const res = await mockStore.getAnalytics();
      return unwrapEnvelope(res.status, res.body);
    },

    async generateRecommendations(): Promise<RecommendationsResponse> {
      const res = await mockStore.generateRecommendations();
      return validateRecommendationsPayload(unwrapEnvelope(res.status, res.body));
    },
  };
}

export function createHttpClient(options: {
  baseUrl: string;
  userId?: string;
  sessionId?: string;
  nowFn?: () => number;
  fetchFn?: typeof fetch;
}): ApiClient {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const userId = options.userId || DEMO_USER_ID;
  const sessionId = options.sessionId || createSessionId();
  const nowFn = options.nowFn || (() => Date.now());
  const fetchFn = options.fetchFn || fetch;

  async function request<T>(path: string, init?: RequestInit): Promise<T> {
    let response: Response;
    try {
      // `init` primero y `headers` despues: si init trae headers propios se combinan con
      // Content-Type en lugar de reemplazarlo.
      response = await fetchFn(`${baseUrl}${path}`, {
        ...init,
        headers: {
          'Content-Type': 'application/json',
          ...((init?.headers as Record<string, string>) || {}),
        },
      });
    } catch {
      throw new ApiError({
        status: 0,
        code: 'NETWORK_ERROR',
        message: 'No se pudo conectar con el servicio de API.',
      });
    }

    let parsedBody: unknown = null;
    try {
      parsedBody = await response.json();
    } catch {
      parsedBody = null;
    }

    return unwrapEnvelope<T>(response.status, parsedBody);
  }

  return {
    mode: 'real',

    getSessionId(): string {
      return sessionId;
    },

    async createCase(note: string, options: { idempotencyKey?: string } = {}): Promise<CaseItem> {
      return request<CaseItem>('/cases', {
        method: 'POST',
        body: JSON.stringify({ note }),
        ...(options.idempotencyKey ? { headers: { 'Idempotency-Key': options.idempotencyKey } } : {}),
      });
    },

    async listCases(): Promise<CaseSummary[]> {
      return request<CaseSummary[]>('/cases', { method: 'GET' });
    },

    async getCase(caseId: string): Promise<CaseItem> {
      return request<CaseItem>(`/cases/${encodeURIComponent(caseId)}`, {
        method: 'GET',
      });
    },

    async updateCase(
      caseId: string,
      payload: { status: 'resolved' } | { subtaskId: string; done: true }
    ): Promise<CaseItem> {
      return request<CaseItem>(`/cases/${encodeURIComponent(caseId)}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
    },

    async triageCase(caseId: string): Promise<TriageResult> {
      return request<TriageResult>(`/cases/${encodeURIComponent(caseId)}/triage`, {
        method: 'POST',
      });
    },

    async emitContextSwitch(
      caseId: string,
      retryPayload: { eventId?: string; occurredAt?: string } | string | null = null
    ): Promise<{ result: { accepted: boolean; duplicate: boolean }; event: ContextSwitchEvent }> {
      const { eventId, occurredAt } = resolveEventTiming(retryPayload, nowFn);
      const eventPayload: ContextSwitchEvent = {
        eventId,
        eventType: 'context_switch',
        userId,
        caseId,
        sessionId,
        occurredAt,
      };
      const result = await request<{ accepted: boolean; duplicate: boolean }>('/events', {
        method: 'POST',
        body: JSON.stringify(eventPayload),
      });
      return { result, event: eventPayload };
    },

    async getAnalytics(): Promise<AnalyticsIndicators> {
      return request<AnalyticsIndicators>('/analytics', { method: 'GET' });
    },

    async generateRecommendations(): Promise<RecommendationsResponse> {
      const data = await request<RecommendationsResponse>('/recommendations', {
        method: 'POST',
      });
      return validateRecommendationsPayload(data);
    },
  };
}

export function createApiClient(options: {
  mode?: ApiMode;
  baseUrl?: string;
  mockStore?: ReturnType<typeof createMockApiStore>;
  nowFn?: () => number;
  sessionId?: string;
  fetchFn?: typeof fetch;
} = {}): ApiClient {
  const mode = options.mode || API_MODE;
  const baseUrl = (options.baseUrl ?? API_BASE_URL).trim().replace(/\/+$/, '');
  if (mode === 'real' && baseUrl) {
    return createHttpClient({
      baseUrl,
      sessionId: options.sessionId,
      nowFn: options.nowFn,
      fetchFn: options.fetchFn,
    });
  }
  return createDemoClient({
    mockStore: options.mockStore,
    nowFn: options.nowFn,
    sessionId: options.sessionId,
  });
}

export const apiClient = createApiClient();
export const demoClient = apiClient;
export default apiClient;
