import { API_BASE_URL, API_MODE } from '../config/config';
import { type ApiEnvelope, createMockApiStore, defaultMockStore } from '../mocks/mockApi';
import type {
  AnalyticsIndicators,
  ApiMode,
  CaseItem,
  CaseSummary,
  FocusResult,
  RecommendationsResponse,
  TriageResult,
} from '../types/triaje';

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
  /**
   * Informa que el usuario abrio un caso (POST /cases/{caseId}/focus). El backend decide si es un
   * cambio real de caso activo y, solo entonces, registra context_switch con su propia hora.
   * Repetir la llamada sobre el caso activo es inocuo (`switched: false`).
   */
  focusCase(caseId: string): Promise<FocusResult>;
  getAnalytics(): Promise<AnalyticsIndicators>;
  generateRecommendations(): Promise<RecommendationsResponse>;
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

export function createDemoClient(
  options: {
    mockStore?: ReturnType<typeof createMockApiStore>;
    sessionId?: string;
  } = {}
): ApiClient {
  const mockStore = options.mockStore || defaultMockStore;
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

    async focusCase(caseId: string): Promise<FocusResult> {
      const res = await mockStore.focusCase(caseId, { sessionId });
      return unwrapEnvelope(res.status, res.body);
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
  sessionId?: string;
  fetchFn?: typeof fetch;
}): ApiClient {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const sessionId = options.sessionId || createSessionId();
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

    async focusCase(caseId: string): Promise<FocusResult> {
      return request<FocusResult>(`/cases/${encodeURIComponent(caseId)}/focus`, {
        method: 'POST',
        body: JSON.stringify({ sessionId }),
      });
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
  sessionId?: string;
  fetchFn?: typeof fetch;
} = {}): ApiClient {
  const mode = options.mode || API_MODE;
  const baseUrl = (options.baseUrl ?? API_BASE_URL).trim().replace(/\/+$/, '');
  if (mode === 'real') {
    // Sin URL no se degrada al mock: sería una app "real" mostrando datos simulados.
    if (!baseUrl) {
      throw new Error('Modo de API "real" sin URL base: configura VITE_API_BASE_URL.');
    }
    return createHttpClient({
      baseUrl,
      sessionId: options.sessionId,
      fetchFn: options.fetchFn,
    });
  }
  return createDemoClient({
    mockStore: options.mockStore,
    sessionId: options.sessionId,
  });
}

export const apiClient = createApiClient();
export const demoClient = apiClient;
export default apiClient;
