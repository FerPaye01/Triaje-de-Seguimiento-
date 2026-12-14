import React from 'react';

// Barra de progreso de subtareas con forma de "filamento": un tramo por subtarea que se enciende
// con el color de la lámpara al completarse. Sigue la metáfora de la app (escritorio iluminado):
// cada tarea terminada suma luz. Siempre muestra el conteo en texto ("3 de 4"), porque los
// segmentos solos no se entienden como progreso.

interface TaskFilamentProps {
  done: number;
  total: number;
  /** 'dark' sobre fondo oscuro (por defecto), 'light' sobre la tarjeta seleccionada (clara). */
  tone?: 'dark' | 'light';
  /** 'compact' para la tarjeta de la lista, 'full' para el panel de detalle. */
  size?: 'compact' | 'full';
  /** Ocultar el texto cuando el contador ya se muestra en otro sitio (lector de pantalla lo lee igual). */
  showLabel?: boolean;
}

// Con muchas subtareas los segmentos serían demasiado finos: a partir de este número se dibuja
// un solo tramo continuo que se llena proporcionalmente.
const MAX_SEGMENTS = 8;

export function progressLabel(done: number, total: number): string {
  if (total <= 0) return 'Sin tareas';
  if (done >= total) return total === 1 ? 'Tarea hecha' : `Las ${total} tareas hechas`;
  return `${done} de ${total} ${total === 1 ? 'tarea' : 'tareas'}`;
}

export function TaskFilament({
  done,
  total,
  tone = 'dark',
  size = 'compact',
  showLabel = true,
}: TaskFilamentProps) {
  const safeTotal = Math.max(0, Math.floor(total));
  const safeDone = Math.min(Math.max(0, Math.floor(done)), safeTotal);
  const isLight = tone === 'light';
  const isComplete = safeTotal > 0 && safeDone >= safeTotal;
  const pct = safeTotal > 0 ? Math.round((safeDone / safeTotal) * 100) : 0;

  const litColor = isLight ? '#0E1116' : 'var(--lamp-color)';
  const offColor = isLight ? 'rgba(14, 17, 22, 0.14)' : 'rgba(255, 255, 255, 0.11)';
  // Halo solo en fondo oscuro: sobre la tarjeta clara un brillo se ve sucio.
  const glow = isLight
    ? 'none'
    : '0 0 10px 0 color-mix(in srgb, var(--lamp-color) 55%, transparent)';

  const barHeight = size === 'full' ? 6 : 5;
  const textClass = isLight ? 'text-slate-700' : isComplete ? 'text-slate-100' : 'text-slate-300';

  if (safeTotal === 0) {
    return (
      <span className={`font-sans text-[12px] ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
        Sin tareas todavía
      </span>
    );
  }

  const segmented = safeTotal <= MAX_SEGMENTS;

  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={safeTotal}
      aria-valuenow={safeDone}
      aria-valuetext={progressLabel(safeDone, safeTotal)}
      className={`flex w-full min-w-0 items-center ${size === 'full' ? 'gap-3' : 'gap-2.5'}`}
    >
      <div
        aria-hidden="true"
        className={`flex min-w-0 flex-1 items-center ${segmented ? 'gap-[3px]' : ''}`}
        style={{ maxWidth: size === 'full' ? undefined : 132 }}
      >
        {segmented ? (
          Array.from({ length: safeTotal }, (_, idx) => {
            const isLit = idx < safeDone;
            return (
              <span
                key={idx}
                className="min-w-[10px] flex-1 transition-[background-color,box-shadow] duration-300 ease-out motion-reduce:transition-none"
                style={{
                  height: barHeight,
                  // Extremos redondeados solo en los bordes del filamento completo.
                  borderTopLeftRadius: idx === 0 ? 999 : 2,
                  borderBottomLeftRadius: idx === 0 ? 999 : 2,
                  borderTopRightRadius: idx === safeTotal - 1 ? 999 : 2,
                  borderBottomRightRadius: idx === safeTotal - 1 ? 999 : 2,
                  backgroundColor: isLit ? litColor : offColor,
                  boxShadow: isLit ? glow : 'none',
                }}
              />
            );
          })
        ) : (
          <span
            className="relative block w-full overflow-hidden rounded-full"
            style={{ height: barHeight, backgroundColor: offColor }}
          >
            <span
              className="absolute inset-y-0 left-0 rounded-full transition-[width] duration-300 ease-out motion-reduce:transition-none"
              style={{ width: `${pct}%`, backgroundColor: litColor, boxShadow: glow }}
            />
          </span>
        )}
      </div>

      {showLabel && (
      <span
        className={`shrink-0 whitespace-nowrap font-sans tabular-nums ${
          size === 'full' ? 'text-[13px] font-medium' : 'text-[12px]'
        } ${textClass}`}
      >
        {size === 'full' ? progressLabel(safeDone, safeTotal) : `${safeDone}/${safeTotal}`}
      </span>
      )}
    </div>
  );
}
