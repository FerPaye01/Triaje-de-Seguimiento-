import React from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { ChevronRight } from 'lucide-react';
import type { CaseSummary } from '../types/triaje';
import { formatRelativeMinutes } from '../utils/time';
import { CaseStatusPill, PrioritySignalBars } from './StatusAndPriority';

interface CasesListProps {
  cases: CaseSummary[];
  selectedCaseId: string | null;
  onSelectCase: (caseId: string) => void;
  isLoading: boolean;
  onOpenNewCase: () => void;
  hasActiveFilters: boolean;
  onResetFilters: () => void;
}

export function CasesList({
  cases,
  selectedCaseId,
  onSelectCase,
  isLoading,
  onOpenNewCase,
  hasActiveFilters,
  onResetFilters,
}: CasesListProps) {
  const prefersReducedMotion = useReducedMotion();
  const nowMs = Date.now();

  if (isLoading) {
    return (
      <div className="space-y-3">
        {[1, 2, 3, 4].map((idx) => (
          <div
            key={idx}
            className="animate-pulse rounded-[16px] border border-white/10 bg-white/[0.03] p-4"
          >
            <div className="h-4 w-36 rounded bg-white/10" />
            <div className="mt-3 h-4 w-4/5 rounded bg-white/10" />
            <div className="mt-3 h-2 w-28 rounded bg-white/5" />
          </div>
        ))}
      </div>
    );
  }

  if (cases.length === 0) {
    return (
      <div className="rounded-[16px] border border-white/10 bg-white/[0.03] px-6 py-12 text-center backdrop-blur-md">
        <h3 className="font-display text-lg font-light text-white">
          {hasActiveFilters
            ? 'No hay casos que coincidan con el filtro'
            : 'Todavía no hay casos registrados'}
        </h3>
        <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-slate-300">
          {hasActiveFilters
            ? 'Prueba otro filtro de estado o término de búsqueda.'
            : 'Registra tu primer caso para iniciar el seguimiento.'}
        </p>
        <div className="mt-5">
          {hasActiveFilters ? (
            <button
              type="button"
              onClick={onResetFilters}
              className="rounded-lg border border-white/15 bg-white/10 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-white/15 focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--lamp-color)]"
            >
              Limpiar filtros
            </button>
          ) : (
            <button
              type="button"
              onClick={onOpenNewCase}
              className="rounded-lg bg-slate-100 px-4 py-2 text-sm font-semibold text-slate-950 transition-colors hover:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--lamp-color)]"
            >
              Registrar primer caso
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {cases.map((item, index) => {
        const isSelected = item.caseId === selectedCaseId;
        const hasCounts =
          typeof item.subtasksCount === 'number' &&
          typeof item.subtasksDoneCount === 'number';
        const totalSubtasks = hasCounts ? item.subtasksCount! : 0;
        const doneSubtasks = hasCounts ? item.subtasksDoneCount! : 0;

        return (
          <motion.div
            key={item.caseId}
            initial={
              prefersReducedMotion
                ? { opacity: 1, x: 0 }
                : { opacity: 0, x: -16 }
            }
            animate={{ opacity: 1, x: 0 }}
            transition={{
              duration: prefersReducedMotion ? 0 : 0.28,
              delay: prefersReducedMotion ? 0 : Math.min(index, 8) * 0.06,
              ease: [0.16, 1, 0.3, 1],
            }}
          >
            <button
              type="button"
              data-case-selected={isSelected ? 'true' : undefined}
              onClick={() => onSelectCase(item.caseId)}
              aria-current={isSelected ? 'true' : undefined}
              style={
                isSelected
                  ? {
                      backdropFilter: 'blur(28px) saturate(190%)',
                      WebkitBackdropFilter: 'blur(28px) saturate(190%)',
                      background:
                        'linear-gradient(135deg, rgba(255, 255, 255, 0.90) 0%, rgba(240, 245, 255, 0.78) 52%, rgba(255, 255, 255, 0.88) 100%)',
                      border:
                        '1px solid color-mix(in srgb, var(--lamp-color) 72%, rgba(255, 255, 255, 0.92))',
                      borderLeft: '3px solid var(--lamp-color)',
                      boxShadow:
                        'inset 0 1.5px 0 rgba(255, 255, 255, 0.96), inset 0 -1px 0 rgba(148, 163, 184, 0.35), 0 18px 38px -10px color-mix(in srgb, var(--lamp-color) 52%, transparent), 0 6px 18px -4px rgba(0, 0, 0, 0.45)',
                    }
                  : {
                      backdropFilter: 'blur(26px) saturate(180%) brightness(1.06)',
                      WebkitBackdropFilter:
                        'blur(26px) saturate(180%) brightness(1.06)',
                      background:
                        'linear-gradient(135deg, rgba(255, 255, 255, 0.12) 0%, rgba(255, 255, 255, 0.04) 48%, rgba(255, 255, 255, 0.08) 100%)',
                      border: '1px solid rgba(255, 255, 255, 0.18)',
                      boxShadow:
                        'inset 0 1px 0 rgba(255, 255, 255, 0.30), inset 0 -1px 0 rgba(255, 255, 255, 0.07), 0 10px 28px -10px rgba(0, 0, 0, 0.55)',
                    }
              }
              className={`group relative flex w-full items-center justify-between gap-3 overflow-hidden rounded-[18px] p-4 text-left transition-all duration-[180ms] ease-out focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--lamp-color)] ${
                isSelected
                  ? 'text-[#0E1116] opacity-100'
                  : 'text-slate-200 opacity-90 hover:translate-x-[2px] hover:border-white/30 hover:text-white hover:opacity-100 motion-reduce:hover:translate-x-0'
              }`}
            >
              {/* Reflejo especular líquido en el borde superior */}
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute inset-0 rounded-[18px] transition-opacity duration-200 ${
                  isSelected
                    ? 'opacity-65'
                    : 'opacity-70 group-hover:opacity-100'
                }`}
                style={{
                  background: isSelected
                    ? 'linear-gradient(125deg, rgba(255, 255, 255, 0.45) 0%, rgba(255, 255, 255, 0.08) 38%, transparent 62%)'
                    : 'linear-gradient(125deg, rgba(255, 255, 255, 0.20) 0%, rgba(255, 255, 255, 0.03) 34%, transparent 58%)',
                }}
              />

              <div className="relative z-10 min-w-0 flex-1">
                {/* Nivel 1: píldora de estado + ID mono a la izquierda, 3 barritas de prioridad a la derecha */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <CaseStatusPill
                      status={item.status}
                      updatedAt={item.updatedAt}
                      nowMs={nowMs}
                      tone={isSelected ? 'light' : 'dark'}
                    />
                    <span
                      className={`truncate font-mono text-[12px] font-medium tabular-nums ${
                        isSelected ? 'text-slate-600' : 'text-slate-400'
                      }`}
                    >
                      {item.caseId}
                    </span>
                  </div>

                  <PrioritySignalBars
                    priority={item.priority}
                    tone={isSelected ? 'light' : 'dark'}
                  />
                </div>

                {/* Nivel 2: título del caso, Geist 15px peso 500, máx. 2 líneas */}
                <p
                  className={`mt-2.5 line-clamp-2 font-sans text-[15px] font-medium leading-snug ${
                    isSelected
                      ? 'text-[#0E1116]'
                      : 'text-slate-100 group-hover:text-white'
                  }`}
                >
                  {item.note}
                </p>

                {/* Nivel 3: progreso en segmentos de 22x4px a la izquierda + tiempo a la derecha */}
                <div className="mt-3 flex items-center justify-between gap-3">
                  {hasCounts ? (
                    totalSubtasks > 0 ? (
                      <div
                        role="img"
                        aria-label={`${doneSubtasks} de ${totalSubtasks} subtareas completadas`}
                        className="flex flex-wrap items-center gap-1.5"
                      >
                        {Array.from({ length: totalSubtasks }, (_, idx) => {
                          const isDone = idx < doneSubtasks;
                          return (
                            <span
                              key={idx}
                              aria-hidden="true"
                              className="h-[4px] w-[22px] rounded-full transition-colors duration-200"
                              style={{
                                backgroundColor: isDone
                                  ? isSelected
                                    ? '#0E1116'
                                    : 'var(--lamp-color)'
                                  : isSelected
                                  ? 'rgba(14, 17, 22, 0.18)'
                                  : 'rgba(255, 255, 255, 0.15)',
                              }}
                            />
                          );
                        })}
                      </div>
                    ) : (
                      <span
                        className={`font-sans text-[12px] ${
                          isSelected ? 'text-slate-600' : 'text-slate-400'
                        }`}
                      >
                        Sin subtareas
                      </span>
                    )
                  ) : (
                    <span
                      className={`font-sans text-[12px] ${
                        isSelected ? 'text-slate-600' : 'text-slate-500'
                      }`}
                    >
                      Cargando subtareas...
                    </span>
                  )}

                  <span
                    className={`shrink-0 whitespace-nowrap font-sans text-[12px] tabular-nums ${
                      isSelected ? 'text-slate-600' : 'text-slate-400'
                    }`}
                  >
                    {formatRelativeMinutes(item.updatedAt, nowMs)}
                  </span>
                </div>
              </div>

              {isSelected && (
                <ChevronRight
                  className="relative z-10 h-4 w-4 shrink-0 text-[#0E1116]"
                  aria-hidden="true"
                />
              )}
            </button>
          </motion.div>
        );
      })}
    </div>
  );
}
