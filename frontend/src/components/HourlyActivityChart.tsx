import React, { useId, useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import type { HourlyChartBucket } from '../types/triaje';

interface HourlyActivityChartProps {
  hourlyChart: HourlyChartBucket[];
  isLoading: boolean;
  /** No hay indicadores porque la carga falló. */
  isUnavailable?: boolean;
}

interface ChartPoint {
  x: number;
  y: number;
  hour: number;
  count: number;
}

/**
 * Genera una curva Catmull-Rom suavizada en SVG para los 24 puntos horarios.
 */
function buildSmoothSvgPath(points: ChartPoint[]): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;

  let d = `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];

    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;

    d += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }
  return d;
}

export function HourlyActivityChart({
  hourlyChart = [],
  isLoading,
  isUnavailable = false,
}: HourlyActivityChartProps) {
  const prefersReducedMotion = useReducedMotion();
  const [hoveredHour, setHoveredHour] = useState<number | null>(null);
  const gradId = useId();
  const strokeId = useId();
  const clipId = useId();

  const { buckets, maxCount, totalEvents, peakHour } = useMemo(() => {
    const map = new Map<number, number>();
    let total = 0;
    let max = 0;
    let peak: number | null = null;

    for (const item of hourlyChart) {
      const hour = Number(item.hourLocal);
      const count = Number(item.count) || 0;
      if (hour >= 0 && hour <= 23) {
        map.set(hour, count);
        total += count;
        if (count > max) {
          max = count;
          peak = hour;
        }
      }
    }

    const list: HourlyChartBucket[] = Array.from({ length: 24 }, (_, hour) => ({
      hourLocal: hour,
      count: map.get(hour) || 0,
    }));

    return {
      buckets: list,
      maxCount: max,
      totalEvents: total,
      peakHour: peak,
    };
  }, [hourlyChart]);

  const width = 480;
  const height = 140;
  const padX = 12;
  const padTop = 24;
  const padBottom = 10;
  const plotW = width - padX * 2;
  const plotH = height - padTop - padBottom;

  const points: ChartPoint[] = useMemo(() => {
    const safeMax = Math.max(1, maxCount);
    return buckets.map((b, idx) => {
      const x = padX + (idx / 23) * plotW;
      const ratio = b.count / safeMax;
      const y = padTop + plotH * (1 - ratio);
      return { x, y, hour: b.hourLocal, count: b.count };
    });
  }, [buckets, maxCount, plotW, plotH]);

  const linePath = useMemo(() => buildSmoothSvgPath(points), [points]);
  const areaPath = useMemo(() => {
    if (points.length === 0) return '';
    const baseY = padTop + plotH;
    const first = points[0];
    const last = points[points.length - 1];
    return `${linePath} L ${last.x.toFixed(2)} ${baseY.toFixed(2)} L ${first.x.toFixed(2)} ${baseY.toFixed(2)} Z`;
  }, [linePath, points, plotH]);

  if (isLoading) {
    return (
      <div
        role="status"
        aria-label="Cargando actividad por hora"
        className="h-full w-full animate-pulse rounded-lg bg-white/[0.04]"
      />
    );
  }

  // Sin indicadores por un error de la API: no se muestra como "cargando" indefinidamente
  // ni como "sin actividad" (sería un dato falso).
  if (isUnavailable) {
    return (
      <div className="flex h-full items-center justify-center font-sans text-xs text-slate-400">
        Actividad no disponible
      </div>
    );
  }

  if (totalEvents === 0) {
    return (
      <div className="flex h-full items-center justify-center font-sans text-xs text-slate-400">
        Sin actividad registrada hoy
      </div>
    );
  }

  const peakPoint = peakHour !== null ? points[peakHour] : null;
  const activePoint = hoveredHour !== null ? points[hoveredHour] : null;

  return (
    <div className="relative flex h-full w-full flex-col justify-between">
      <div className="relative min-h-0 flex-1">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={`Gráfico de área de actividad por hora con ${totalEvents} acciones`}
          className="h-full w-full overflow-visible"
        >
          <defs>
            <linearGradient id={gradId} x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#8B7CFF" stopOpacity="0.58" />
              <stop offset="52%" stopColor="#4DA3FF" stopOpacity="0.24" />
              <stop offset="100%" stopColor="#4DA3FF" stopOpacity="0" />
            </linearGradient>

            <linearGradient id={strokeId} x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#8B7CFF" />
              <stop offset="55%" stopColor="#4DA3FF" />
              <stop offset="100%" stopColor="#7CC8FF" />
            </linearGradient>

            <clipPath id={clipId}>
              <motion.rect
                x="0"
                y="0"
                height={height}
                initial={{ width: prefersReducedMotion ? width : 0 }}
                animate={{ width }}
                transition={{
                  duration: prefersReducedMotion ? 0 : 0.7,
                  ease: [0.16, 1, 0.3, 1],
                }}
              />
            </clipPath>
          </defs>

          {/* Líneas guía horizontales tenues */}
          {[0.25, 0.5, 0.75, 1].map((frac) => {
            const gy = padTop + plotH * frac;
            return (
              <line
                key={frac}
                x1={padX}
                x2={width - padX}
                y1={gy}
                y2={gy}
                stroke="rgba(148, 163, 184, 0.12)"
                strokeWidth="1"
              />
            );
          })}

          <g clipPath={`url(#${clipId})`}>
            <path d={areaPath} fill={`url(#${gradId})`} />
            <path
              d={linePath}
              fill="none"
              stroke={`url(#${strokeId})`}
              strokeWidth="2.4"
              strokeLinecap="round"
              style={{
                filter: 'drop-shadow(0 0 6px rgba(77, 163, 255, 0.55))',
              }}
            />
          </g>

          {/* Línea guía vertical al hover */}
          {activePoint && (
            <line
              x1={activePoint.x}
              x2={activePoint.x}
              y1={padTop}
              y2={padTop + plotH}
              stroke="rgba(255, 255, 255, 0.25)"
              strokeDasharray="3 3"
              strokeWidth="1"
            />
          )}

          {/* Marcador del pico */}
          {peakPoint && (
            <g>
              <circle
                cx={peakPoint.x}
                cy={peakPoint.y}
                r="5.5"
                fill="rgba(124, 200, 255, 0.22)"
              />
              <circle
                cx={peakPoint.x}
                cy={peakPoint.y}
                r="3"
                fill="#FFFFFF"
                stroke="#7CC8FF"
                strokeWidth="1.5"
              />
            </g>
          )}

          {/* Punto activo al pasar cursor */}
          {activePoint && (
            <circle
              cx={activePoint.x}
              cy={activePoint.y}
              r="3.5"
              fill="#FFFFFF"
              stroke="#8B7CFF"
              strokeWidth="2"
            />
          )}

          {/* Bandas interactivas invisibles para hover / teclado */}
          {points.map((pt) => {
            const sliceW = plotW / 24;
            return (
              <rect
                key={pt.hour}
                x={pt.x - sliceW / 2}
                y={0}
                width={sliceW}
                height={height}
                fill="transparent"
                tabIndex={0}
                aria-label={`${String(pt.hour).padStart(2, '0')}:00, ${pt.count} acciones`}
                onMouseEnter={() => setHoveredHour(pt.hour)}
                onMouseLeave={() => setHoveredHour(null)}
                onFocus={() => setHoveredHour(pt.hour)}
                onBlur={() => setHoveredHour(null)}
                className="cursor-crosshair focus:outline-none"
              />
            );
          })}
        </svg>

        {/* Etiqueta fija del pico ("21 acciones") */}
        {peakPoint && (
          <div
            style={{
              left: `${Math.min(82, Math.max(18, (peakPoint.x / width) * 100))}%`,
              top: '2px',
            }}
            className="pointer-events-none absolute -translate-x-1/2 whitespace-nowrap rounded-md border border-[#7CC8FF]/35 bg-[#0E1730]/95 px-2 py-0.5 font-mono text-[12px] font-medium text-[#7CC8FF] shadow-md tabular-nums"
          >
            {peakPoint.count} acciones
          </div>
        )}

        {/* Tooltip dinámico al pasar el cursor */}
        {activePoint && (
          <div
            role="tooltip"
            style={{
              left: `${Math.min(80, Math.max(20, (activePoint.x / width) * 100))}%`,
              bottom: '8px',
            }}
            className="pointer-events-none absolute z-20 -translate-x-1/2 whitespace-nowrap rounded-md border border-white/20 bg-[#060b18]/95 px-2.5 py-1 font-mono text-[12px] text-white shadow-xl backdrop-blur-md tabular-nums"
          >
            {String(activePoint.hour).padStart(2, '0')}:00 · {activePoint.count}{' '}
            {activePoint.count === 1 ? 'acción' : 'acciones'}
          </div>
        )}
      </div>

      {/* Eje X cada 6 horas */}
      <div className="mt-1 flex items-center justify-between px-1 font-mono text-[12px] text-[#7D91B8] tabular-nums">
        <span>00h</span>
        <span>06h</span>
        <span>12h</span>
        <span>18h</span>
        <span>23h</span>
      </div>
    </div>
  );
}
