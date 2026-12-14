import React, { useEffect, useId, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Info, LampDesk, Plus } from 'lucide-react';
import { IS_MOCK_MODE } from '../config/config';
import type { ActiveView } from '../types/triaje';

interface TopBarProps {
  activeView: ActiveView;
  onNavigate: (view: ActiveView) => void;
  /** Abre la guía de uso (recorrido de primera visita). */
  onOpenGuide?: () => void;
  onOpenNewCase: () => void;
}

const NAV_ITEMS: Array<{ id: ActiveView; label: string }> = [
  { id: 'cases', label: 'Casos' },
  { id: 'analytics', label: 'Analítica' },
];

export function TopBar({ activeView, onNavigate, onOpenNewCase, onOpenGuide }: TopBarProps) {
  const [hoverOpen, setHoverOpen] = useState(false);
  const [focusOpen, setFocusOpen] = useState(false);
  const [pinnedOpen, setPinnedOpen] = useState(false);
  const tooltipOpen = hoverOpen || focusOpen || pinnedOpen;
  const tooltipId = useId();
  const tooltipWrapRef = useRef<HTMLDivElement>(null);
  const prefersReducedMotion = useReducedMotion();

  useEffect(() => {
    if (!tooltipOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setHoverOpen(false);
        setFocusOpen(false);
        setPinnedOpen(false);
      }
    };

    const handlePointerDown = (event: PointerEvent) => {
      if (
        tooltipWrapRef.current &&
        !tooltipWrapRef.current.contains(event.target as Node)
      ) {
        setHoverOpen(false);
        setFocusOpen(false);
        setPinnedOpen(false);
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('pointerdown', handlePointerDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [tooltipOpen]);

  return (
    <header className="sticky top-0 z-30 border-b border-white/10 bg-[#04060c]/82 backdrop-blur-md">
      <div className="mx-auto flex w-full items-center justify-between gap-2 px-4 py-3.5 sm:gap-8 sm:px-6 lg:px-12">
        {/* Zona 1: Marca en Outfit 300 */}
        <button
          type="button"
          aria-label="Triaje Operativo"
          onClick={() => onNavigate('cases')}
          className="shrink-0 whitespace-nowrap font-display text-[22px] font-light leading-none tracking-[-0.02em] text-white transition-colors hover:text-slate-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--lamp-color)] focus-visible:ring-offset-2 focus-visible:ring-offset-[#04060c] sm:text-[26px]"
        >
          <span className="sm:hidden">Triaje</span>
          <span className="hidden sm:inline">Triaje Operativo</span>
        </button>

        {/* Zona 2: Navegación principal (Casos / Analítica) */}
        <nav aria-label="Navegación principal" className="flex items-center gap-3.5 sm:gap-7">
          {NAV_ITEMS.map((item) => {
            const isActive = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-tour={`nav-${item.id}`}
                onClick={() => onNavigate(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`relative shrink-0 whitespace-nowrap py-1 text-sm font-medium transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--lamp-color)] focus-visible:ring-offset-2 focus-visible:ring-offset-[#04060c] ${
                  isActive ? 'text-white' : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {item.label}
                {isActive && (
                  <motion.span
                    layoutId={prefersReducedMotion ? undefined : 'topbar-active-indicator'}
                    transition={{ duration: prefersReducedMotion ? 0 : 0.25, ease: [0.16, 1, 0.3, 1] }}
                    aria-hidden="true"
                    className="absolute inset-x-0 -bottom-[15px] h-0.5 rounded-full"
                    style={{ backgroundColor: 'var(--lamp-color)' }}
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zona 3: Indicador discreto Demo / API real con tooltip + Acción principal */}
        <div className="flex shrink-0 items-center gap-2 sm:gap-3">
          <div
            ref={tooltipWrapRef}
            className="relative"
            onMouseEnter={() => setHoverOpen(true)}
            onMouseLeave={() => setHoverOpen(false)}
          >
            <button
              type="button"
              aria-describedby={tooltipOpen ? tooltipId : undefined}
              aria-expanded={tooltipOpen}
              onFocus={(e) => {
                if (e.currentTarget.matches(':focus-visible')) {
                  setFocusOpen(true);
                }
              }}
              onBlur={() => {
                setFocusOpen(false);
                setPinnedOpen(false);
              }}
              onClick={() => setPinnedOpen((prev) => !prev)}
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-white/15 bg-white/[0.05] px-2 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:bg-white/10 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--lamp-color)] sm:px-2.5"
            >
              <Info className="h-3.5 w-3.5 shrink-0 text-slate-300" aria-hidden="true" />
              <span>{IS_MOCK_MODE ? 'Demo' : 'API real'}</span>
            </button>

            {tooltipOpen && (
              <div
                id={tooltipId}
                role="tooltip"
                className="glass-panel absolute right-0 top-full z-40 mt-2 w-64 rounded-lg px-3.5 py-2.5 text-xs leading-relaxed text-slate-200"
              >
                {IS_MOCK_MODE
                  ? 'Entorno de demostración con datos locales simulados y sin conexión a servidor real.'
                  : 'Conectado al backend HTTP configurado mediante VITE_API_BASE_URL.'}
              </div>
            )}
          </div>

          {onOpenGuide && (
            <button
              type="button"
              data-tour="guide"
              onClick={onOpenGuide}
              aria-label="Ver la guía de uso"
              title="Guía de uso"
              className="hidden shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-white/15 bg-white/[0.05] px-2.5 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:bg-white/10 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--lamp-color)] sm:inline-flex"
            >
              <LampDesk className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Guía</span>
            </button>
          )}

          <button
            type="button"
            data-tour="new-case"
            onClick={onOpenNewCase}
            aria-label="Nuevo caso"
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-slate-100 px-3 py-2 text-sm font-semibold text-slate-950 transition-colors duration-150 hover:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--lamp-color)] focus-visible:ring-offset-2 focus-visible:ring-offset-[#04060c] sm:px-4"
          >
            <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="sm:hidden">Nuevo</span>
            <span className="hidden sm:inline">Nuevo caso</span>
          </button>
        </div>
      </div>
    </header>
  );
}
