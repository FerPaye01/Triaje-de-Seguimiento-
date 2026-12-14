import type { ApiMode, LampFilter, LampPaletteEntry } from '../types/triaje';
import { resolveApiConfig, runtimeTargetFor } from './apiConfig';

const env: Record<string, string | undefined> =
  typeof import.meta !== 'undefined' && (import.meta as { env?: Record<string, string | undefined> }).env
    ? (import.meta as { env: Record<string, string | undefined> }).env
    : {};

const parsedThreshold = Number(env.VITE_STALLED_THRESHOLD_MINUTES);

export const DEMO_USER_ID = 'demo-user-001';
export const DISPLAY_TIMEZONE = 'America/Bogota';
export const STALLED_THRESHOLD_MINUTES =
  Number.isFinite(parsedThreshold) && parsedThreshold > 0 ? parsedThreshold : 20;

// Validada también en vite.config.ts (al arrancar `vite` y al construir). Aquí se vuelve a validar
// en ejecución: una configuración inválida lanza ApiConfigError en lugar de caer al mock.
const runtimeEnv = env as Record<string, string | boolean | undefined>;
export const API_CONFIG = resolveApiConfig(runtimeEnv, runtimeTargetFor({
  DEV: runtimeEnv.DEV === true || runtimeEnv.DEV === undefined,
  MODE: typeof runtimeEnv.MODE === 'string' ? runtimeEnv.MODE : undefined,
}));
export const API_BASE_URL = API_CONFIG.baseUrl;
export const API_MODE: ApiMode = API_CONFIG.mode;
export const IS_MOCK_MODE = API_MODE === 'mock';

export const LAPTOP_SCENE_IMAGE = '/assets/aistudio/Mesa_laptop.jpg_f2243a9a.jpeg';

export const LAMP_PALETTES: Record<LampFilter, LampPaletteEntry> = {
  all: {
    key: 'all',
    label: 'Luz blanca neutra',
    color: '#F4F6FA',
    imageSrc: '/assets/aistudio/L_mpara_luz_blanca.jpg_a1673632.jpeg',
    imageAlt: 'Escritorio de oficina nocturna iluminado por una lámpara con luz blanca neutra',
  },
  open: {
    key: 'open',
    label: 'Luz amarilla',
    color: '#FFD36B',
    imageSrc: '/assets/aistudio/L_mpara_luz_amarilla.jpg_63e743cf.jpeg',
    imageAlt: 'Escritorio de oficina nocturna iluminado por una lámpara con luz amarilla cálida',
  },
  stalled: {
    key: 'stalled',
    label: 'Luz naranja intensa',
    color: '#FF8A3D',
    imageSrc: '/assets/aistudio/L_mpara_luz_roja.jpg_d76b23e9.jpeg',
    imageAlt: 'Escritorio de oficina nocturna iluminado por una lámpara con luz naranja intensa',
  },
  resolved: {
    key: 'resolved',
    label: 'Luz azul',
    color: '#7CC8FF',
    imageSrc: '/assets/aistudio/L_mpara_luz_azul.jpg_836f1c18.jpeg',
    imageAlt: 'Escritorio de oficina nocturna iluminado por una lámpara con luz azul fría',
  },
};

export function getLampPalette(filter: LampFilter): LampPaletteEntry {
  return LAMP_PALETTES[filter] || LAMP_PALETTES.all;
}
