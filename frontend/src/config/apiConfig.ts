import type { ApiMode } from '../types/triaje';

/**
 * Tipo de artefacto que se está construyendo o ejecutando:
 * - development: `npm run dev` (vite serve). Modo mock por defecto; real si se pide explícitamente.
 * - production:  `npm run build`. Exige API real con URL https válida. Nunca usa el mock.
 * - demo:        `npm run build:demo` (`vite build --mode demo`). Siempre mock, explícito.
 */
export type BuildTarget = 'development' | 'production' | 'demo';

export interface ApiConfig {
  target: BuildTarget;
  mode: ApiMode;
  /** URL base normalizada (sin "/" final). Vacía en modo mock. */
  baseUrl: string;
}

export class ApiConfigError extends Error {
  readonly issues: string[];

  constructor(target: BuildTarget, issues: string[]) {
    super(
      `Configuración de API inválida para el build "${target}":\n` +
        issues.map((issue) => `  - ${issue}`).join('\n')
    );
    this.name = 'ApiConfigError';
    this.issues = issues;
  }
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Target a partir del comando y el modo de Vite (para vite.config.ts). */
export function buildTargetFor(command: 'serve' | 'build', mode: string): BuildTarget {
  if (command === 'serve') return 'development';
  // Cualquier modo de build que no sea "demo" se trata como producción (lo más estricto).
  return mode === 'demo' ? 'demo' : 'production';
}

/** Target en tiempo de ejecución a partir de import.meta.env. */
export function runtimeTargetFor(env: { DEV?: boolean; MODE?: string }): BuildTarget {
  if (env.DEV) return 'development';
  return env.MODE === 'demo' ? 'demo' : 'production';
}

function validateBaseUrl(raw: string, target: BuildTarget, issues: string[]): string {
  if (!raw) {
    issues.push('VITE_API_BASE_URL es obligatoria cuando el modo de API es "real".');
    return '';
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    issues.push(`VITE_API_BASE_URL="${raw}" no es una URL absoluta válida (ej.: https://abc123.execute-api.us-east-2.amazonaws.com).`);
    return '';
  }
  const isLoopback = LOOPBACK_HOSTS.has(url.hostname);
  if (url.protocol === 'http:') {
    if (target === 'production') {
      issues.push('El build de producción exige una URL https en VITE_API_BASE_URL.');
    } else if (!isLoopback) {
      issues.push('VITE_API_BASE_URL con http solo se permite para localhost o 127.0.0.1; usa https.');
    }
  } else if (url.protocol !== 'https:') {
    issues.push(`VITE_API_BASE_URL debe usar https (protocolo recibido: "${url.protocol}").`);
  }
  if (url.username || url.password) {
    issues.push('VITE_API_BASE_URL no debe incluir usuario ni contraseña: el valor queda visible en el navegador.');
  }
  if (url.search || url.hash) {
    issues.push('VITE_API_BASE_URL no debe incluir query string ni fragmento.');
  }
  return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
}

/**
 * Resuelve y valida la configuración de API. Lanza ApiConfigError con TODOS los problemas
 * encontrados; nunca degrada en silencio al mock.
 */
export function resolveApiConfig(
  env: Record<string, string | boolean | undefined>,
  target: BuildTarget
): ApiConfig {
  const rawMode = String(env.VITE_API_MODE ?? '').trim();
  const rawUrl = String(env.VITE_API_BASE_URL ?? '').trim();
  const issues: string[] = [];

  if (rawMode && rawMode !== 'real' && rawMode !== 'mock') {
    issues.push(`VITE_API_MODE="${rawMode}" no es válido: usa "real" o "mock".`);
  }

  let mode: ApiMode;
  if (target === 'production') {
    if (rawMode !== 'real') {
      issues.push(
        'El build de producción exige VITE_API_MODE="real". Para una demo con datos simulados usa "npm run build:demo".'
      );
    }
    mode = 'real';
  } else if (target === 'demo') {
    if (rawMode === 'real') {
      issues.push('El build demo usa siempre el backend simulado: quita VITE_API_MODE o fíjalo en "mock".');
    }
    if (rawUrl) {
      issues.push('El build demo no usa VITE_API_BASE_URL; quítala para evitar confundirlo con un build conectado a la API.');
    }
    mode = 'mock';
  } else {
    // Desarrollo: mock por defecto. Una URL sin modo es ambigua: se pide decidir.
    if (!rawMode && rawUrl) {
      issues.push('VITE_API_BASE_URL está definida pero VITE_API_MODE no: fija VITE_API_MODE="real" para usarla o quita la URL.');
    }
    mode = rawMode === 'real' ? 'real' : 'mock';
  }

  const baseUrl = mode === 'real' ? validateBaseUrl(rawUrl, target, issues) : '';

  if (issues.length > 0) {
    throw new ApiConfigError(target, issues);
  }
  return { target, mode, baseUrl };
}
