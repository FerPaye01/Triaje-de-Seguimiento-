import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useReducedMotion } from 'motion/react';

// Recorrido guiado de primera visita.
//
// Metáfora: la app es un escritorio nocturno iluminado por una lámpara. En el recorrido, la luz
// de la lámpara "enfoca" una parte de la pantalla (el resto se oscurece) y una nota adhesiva
// —el mismo papel del "Borrador para el cliente"— explica ese paso, con una flecha a mano que
// apunta a lo iluminado.
//
// Los objetivos se marcan en el DOM con data-tour="<id>". Si un objetivo no está visible (por
// ejemplo, el panel de detalle en móvil), la nota se muestra centrada y sin flecha.

export const GUIDE_STORAGE_KEY = 'triaje.guia.v1';

export interface GuideStep {
  id: string;
  /** Lista de data-tour candidatos, en orden de preferencia. Vacía = nota centrada. */
  targets: string[];
  title: string;
  body: string;
}

export const GUIDE_STEPS: GuideStep[] = [
  {
    id: 'welcome',
    targets: [],
    title: '¿Primera vez por aquí?',
    body: 'En un minuto te muestro cómo llevar un caso de principio a fin.',
  },
  {
    id: 'new-case',
    targets: ['new-case'],
    title: 'Empieza por un caso',
    body: 'Pulsa «Nuevo caso» y escribe qué pasó, como se lo contarías a un compañero. Por ejemplo: «me cobraron dos veces».',
  },
  {
    id: 'case-list',
    targets: ['case-list'],
    title: 'Tus casos viven aquí',
    body: 'Cada tarjeta muestra el estado y la prioridad. Su barra se enciende con cada tarea terminada.',
  },
  {
    id: 'triage',
    targets: ['triage', 'case-detail'],
    title: 'Deja que la IA ordene el trabajo',
    body: 'Abre un caso y pulsa «Generar triaje IA»: propone la prioridad, los pasos a seguir y un borrador de respuesta para el cliente.',
  },
  {
    id: 'analytics',
    targets: ['nav-analytics'],
    title: 'Revisa tu jornada',
    body: 'En Analítica ves qué casos se quedaron quietos, cuántas veces saltaste entre casos y cuánto avanzaste sin interrupciones.',
  },
  {
    id: 'done',
    targets: ['guide'],
    title: 'Eso es todo',
    body: 'Si necesitas la guía otra vez, está en este botón.',
  },
];

// ---------------------------------------------------------------------------------------------
// Persistencia "ya la vio" (localStorage puede no existir o lanzar en algunos contextos).

function readSeen(): boolean {
  try {
    return window.localStorage.getItem(GUIDE_STORAGE_KEY) === 'vista';
  } catch {
    return false;
  }
}

function writeSeen(): void {
  try {
    window.localStorage.setItem(GUIDE_STORAGE_KEY, 'vista');
  } catch {
    // Sin almacenamiento: la guía volverá a ofrecerse en la próxima visita. Es aceptable.
  }
}

/** Abre la guía automáticamente en la primera visita y permite reabrirla a mano. */
export function useFirstVisitGuide() {
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || readSeen()) return;
    // Pequeña espera para que la lista y el panel ya estén montados y medibles.
    const timer = window.setTimeout(() => setIsOpen(true), 700);
    return () => window.clearTimeout(timer);
  }, []);

  const open = useCallback(() => setIsOpen(true), []);
  const close = useCallback(() => {
    writeSeen();
    setIsOpen(false);
  }, []);

  return { isOpen, open, close };
}

// ---------------------------------------------------------------------------------------------
// Geometría (funciones puras, probadas en GuidedTour.test.tsx).

export interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export type Side = 'below' | 'above' | 'right' | 'left' | 'center';

export interface Layout {
  side: Side;
  note: { top: number; left: number };
  /** Puntos de la flecha: inicio (en la nota), control (curva) y fin (junto al objetivo). */
  arrow: { from: [number, number]; ctrl: [number, number]; to: [number, number] } | null;
}

const EDGE = 16; // margen mínimo a los bordes de la ventana
const GAP = 72; // espacio entre nota y objetivo, donde vive la flecha

const clamp = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), Math.max(min, max));

export function computeLayout(
  target: Rect | null,
  note: { width: number; height: number },
  viewport: { width: number; height: number }
): Layout {
  const centered: Layout = {
    side: 'center',
    note: {
      top: clamp((viewport.height - note.height) / 2, EDGE, viewport.height - note.height - EDGE),
      left: clamp((viewport.width - note.width) / 2, EDGE, viewport.width - note.width - EDGE),
    },
    arrow: null,
  };

  // Sin objetivo o pantalla estrecha: nota centrada, sin flecha.
  if (!target || viewport.width < 640) {
    if (target && viewport.width < 640) {
      // En móvil, la nota abajo para no tapar lo iluminado.
      return {
        side: 'center',
        note: {
          top: viewport.height - note.height - EDGE,
          left: clamp((viewport.width - note.width) / 2, EDGE, viewport.width - note.width - EDGE),
        },
        arrow: null,
      };
    }
    return centered;
  }

  const cx = target.left + target.width / 2;
  const cy = target.top + target.height / 2;
  const space = {
    below: viewport.height - (target.top + target.height),
    above: target.top,
    right: viewport.width - (target.left + target.width),
    left: target.left,
  };

  const fits = {
    below: space.below >= note.height + GAP + EDGE,
    above: space.above >= note.height + GAP + EDGE,
    right: space.right >= note.width + GAP + EDGE,
    left: space.left >= note.width + GAP + EDGE,
  };

  const order: Array<Exclude<Side, 'center'>> = ['below', 'right', 'left', 'above'];
  const side = order.find((s) => fits[s]);
  if (!side) return centered;

  // La nota se desplaza un poco respecto del centro del objetivo para que la flecha haga curva.
  const SHIFT = 56;
  let top = 0;
  let left = 0;
  let from: [number, number];
  let to: [number, number];

  if (side === 'below' || side === 'above') {
    const preferLeft = cx > viewport.width / 2;
    left = clamp(
      cx - note.width / 2 + (preferLeft ? -SHIFT : SHIFT),
      EDGE,
      viewport.width - note.width - EDGE
    );
    if (side === 'below') {
      top = target.top + target.height + GAP;
      from = [clamp(cx, left + 28, left + note.width - 28), top - 6];
      to = [cx, target.top + target.height + 10];
    } else {
      top = target.top - GAP - note.height;
      from = [clamp(cx, left + 28, left + note.width - 28), top + note.height + 6];
      to = [cx, target.top - 10];
    }
  } else {
    top = clamp(cy - note.height / 2 + SHIFT / 2, EDGE, viewport.height - note.height - EDGE);
    if (side === 'right') {
      left = target.left + target.width + GAP;
      from = [left - 6, clamp(cy, top + 28, top + note.height - 28)];
      to = [target.left + target.width + 10, cy];
    } else {
      left = target.left - GAP - note.width;
      from = [left + note.width + 6, clamp(cy, top + 28, top + note.height - 28)];
      to = [target.left - 10, cy];
    }
  }

  // Control de la curva: punto medio desplazado en perpendicular (trazo de lápiz, no regla).
  const mx = (from[0] + to[0]) / 2;
  const my = (from[1] + to[1]) / 2;
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const len = Math.hypot(dx, dy) || 1;
  const bend = Math.min(36, len * 0.35);
  const ctrl: [number, number] = [mx + (-dy / len) * bend, my + (dx / len) * bend];

  return { side, note: { top, left }, arrow: { from, ctrl, to } };
}

/** Las dos rayitas de la punta de flecha, según la tangente al final de la curva. */
export function arrowHeadPath(ctrl: [number, number], to: [number, number], size = 12): string {
  const angle = Math.atan2(to[1] - ctrl[1], to[0] - ctrl[0]);
  const spread = (28 * Math.PI) / 180;
  const a1 = angle + Math.PI - spread;
  const a2 = angle + Math.PI + spread;
  const p1 = [to[0] + Math.cos(a1) * size, to[1] + Math.sin(a1) * size];
  const p2 = [to[0] + Math.cos(a2) * size, to[1] + Math.sin(a2) * size];
  return `M ${p1[0].toFixed(1)} ${p1[1].toFixed(1)} L ${to[0].toFixed(1)} ${to[1].toFixed(1)} L ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
}

// ---------------------------------------------------------------------------------------------

function findTarget(ids: string[]): HTMLElement | null {
  for (const id of ids) {
    const nodes = document.querySelectorAll<HTMLElement>(`[data-tour="${id}"]`);
    for (const node of Array.from(nodes)) {
      const r = node.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) return node;
    }
  }
  return null;
}

const SPOT_PAD = 8;

interface GuidedTourProps {
  isOpen: boolean;
  onClose: () => void;
  /** Se llama al entrar en cada paso (p. ej. para volver a la vista de Casos). */
  onStep?: (step: GuideStep) => void;
}

export function GuidedTour({ isOpen, onClose, onStep }: GuidedTourProps) {
  const prefersReducedMotion = useReducedMotion();
  const [stepIndex, setStepIndex] = useState(0);
  const [targetRect, setTargetRect] = useState<Rect | null>(null);
  const [noteSize, setNoteSize] = useState({ width: 340, height: 200 });
  const [viewport, setViewport] = useState({ width: 1280, height: 800 });
  const noteRef = useRef<HTMLDivElement>(null);
  const primaryRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  const step = GUIDE_STEPS[stepIndex];
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === GUIDE_STEPS.length - 1;
  // El paso de bienvenida no cuenta: "1 de 5" empieza en el primer paso con objetivo.
  const countedTotal = GUIDE_STEPS.length - 1;

  useEffect(() => {
    if (isOpen) {
      returnFocusRef.current = document.activeElement as HTMLElement | null;
      setStepIndex(0);
    } else if (returnFocusRef.current) {
      returnFocusRef.current.focus?.();
      returnFocusRef.current = null;
    }
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) onStep?.(step);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, stepIndex]);

  const measure = useCallback(() => {
    setViewport({ width: window.innerWidth, height: window.innerHeight });
    const el = step.targets.length > 0 ? findTarget(step.targets) : null;
    if (el) {
      const r = el.getBoundingClientRect();
      setTargetRect({
        top: r.top - SPOT_PAD,
        left: r.left - SPOT_PAD,
        width: r.width + SPOT_PAD * 2,
        height: r.height + SPOT_PAD * 2,
      });
    } else {
      setTargetRect(null);
    }
    if (noteRef.current) {
      const n = noteRef.current.getBoundingClientRect();
      setNoteSize({ width: n.width, height: n.height });
    }
  }, [step]);

  // Al cambiar de paso: llevar el objetivo a la vista y medir (dos frames, por si cambió la vista).
  useLayoutEffect(() => {
    if (!isOpen) return;
    const el = step.targets.length > 0 ? findTarget(step.targets) : null;
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    measure();
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      measure();
      raf2 = requestAnimationFrame(measure);
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [isOpen, stepIndex, measure, step]);

  useEffect(() => {
    if (!isOpen) return;
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [isOpen, measure]);

  useEffect(() => {
    if (isOpen) primaryRef.current?.focus();
  }, [isOpen, stepIndex]);

  const next = () => (isLast ? onClose() : setStepIndex((i) => i + 1));
  const prev = () => setStepIndex((i) => Math.max(0, i - 1));

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key === 'ArrowRight') next();
    if (event.key === 'ArrowLeft' && !isFirst) prev();
    // Trampa de foco simple dentro de la nota.
    if (event.key === 'Tab' && noteRef.current) {
      const focusables = Array.from(
        noteRef.current.querySelectorAll<HTMLElement>('button:not(:disabled)')
      );
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  };

  if (!isOpen) return null;

  const layout = computeLayout(targetRect, noteSize, viewport);
  const animate = !prefersReducedMotion;
  const titleId = `guia-titulo-${step.id}`;
  const bodyId = `guia-texto-${step.id}`;

  return (
    <div className="fixed inset-0 z-[60]" onKeyDown={onKeyDown}>
      {/* Capa que bloquea clics al fondo mientras dura la guía. */}
      <div className="absolute inset-0" aria-hidden="true" />

      {/* Luz de la lámpara: oscurece todo menos el objetivo. */}
      {targetRect ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute rounded-[16px]"
          style={{
            top: targetRect.top,
            left: targetRect.left,
            width: targetRect.width,
            height: targetRect.height,
            boxShadow:
              '0 0 0 200vmax rgba(3, 5, 11, 0.76), 0 0 0 1.5px color-mix(in srgb, var(--lamp-color) 75%, transparent), 0 0 56px 10px color-mix(in srgb, var(--lamp-color) 28%, transparent)',
            transition: animate
              ? 'top 380ms cubic-bezier(0.16,1,0.3,1), left 380ms cubic-bezier(0.16,1,0.3,1), width 380ms cubic-bezier(0.16,1,0.3,1), height 380ms cubic-bezier(0.16,1,0.3,1)'
              : 'none',
          }}
        />
      ) : (
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[rgba(3,5,11,0.76)]" />
      )}

      {/* Flecha a mano entre la nota y el objetivo. */}
      {layout.arrow && (
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
        >
          <g
            key={step.id}
            fill="none"
            stroke="var(--lamp-color)"
            strokeWidth={2.25}
            strokeLinecap="round"
            strokeLinejoin="round"
            style={{ filter: 'drop-shadow(0 0 6px color-mix(in srgb, var(--lamp-color) 45%, transparent))' }}
          >
            <path
              className={animate ? 'guia-trazo' : undefined}
              pathLength={1}
              d={`M ${layout.arrow.from[0]} ${layout.arrow.from[1]} Q ${layout.arrow.ctrl[0]} ${layout.arrow.ctrl[1]} ${layout.arrow.to[0]} ${layout.arrow.to[1]}`}
            />
            <path
              className={animate ? 'guia-punta' : undefined}
              d={arrowHeadPath(layout.arrow.ctrl, layout.arrow.to)}
            />
          </g>
        </svg>
      )}

      {/* Nota adhesiva con la explicación del paso. */}
      <div
        ref={noteRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        className="absolute w-[min(340px,calc(100vw-32px))] rounded-[4px] border border-[#D8C894] px-5 pb-4 pt-6 text-[#1B1B1B]"
        style={{
          top: layout.note.top,
          left: layout.note.left,
          backgroundColor: '#F4EBC8',
          backgroundImage:
            'repeating-linear-gradient(0deg, rgba(110, 88, 52, 0.045) 0px, rgba(110, 88, 52, 0.045) 1px, transparent 1px, transparent 26px)',
          boxShadow:
            '0 22px 40px -12px rgba(0, 0, 0, 0.7), 0 6px 14px -4px rgba(85, 58, 18, 0.3), inset 0 1px 0 rgba(255, 255, 255, 0.65)',
          transform: `rotate(${layout.side === 'center' ? -0.6 : stepIndex % 2 === 0 ? -1.1 : 0.9}deg)`,
          transition: animate
            ? 'top 380ms cubic-bezier(0.16,1,0.3,1), left 380ms cubic-bezier(0.16,1,0.3,1)'
            : 'none',
        }}
      >
        {/* Cinta adhesiva */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-2.5 left-1/2 h-4 w-16 -translate-x-1/2 rotate-[1.4deg] border border-white/50 bg-white/45"
        />

        {!isFirst && (
          <p className="font-sans text-[12px] font-medium text-[#7A6640] tabular-nums">
            {stepIndex} de {countedTotal}
          </p>
        )}

        <h2
          id={titleId}
          className={`font-hand text-[27px] font-semibold leading-[1.05] text-[#2A2115] ${isFirst ? '' : 'mt-1'}`}
        >
          {step.title}
        </h2>
        <p id={bodyId} className="mt-2 font-sans text-[14px] leading-relaxed text-[#1B1B1B]/90">
          {step.body}
        </p>

        <div className="mt-4 flex items-center justify-between gap-3">
          {isFirst ? (
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg px-1 py-2 font-sans text-[13px] font-medium text-[#5C4C2E] underline-offset-4 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1B1B1B]/40"
            >
              Ya sé usarla
            </button>
          ) : (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={prev}
                className="rounded-lg px-2 py-2 font-sans text-[13px] font-medium text-[#5C4C2E] hover:bg-[#1B1B1B]/[0.06] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1B1B1B]/40"
              >
                Anterior
              </button>
              {!isLast && (
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg px-2 py-2 font-sans text-[13px] font-medium text-[#5C4C2E]/80 hover:bg-[#1B1B1B]/[0.06] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1B1B1B]/40"
                >
                  Saltar guía
                </button>
              )}
            </div>
          )}

          <button
            ref={primaryRef}
            type="button"
            onClick={next}
            className="rounded-lg bg-[#1B1B1B] px-4 py-2 font-sans text-[13px] font-semibold text-[#F4EBC8] transition-colors hover:bg-[#2A2115] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1B1B1B]/50 focus-visible:ring-offset-2 focus-visible:ring-offset-[#F4EBC8]"
          >
            {isFirst ? 'Muéstrame cómo' : isLast ? 'Empezar a trabajar' : 'Siguiente'}
          </button>
        </div>
      </div>
    </div>
  );
}
