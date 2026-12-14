import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Info, Loader2, Sparkles } from 'lucide-react';
import { DISPLAY_TIMEZONE, STALLED_THRESHOLD_MINUTES } from '../config/config';
import type { AnalyticsIndicators, CaseSummary } from '../types/triaje';
import { HourlyActivityChart } from './HourlyActivityChart';

interface LaptopAnalyticsScreenProps {
  analytics: AnalyticsIndicators | null;
  cases: CaseSummary[];
  isLoadingAnalytics: boolean;
  analyticsError: string;
  isLoadingRecommendations: boolean;
  hasRecommendations: boolean;
  onGenerateRecommendations: () => void;
}

function AnimatedCountUp({ value }: { value: number }) {
  const prefersReducedMotion = useReducedMotion();
  const [display, setDisplay] = useState(prefersReducedMotion ? value : 0);
  const prevRef = useRef(prefersReducedMotion ? value : 0);

  useEffect(() => {
    if (prefersReducedMotion) {
      setDisplay(value);
      prevRef.current = value;
      return;
    }

    const startVal = prevRef.current;
    const endVal = value;
    prevRef.current = endVal;

    if (startVal === endVal) {
      setDisplay(endVal);
      return;
    }

    const duration = 620;
    const startTime = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const progress = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(Math.round(startVal + (endVal - startVal) * eased));
      if (progress < 1) {
        rafId = requestAnimationFrame(tick);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [value, prefersReducedMotion]);

  return <>{display}</>;
}

function WidgetInfoButton({
  definition,
  align = 'right',
  placement = 'bottom',
}: {
  definition: string;
  align?: 'left' | 'right';
  placement?: 'top' | 'bottom';
}) {
  const [open, setOpen] = useState(false);
  const tooltipId = useId();

  return (
    <div
      className="relative shrink-0"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        aria-label={definition}
        aria-describedby={open ? tooltipId : undefined}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        className="inline-flex h-5 w-5 items-center justify-center rounded-full text-[#7D91B8] transition-colors hover:bg-white/10 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4DA3FF]"
      >
        <Info className="h-3.5 w-3.5" aria-hidden="true" />
      </button>

      {open && (
        <div
          id={tooltipId}
          role="tooltip"
          className={`pointer-events-none absolute z-40 w-48 rounded-lg border border-white/15 bg-[#060b18]/96 px-2.5 py-2 font-sans text-[12px] font-normal normal-case leading-snug tracking-normal text-slate-200 shadow-xl backdrop-blur-md ${
            placement === 'top' ? 'bottom-full mb-1.5' : 'top-full mt-1.5'
          } ${align === 'left' ? 'left-0' : 'right-0'}`}
        >
          {definition}
        </div>
      )}
    </div>
  );
}

function MiniSparkline({
  values,
  color,
}: {
  values: number[];
  color: string;
}) {
  const gradId = useId();
  const points = useMemo(() => {
    const safe = values.length >= 2 ? values : [0, 1, 0.5, 1];
    const max = Math.max(1, ...safe);
    return safe.map((v, idx) => {
      const x = (idx / (safe.length - 1)) * 100;
      const y = 22 - (v / max) * 18;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
  }, [values]);

  const areaPoints = `0,24 ${points.join(' ')} 100,24`;

  return (
    <svg
      viewBox="0 0 100 24"
      preserveAspectRatio="none"
      aria-hidden="true"
      className="h-[16px] w-full overflow-visible"
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.28" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={areaPoints} fill={`url(#${gradId})`} />
      <polyline
        fill="none"
        stroke={color}
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={points.join(' ')}
        opacity="0.85"
      />
    </svg>
  );
}

function FocusBlocksSummary({
  isLoading,
  insufficientData,
  focusBlocks,
  subtasksInBlocks,
}: {
  isLoading: boolean;
  insufficientData: boolean;
  focusBlocks: number;
  subtasksInBlocks: number;
}) {
  if (isLoading) {
    return (
      <div className="flex h-full items-center justify-center font-display text-2xl font-extralight text-slate-400">
        —
      </div>
    );
  }

  if (insufficientData) {
    return (
      <div className="flex h-full min-h-0 flex-col items-center justify-center gap-1 px-2 text-center">
        <span className="rounded-md border border-white/15 bg-white/[0.06] px-2.5 py-1 font-sans text-[12px] font-medium text-slate-200">
          Datos insuficientes
        </span>
        <p className="font-sans text-[11px] leading-snug text-[#8FA2C4]">
          Completa al menos 2 subtareas para medir bloques.
        </p>
      </div>
    );
  }

  return (
    <div
      className="flex h-full min-h-0 flex-col items-center justify-center gap-2 text-center"
      aria-label={`Índice de enfoque: ${focusBlocks} ${
        focusBlocks === 1 ? 'bloque' : 'bloques'
      } y ${subtasksInBlocks} subtareas en bloques`}
    >
      <div className="flex flex-col items-center">
        <span
          className="font-display font-extralight leading-none text-[#7CC8FF] tabular-nums"
          style={{ fontSize: 'clamp(28px, 5.4cqw, 48px)' }}
        >
          <AnimatedCountUp value={focusBlocks} />
        </span>
        <span
          className="mt-1 font-sans font-medium text-slate-200"
          style={{ fontSize: 'max(12px, 1.35cqw)' }}
        >
          {focusBlocks === 1 ? 'bloque continuo' : 'bloques continuos'}
        </span>
      </div>

      <div className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 font-sans text-[12px] text-[#94A3B8] tabular-nums">
        <span className="font-mono font-semibold text-white">
          <AnimatedCountUp value={subtasksInBlocks} />
        </span>
        <span>
          {subtasksInBlocks === 1 ? 'subtarea en bloques' : 'subtareas en bloques'}
        </span>
      </div>
    </div>
  );
}

export function LaptopAnalyticsScreen({
  analytics,
  cases,
  isLoadingAnalytics,
  analyticsError,
  isLoadingRecommendations,
  onGenerateRecommendations,
}: LaptopAnalyticsScreenProps) {
  const prefersReducedMotion = useReducedMotion();

  const resolvedCount = analytics?.resolvedVsStalled.resolved ?? 0;
  const stalledCount = analytics?.resolvedVsStalled.stalled ?? 0;
  const thresholdMinutes =
    analytics?.resolvedVsStalled.thresholdMinutes ?? STALLED_THRESHOLD_MINUTES;
  const criticalWindowsCount = analytics?.contextSwitches.value ?? 0;
  const contextInsufficientData = Boolean(analytics?.contextSwitches.insufficientData);
  const focusBlocks = analytics?.focusIndex.focusBlocks ?? 0;
  const subtasksInBlocks = analytics?.focusIndex.subtasksInBlocks ?? 0;
  const focusInsufficientData = Boolean(analytics?.focusIndex.insufficientData);
  const displayTimezone = analytics?.displayTimezone || DISPLAY_TIMEZONE;
  // Sin indicadores (cargando o error de API) se muestra "—", no ceros que parezcan datos reales.
  const hasNoData = isLoadingAnalytics || !analytics;

  const priorityCounts = useMemo(() => {
    let high = 0;
    let medium = 0;
    let low = 0;
    for (const c of cases) {
      if (c.priority === 'High') high += 1;
      else if (c.priority === 'Medium') medium += 1;
      else if (c.priority === 'Low') low += 1;
    }
    const max = Math.max(1, high, medium, low);
    return { high, medium, low, max };
  }, [cases]);

  const sparkValues = useMemo(() => {
    const active = (analytics?.hourlyChart || []).map((b) => b.count);
    if (active.length >= 4) return active;
    return [1, 2, Math.max(1, resolvedCount), Math.max(2, active[0] || 2)];
  }, [analytics?.hourlyChart, resolvedCount]);

  const widgetEnter = (index: number) =>
    prefersReducedMotion
      ? {
          initial: { opacity: 1, y: 0, filter: 'blur(0px)' },
          animate: { opacity: 1, y: 0, filter: 'blur(0px)' },
          transition: { duration: 0 },
        }
      : {
          initial: { opacity: 0, y: 12, filter: 'blur(6px)' },
          animate: { opacity: 1, y: 0, filter: 'blur(0px)' },
          transition: {
            duration: 0.35,
            delay: 0.12 + index * 0.07,
            ease: [0.16, 1, 0.3, 1] as const,
          },
        };

  const labelStyle: React.CSSProperties = {
    fontSize: 'max(12px, 1.3cqw)',
    letterSpacing: '0.1em',
  };

  const priorityRows = [
    {
      label: 'Alta',
      count: priorityCounts.high,
      color: '#FF6B6B',
      gradient: 'linear-gradient(90deg, rgba(255, 107, 107, 0.45), #FF6B6B)',
    },
    {
      label: 'Media',
      count: priorityCounts.medium,
      color: '#FFD36B',
      gradient: 'linear-gradient(90deg, rgba(255, 211, 107, 0.45), #FFD36B)',
    },
    {
      label: 'Baja',
      count: priorityCounts.low,
      color: '#8FA4C8',
      gradient: 'linear-gradient(90deg, rgba(143, 164, 200, 0.4), #8FA4C8)',
    },
  ];

  return (
    <div
      className="flex h-full w-full flex-col justify-between p-[1.8cqw]"
      style={{ gap: '1.1cqw' }}
    >
      <h1 className="sr-only">Analítica operativa</h1>

      {analyticsError && (
        <div
          role="alert"
          className="rounded-lg border border-red-400/35 bg-red-950/70 px-3 py-1.5 text-xs text-red-200"
        >
          {analyticsError}
        </div>
      )}

      {/* Fila 1: tres indicadores principales */}
      <div
        className="grid grid-cols-1 min-[480px]:grid-cols-12"
        style={{ gap: '1.1cqw' }}
      >
        {/* 1. RESUELTOS */}
        <motion.article
          {...widgetEnter(0)}
          className="min-[480px]:col-span-4 flex flex-col justify-between rounded-xl border border-white/[0.08] bg-white/[0.03] p-[1.3cqw]"
        >
          <div className="flex items-center justify-between gap-1.5">
            <h2
              className="font-sans font-medium uppercase text-[#8FA2C4]"
              style={labelStyle}
            >
              RESUELTOS
            </h2>
            <WidgetInfoButton
              definition="Total de casos marcados como resueltos (todo el historial, no solo hoy)."
            />
          </div>

          <div
            className="my-[0.25cqw] font-display font-extralight leading-none text-[#7CC8FF] tabular-nums"
            style={{ fontSize: 'clamp(26px, 6.6cqw, 56px)' }}
          >
            {hasNoData ? '—' : <AnimatedCountUp value={resolvedCount} />}
          </div>

          <MiniSparkline values={sparkValues} color="#7CC8FF" />
        </motion.article>

        {/* 2. ESTANCADOS */}
        <motion.article
          {...widgetEnter(1)}
          className="min-[480px]:col-span-4 flex flex-col justify-between rounded-xl border border-white/[0.08] bg-white/[0.03] p-[1.3cqw]"
        >
          <div>
            <div className="flex items-center justify-between gap-1.5">
              <h2
                className="font-sans font-medium uppercase text-[#8FA2C4]"
                style={labelStyle}
              >
                ESTANCADOS
              </h2>
              <WidgetInfoButton definition={`Casos pendientes sin actividad registrada por más de ${thresholdMinutes} minutos.`} />
            </div>
            <p className="mt-0.5 font-sans text-[12px] leading-tight text-[#8FA2C4] tabular-nums">
              Umbral: {thresholdMinutes} min
            </p>
          </div>

          <div
            className="my-[0.25cqw] font-display font-extralight leading-none text-[#FF8A3D] tabular-nums"
            style={{ fontSize: 'clamp(26px, 6.6cqw, 56px)' }}
          >
            {hasNoData ? '—' : <AnimatedCountUp value={stalledCount} />}
          </div>

          <MiniSparkline
            values={[...sparkValues].reverse()}
            color="#FF8A3D"
          />
        </motion.article>

        {/* 3. DISPERSIÓN (contextSwitches con soporte para insufficientData) */}
        <motion.article
          {...widgetEnter(2)}
          className="min-[480px]:col-span-4 flex flex-col justify-between rounded-xl border border-white/[0.08] bg-white/[0.03] p-[1.3cqw]"
        >
          <div className="flex items-center justify-between gap-1.5">
            <h2
              className="truncate font-sans font-medium uppercase text-[#8FA2C4]"
              style={labelStyle}
            >
              DISPERSIÓN
            </h2>
            <WidgetInfoButton definition="Tramos de 20 minutos de hoy en los que pasaste por más de 3 casos distintos." />
          </div>

          {hasNoData ? (
            <div
              className="my-[0.25cqw] font-display font-extralight leading-none text-white tabular-nums"
              style={{ fontSize: 'clamp(26px, 6.6cqw, 56px)' }}
            >
              —
            </div>
          ) : contextInsufficientData ? (
            <div className="my-1 space-y-0.5">
              <span className="inline-block rounded-md border border-white/15 bg-white/[0.06] px-2 py-0.5 font-sans text-[12px] font-medium text-slate-200">
                Datos insuficientes
              </span>
              <p className="font-sans text-[11px] leading-tight text-[#8FA2C4]">
                Sin cambios de caso registrados
              </p>
            </div>
          ) : (
            <div
              className="my-[0.25cqw] font-display font-extralight leading-none text-white tabular-nums"
              style={{ fontSize: 'clamp(26px, 6.6cqw, 56px)' }}
            >
              <AnimatedCountUp value={criticalWindowsCount} />
            </div>
          )}

          <MiniSparkline
            values={sparkValues.map((v, i) => v + (i % 2))}
            color="#8B7CFF"
          />
        </motion.article>
      </div>

      {/* Fila 2: ACTIVIDAD POR HORA (8 cols) + ÍNDICE DE ENFOQUE (4 cols) */}
      <div
        className="grid min-h-0 flex-1 grid-cols-1 min-[480px]:grid-cols-12"
        style={{ gap: '1.1cqw' }}
      >
        <motion.article
          {...widgetEnter(3)}
          className="min-[480px]:col-span-8 flex min-h-[110px] flex-col rounded-xl border border-white/[0.08] bg-white/[0.03] p-[1.3cqw]"
        >
          <div className="mb-[0.6cqw] flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-baseline gap-2">
              <h2
                className="truncate font-sans font-medium uppercase text-[#8FA2C4]"
                style={labelStyle}
              >
                ACTIVIDAD POR HORA
              </h2>
              <span className="shrink-0 font-mono text-[11px] text-[#7D91B8]">
                {displayTimezone}
              </span>
            </div>
            <WidgetInfoButton
              definition={`Acciones registradas hoy por hora local, en zona ${displayTimezone}.`}
            />
          </div>
          <div className="min-h-0 flex-1">
            <HourlyActivityChart
              hourlyChart={analytics?.hourlyChart || []}
              isLoading={isLoadingAnalytics}
              isUnavailable={!isLoadingAnalytics && !analytics}
            />
          </div>
        </motion.article>

        <motion.article
          {...widgetEnter(4)}
          className="min-[480px]:col-span-4 flex min-h-0 flex-col justify-between rounded-xl border border-white/[0.08] bg-white/[0.03] p-[1.3cqw]"
        >
          <div className="flex items-center justify-between gap-1.5">
            <h2
              className="font-sans font-medium uppercase text-[#8FA2C4]"
              style={labelStyle}
            >
              ÍNDICE DE ENFOQUE
            </h2>
            <WidgetInfoButton definition="Bloques de hoy con 2 o más subtareas completadas seguidas en el mismo caso, sin cambiar de caso entre ellas." />
          </div>
          <div className="min-h-0 flex-1">
            <FocusBlocksSummary
              isLoading={hasNoData}
              insufficientData={focusInsufficientData}
              focusBlocks={focusBlocks}
              subtasksInBlocks={subtasksInBlocks}
            />
          </div>
        </motion.article>
      </div>

      {/* Fila 3: POR PRIORIDAD (7 cols) + Botón-tarjeta Generar sugerencias (5 cols) */}
      <div
        className="grid grid-cols-1 min-[480px]:grid-cols-12"
        style={{ gap: '1.1cqw' }}
      >
        <motion.article
          {...widgetEnter(5)}
          className="min-[480px]:col-span-7 flex flex-col justify-between rounded-xl border border-white/[0.08] bg-white/[0.03] p-[1.3cqw]"
        >
          <div className="mb-[0.6cqw] flex items-center justify-between gap-2">
            <h2
              className="font-sans font-medium uppercase text-[#8FA2C4]"
              style={labelStyle}
            >
              POR PRIORIDAD
            </h2>
            <WidgetInfoButton
              placement="top"
              definition="Cantidad de casos clasificados por nivel de urgencia operativa."
            />
          </div>

          <div className="space-y-[0.6cqw]">
            {priorityRows.map((row) => {
              const pct =
                row.count > 0
                  ? Math.max(12, Math.round((row.count / priorityCounts.max) * 100))
                  : 0;
              return (
                <div key={row.label} className="flex items-center gap-2.5">
                  <span
                    className="w-[46px] shrink-0 font-sans text-slate-300"
                    style={{ fontSize: 'max(12px, 1.35cqw)' }}
                  >
                    {row.label}
                  </span>

                  <div className="relative h-[6px] flex-1 rounded-full bg-white/[0.09]">
                    <motion.div
                      initial={{ width: prefersReducedMotion ? `${pct}%` : '0%' }}
                      animate={{ width: `${pct}%` }}
                      transition={{
                        duration: prefersReducedMotion ? 0 : 0.7,
                        ease: [0.16, 1, 0.3, 1],
                      }}
                      className="relative h-full rounded-full"
                      style={{ background: row.gradient }}
                    >
                      {row.count > 0 && (
                        <span
                          aria-hidden="true"
                          className="absolute right-0 top-1/2 h-2.5 w-2.5 -translate-y-1/2 translate-x-1/2 rounded-full bg-white shadow"
                          style={{
                            boxShadow: `0 0 8px ${row.color}`,
                          }}
                        />
                      )}
                    </motion.div>
                  </div>

                  <span
                    className="w-5 shrink-0 text-right font-mono font-medium text-white tabular-nums"
                    style={{ fontSize: 'max(12px, 1.4cqw)' }}
                  >
                    {row.count}
                  </span>
                </div>
              );
            })}
          </div>
        </motion.article>

        <motion.div {...widgetEnter(6)} className="min-[480px]:col-span-5">
          <button
            type="button"
            disabled={isLoadingRecommendations}
            onClick={onGenerateRecommendations}
            style={{
              background:
                'linear-gradient(135deg, rgba(139, 124, 255, 0.36) 0%, rgba(77, 163, 255, 0.22) 100%)',
            }}
            className="group relative flex h-full min-h-[72px] w-full flex-col items-start justify-between overflow-hidden rounded-xl border border-[#8B7CFF]/45 p-[1.35cqw] text-left transition-all duration-200 hover:border-[#8B7CFF]/80 hover:shadow-[0_0_28px_-6px_rgba(139,124,255,0.55)] disabled:opacity-75 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#8B7CFF]"
          >
            {isLoadingRecommendations && (
              <div
                aria-hidden="true"
                className="animate-violet-shimmer pointer-events-none absolute inset-0"
                style={{
                  background:
                    'linear-gradient(90deg, transparent 0%, rgba(255, 255, 255, 0.22) 50%, transparent 100%)',
                }}
              />
            )}

            <div className="relative z-10 flex w-full items-center justify-between gap-2">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-white/12 text-[#D6CEFF]">
                {isLoadingRecommendations ? (
                  <Loader2
                    className="h-4 w-4 animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                )}
              </span>
              <span
                className="font-mono uppercase tracking-[0.1em] text-[#C4B8FF]"
                style={{ fontSize: 'max(12px, 1.15cqw)' }}
              >
                IA
              </span>
            </div>

            <span
              className="relative z-10 mt-2 inline-flex items-center gap-2 font-sans font-medium text-white"
              style={{ fontSize: 'max(13px, 1.65cqw)' }}
            >
              {isLoadingRecommendations ? (
                <>
                  <Loader2
                    className="h-3.5 w-3.5 animate-spin text-[#D6CEFF]"
                    aria-hidden="true"
                  />
                  <span>Generando sugerencias...</span>
                </>
              ) : (
                'Generar sugerencias'
              )}
            </span>
          </button>
        </motion.div>
      </div>
    </div>
  );
}
