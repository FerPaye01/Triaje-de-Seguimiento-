import React from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Activity, AlertTriangle, ArrowUpRight, Loader2, Sparkles } from 'lucide-react';
import { IS_MOCK_MODE } from '../config/config';
import type { Bottlenecks, CaseSummary, RecommendationsResponse } from '../types/triaje';
import { formatRelativeMinutes } from '../utils/time';

// --- Presion operativa (bottlenecks): presentacion por estado, respetando el diseño glass-panel ---
const BOTTLENECK_STATUS_META: Record<
  Bottlenecks['status'],
  { label: string; color: string; description: string }
> = {
  pressure_observed: {
    label: 'Presión operativa observada',
    color: '#FF8A3D',
    description: 'Coinciden cambios de contexto y casos estancados en la jornada.',
  },
  inconclusive: {
    label: 'No concluyente',
    color: '#FFD36B',
    description: 'Hay casos estancados, pero sin cambios de contexto no se puede evaluar la coexistencia.',
  },
  no_pressure_observed: {
    label: 'Sin presión observada',
    color: '#7CC8FF',
    description: 'Hay actividad registrada y no hay casos estancados.',
  },
  insufficient_data: {
    label: 'Sin datos suficientes',
    color: '#94A3B8',
    description: 'No hay eventos registrados en la jornada para evaluar el patrón.',
  },
};

interface BottlenecksPanelProps {
  bottlenecks: Bottlenecks | null | undefined;
}

export function BottlenecksPanel({ bottlenecks }: BottlenecksPanelProps) {
  const prefersReducedMotion = useReducedMotion();

  const wrapperProps = {
    'aria-label': 'Presión operativa',
    initial: prefersReducedMotion ? { opacity: 1, x: 0 } : { opacity: 0, x: 24 },
    animate: { opacity: 1, x: 0 },
    transition: {
      duration: prefersReducedMotion ? 0 : 0.45,
      delay: prefersReducedMotion ? 0 : 0.3,
      ease: [0.16, 1, 0.3, 1] as [number, number, number, number],
    },
    className: 'glass-panel rounded-2xl p-4 sm:p-5',
  };

  // Estado sin dato disponible del backend (campo aditivo ausente).
  if (!bottlenecks) {
    return (
      <motion.section {...wrapperProps}>
        <div className="flex items-center gap-2 border-b border-white/10 pb-3">
          <Activity className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
          <h2 className="font-sans text-sm font-semibold text-white">Presión operativa</h2>
        </div>
        <p className="mt-3 font-sans text-sm text-slate-300">
          Indicador no disponible todavía.
        </p>
      </motion.section>
    );
  }

  const meta = BOTTLENECK_STATUS_META[bottlenecks.status] || BOTTLENECK_STATUS_META.insufficient_data;
  const hasPeaks = bottlenecks.peakHours && bottlenecks.peakHours.length > 0;

  return (
    <motion.section {...wrapperProps}>
      <div className="flex items-center gap-2 border-b border-white/10 pb-3">
        <Activity className="h-4 w-4 shrink-0" style={{ color: meta.color }} aria-hidden="true" />
        <h2 className="font-sans text-sm font-semibold text-white">Presión operativa</h2>
      </div>

      {/* Estado */}
      <div className="mt-3 flex items-center gap-2">
        <span
          className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
          style={{ backgroundColor: meta.color }}
          aria-hidden="true"
        />
        <span className="font-sans text-sm font-semibold text-white">{meta.label}</span>
      </div>
      <p className="mt-1 font-sans text-xs leading-snug text-slate-300">{meta.description}</p>

      {/* Datos relevantes */}
      <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
        <div className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-2">
          <dt className="font-sans text-slate-400">Cambios de contexto</dt>
          <dd className="mt-0.5 font-sans font-semibold text-white tabular-nums">
            {bottlenecks.totalContextSwitches}
          </dd>
        </div>
        <div className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-2">
          <dt className="font-sans text-slate-400">Casos estancados</dt>
          <dd className="mt-0.5 font-sans font-semibold text-white tabular-nums">
            {bottlenecks.stalledCaseCount}
          </dd>
        </div>
      </dl>

      {/* Franjas pico, cuando aplica */}
      {hasPeaks && (
        <p className="mt-2.5 font-sans text-xs leading-snug text-slate-200">
          Mayor concentración:{' '}
          <span className="font-semibold text-white tabular-nums">
            {bottlenecks.peakHours.map((p) => `${String(p.hourLocal).padStart(2, '0')}:00`).join(', ')}
          </span>{' '}
          <span className="text-slate-400">({bottlenecks.peakConcentrationPct}% de los cambios)</span>
        </p>
      )}

      {/* Nota metodologica */}
      <p className="mt-3 rounded-lg border border-white/10 bg-[#060b18]/70 px-3 py-1.5 font-sans text-[11px] leading-snug text-slate-400">
        {bottlenecks.pressureNote}
      </p>
    </motion.section>
  );
}

interface StalledCasesFloatingPanelProps {
  stalledCases: CaseSummary[];
  nowMs: number;
  onOpenCase: (caseId: string) => void;
}

export function StalledCasesFloatingPanel({
  stalledCases,
  nowMs,
  onOpenCase,
}: StalledCasesFloatingPanelProps) {
  const prefersReducedMotion = useReducedMotion();

  return (
    <motion.section
      aria-label={`Casos estancados (${stalledCases.length})`}
      initial={
        prefersReducedMotion ? { opacity: 1, x: 0 } : { opacity: 0, x: 24 }
      }
      animate={{ opacity: 1, x: 0 }}
      transition={{
        duration: prefersReducedMotion ? 0 : 0.45,
        delay: prefersReducedMotion ? 0 : 0.45,
        ease: [0.16, 1, 0.3, 1],
      }}
      className="glass-panel rounded-2xl p-4 sm:p-5"
    >
      <div className="flex items-center gap-2 border-b border-white/10 pb-3">
        <AlertTriangle className="h-4 w-4 shrink-0 text-[#FF8A3D]" aria-hidden="true" />
        <h2 className="font-sans text-sm font-semibold text-white">
          Casos estancados ({stalledCases.length})
        </h2>
      </div>

      {stalledCases.length === 0 ? (
        <p className="mt-3 font-sans text-sm text-slate-300">
          Sin casos estancados por encima del umbral.
        </p>
      ) : (
        <ul className="mt-3 divide-y divide-white/10">
          {stalledCases.map((item) => (
            <li key={item.caseId} className="py-3 first:pt-0 last:pb-0">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-mono font-semibold text-slate-200 tabular-nums">
                  {item.caseId}
                </span>
                <span className="font-sans font-medium text-[#FF8A3D] tabular-nums">
                  {formatRelativeMinutes(item.updatedAt, nowMs)}
                </span>
              </div>

              <p className="mt-1.5 line-clamp-2 font-sans text-sm leading-snug text-slate-100">
                {item.note}
              </p>

              <button
                type="button"
                onClick={() => onOpenCase(item.caseId)}
                className="mt-2.5 inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/10 px-3 py-1.5 font-sans text-xs font-medium text-white transition-colors hover:bg-white/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#7CC8FF]"
              >
                <span>Abrir caso</span>
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </motion.section>
  );
}

function deriveStickyTitle(text: string, idx: number): string {
  const lower = text.toLowerCase();
  if (lower.includes('estancad')) {
    return 'Atiende primero los estancados';
  }
  if (lower.includes('dispers') || lower.includes('contexto') || lower.includes('lotes')) {
    return 'Agrupa casos por lotes';
  }
  if (lower.includes('enfoque') || lower.includes('subtarea') || lower.includes('bloque')) {
    return 'Consolida bloques de enfoque';
  }
  return `Acción recomendada ${idx + 1}`;
}

function formatStickySentence(text: string, maxWords = 14): string {
  const clean = text.trim();
  const words = clean.split(/\s+/);
  if (words.length <= maxWords) return clean;

  const stalledMatch = clean.match(/los\s+(\d+)\s+casos\s+estancados\s+\(más\s+de\s+(\d+)\s+min/i);
  if (stalledMatch) {
    return `Atiende primero los ${stalledMatch[1]} casos estancados (+${stalledMatch[2]} min) antes de abrir tareas nuevas.`;
  }

  const switchMatch = clean.match(/reducir\s+los\s+(\d+)\s+episodios\s+de\s+dispersión/i);
  if (switchMatch) {
    const n = Number(switchMatch[1]);
    return `Agrupa la atención por lotes para reducir ${n} ${n === 1 ? 'episodio' : 'episodios'} de dispersión entre casos.`;
  }

  const focusMatch = clean.match(/llevas\s+(\d+)\s+bloque\(s\)\s+con\s+(\d+)\s+subtareas/i);
  if (focusMatch) {
    const blocks = Number(focusMatch[1]);
    const subtasks = Number(focusMatch[2]);
    return `Llevas ${blocks} ${blocks === 1 ? 'bloque' : 'bloques'} (${subtasks} ${subtasks === 1 ? 'subtarea' : 'subtareas'}); cierra tareas seguidas antes de cambiar de caso.`;
  }

  const sliced = words.slice(0, maxWords);
  const trailingStopWords = new Set([
    'de',
    'en',
    'con',
    'para',
    'por',
    'a',
    'y',
    'o',
    'el',
    'la',
    'los',
    'las',
    'del',
    'al',
    'un',
    'una',
  ]);
  while (sliced.length > 6 && trailingStopWords.has(sliced[sliced.length - 1].toLowerCase())) {
    sliced.pop();
  }
  return `${sliced.join(' ').replace(/[,:;.\-]+$/, '')}.`;
}

interface SuggestionsStickyColumnProps {
  recommendationsData: RecommendationsResponse | null;
  isLoading: boolean;
  error: string;
}

const NOTE_ROTATIONS = [-3, 2, -1];

export function SuggestionsStickyColumn({
  recommendationsData,
  isLoading,
  error,
}: SuggestionsStickyColumnProps) {
  const prefersReducedMotion = useReducedMotion();
  const items = recommendationsData?.recommendations || [];
  const disclaimer = recommendationsData?.disclaimer || '';

  if (error) {
    return (
      <div
        role="alert"
        className="rounded-xl border border-red-400/30 bg-red-950/65 px-4 py-3 text-sm text-red-200"
      >
        {error}
      </div>
    );
  }

  if (isLoading) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="space-y-3"
      >
        <div className="flex items-center gap-2.5 rounded-xl border border-[#8B7CFF]/35 bg-[#0c1224]/80 px-4 py-3 text-sm font-medium text-slate-100 backdrop-blur-md">
          <Loader2
            className="h-4 w-4 shrink-0 animate-spin text-[#8B7CFF]"
            aria-hidden="true"
          />
          <span>Generando 3 recomendaciones...</span>
        </div>

        {[0, 1, 2].map((idx) => (
          <div
            key={idx}
            style={{ transform: `rotate(${NOTE_ROTATIONS[idx]}deg)` }}
            className="animate-pulse rounded-[4px] border border-[#D8C894]/40 bg-[#F4EBC8]/20 p-3.5"
          >
            <div className="h-4 w-36 rounded bg-[#F4EBC8]/30" />
            <div className="mt-2 h-3 w-full rounded bg-[#F4EBC8]/20" />
            <div className="mt-1.5 h-3 w-3/4 rounded bg-[#F4EBC8]/20" />
          </div>
        ))}
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="flex min-h-[160px] items-center justify-center px-4 text-center">
        <p className="font-hand text-[22px] leading-snug text-white/40">
          Aquí aparecerán tus sugerencias
        </p>
      </div>
    );
  }

  return (
    <section
      aria-label="Sugerencias generadas por IA"
      className="space-y-3"
      style={{ perspective: '900px' }}
    >
      <div className="flex items-center justify-between gap-2 rounded-lg border border-[#8B7CFF]/30 bg-[#0b1122]/80 px-3 py-1.5 backdrop-blur-md">
        <span className="inline-flex items-center gap-1.5 font-sans text-[11px] font-medium text-[#D6CEFF]">
          <Sparkles className="h-3 w-3 shrink-0 text-[#8B7CFF]" aria-hidden="true" />
          <span>{IS_MOCK_MODE ? 'IA simulada (Demo)' : 'Recomendaciones IA'}</span>
        </span>
      </div>

      {items.slice(0, 3).map((text, idx) => {
        const rotation = NOTE_ROTATIONS[idx % NOTE_ROTATIONS.length];
        const title = deriveStickyTitle(text, idx);
        const body = formatStickySentence(text, 14);

        return (
          <motion.article
            key={`${idx}-${title}`}
            initial={
              prefersReducedMotion
                ? { opacity: 1, scale: 1, rotateX: 0, rotate: rotation }
                : {
                    opacity: 0,
                    scale: 0.6,
                    rotateX: 40,
                    rotate: rotation - 5,
                    transformOrigin: '50% 0%',
                  }
            }
            animate={{
              opacity: 1,
              scale: 1,
              rotateX: 0,
              rotate: rotation,
              transformOrigin: '50% 0%',
            }}
            transition={
              prefersReducedMotion
                ? { duration: 0 }
                : {
                    type: 'spring',
                    stiffness: 300,
                    damping: 20,
                    delay: idx * 0.15,
                  }
            }
            style={{
              backgroundColor: '#F4EBC8',
              backgroundImage:
                'repeating-linear-gradient(0deg, rgba(110, 88, 52, 0.04) 0px, rgba(110, 88, 52, 0.04) 1px, transparent 1px, transparent 26px)',
              boxShadow:
                '0 22px 42px -12px rgba(0, 0, 0, 0.72), 0 12px 24px -10px rgba(120, 82, 30, 0.34), inset 0 1px 0 rgba(255, 255, 255, 0.65)',
            }}
            className="relative rounded-[4px] border border-[#D8C894] px-3.5 pb-3 pt-4 text-[#1B1B1B]"
          >
            {/* Cinta adhesiva translúcida */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-2.5 left-1/2 h-4 w-14 -translate-x-1/2 rotate-[1.5deg] border border-white/50 bg-white/40 shadow-xs backdrop-blur-xs"
            />

            <h3 className="font-hand text-[20px] font-semibold leading-tight text-[#2A2115]">
              {title}
            </h3>
            <p className="mt-1 font-sans text-[13px] leading-snug text-[#1B1B1B]">
              {body}
            </p>
          </motion.article>
        );
      })}

      {disclaimer && (
        <p className="rounded-lg border border-white/12 bg-[#060b18]/80 px-3 py-1.5 text-center font-sans text-[11px] leading-snug text-slate-300 backdrop-blur-sm">
          {disclaimer}
        </p>
      )}
    </section>
  );
}
