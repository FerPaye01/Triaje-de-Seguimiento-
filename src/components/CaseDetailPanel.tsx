import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Check, CheckCircle2, Copy, Loader2, Sparkles, StickyNote, X } from 'lucide-react';
import type { CaseItem } from '../types/triaje';
import { formatRelativeMinutes, formatShortDateLocal } from '../utils/time';
import { CaseStatusPill, PrioritySignalBars } from './StatusAndPriority';
import { StickyNoteModal } from './StickyNoteModal';

interface CaseDetailContentProps {
  caseDetail: CaseItem | null;
  isLoading: boolean;
  isTriaging: boolean;
  updatingSubtaskId: string | null;
  isUpdatingStatus: boolean;
  error: string;
  onRunTriage: (caseId: string) => void;
  onToggleSubtask: (caseId: string, subtaskId: string, done: true) => void;
  onChangeStatus: (caseId: string, nextStatus: 'resolved') => void;
  onCloseSheet?: () => void;
  onOpenStickyNote: (rect: DOMRect | null) => void;
}

function AnimatedSubtaskCounter({
  caseId,
  completed,
  total,
}: {
  caseId: string;
  completed: number;
  total: number;
}) {
  const prefersReducedMotion = useReducedMotion();
  const [displayValue, setDisplayValue] = useState(
    prefersReducedMotion ? completed : 0
  );
  const prevRef = useRef({ caseId, value: prefersReducedMotion ? completed : 0 });

  useEffect(() => {
    if (prefersReducedMotion) {
      setDisplayValue(completed);
      prevRef.current = { caseId, value: completed };
      return;
    }

    const startValue =
      prevRef.current.caseId === caseId ? prevRef.current.value : 0;
    const endValue = completed;
    prevRef.current = { caseId, value: endValue };

    if (startValue === endValue) {
      setDisplayValue(endValue);
      return;
    }

    const durationMs = 340;
    const startTime = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / durationMs);
      const eased = 1 - Math.pow(1 - progress, 3);
      const next = Math.round(startValue + (endValue - startValue) * eased);
      setDisplayValue(next);
      if (progress < 1) {
        rafId = requestAnimationFrame(tick);
      }
    };

    setDisplayValue(startValue);
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [caseId, completed, prefersReducedMotion]);

  return (
    <span className="inline-flex items-baseline gap-0.5 tabular-nums">
      <span className="font-display text-[22px] font-light leading-none text-white">
        {displayValue}
      </span>
      <span className="font-mono text-[12px] text-slate-400">/{total}</span>
    </span>
  );
}

function AnimatedCheckbox({
  checked,
  disabled,
  onChange,
}: {
  checked: boolean;
  disabled: boolean;
  onChange: () => void;
}) {
  const prefersReducedMotion = useReducedMotion();

  return (
    <span className="relative inline-flex h-[22px] w-[22px] shrink-0 items-center justify-center">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={() => {
          if (!checked && !disabled) {
            onChange();
          }
        }}
        className="peer sr-only"
      />
      <span
        aria-hidden="true"
        style={
          checked
            ? {
                backgroundColor: 'var(--lamp-color)',
                borderColor: 'var(--lamp-color)',
              }
            : undefined
        }
        className={`flex h-[22px] w-[22px] items-center justify-center rounded-[6px] border transition-colors duration-200 peer-focus-visible:ring-2 peer-focus-visible:ring-[color:var(--lamp-color)] peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-[#0b101d] ${
          checked
            ? 'text-[#0E1116]'
            : 'border-white/25 bg-white/[0.04] hover:border-white/45'
        }`}
      >
        <svg
          viewBox="0 0 16 16"
          className="h-3.5 w-3.5"
          fill="none"
          aria-hidden="true"
        >
          <motion.path
            d="M3.5 8.5L6.5 11.5L12.5 4.5"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            initial={false}
            animate={{
              pathLength: checked ? 1 : 0,
              opacity: checked ? 1 : 0,
            }}
            transition={{
              duration: prefersReducedMotion ? 0 : 0.22,
              ease: [0.16, 1, 0.3, 1],
            }}
          />
        </svg>
      </span>
    </span>
  );
}

function CaseDetailInner({
  caseDetail,
  isLoading,
  isTriaging,
  updatingSubtaskId,
  isUpdatingStatus,
  error,
  onRunTriage,
  onToggleSubtask,
  onChangeStatus,
  onCloseSheet,
  onOpenStickyNote,
}: CaseDetailContentProps) {
  const prefersReducedMotion = useReducedMotion();
  const viewNoteBtnRef = useRef<HTMLButtonElement>(null);
  const [copiedDraft, setCopiedDraft] = useState(false);

  useEffect(() => {
    setCopiedDraft(false);
  }, [caseDetail?.caseId]);

  if (isLoading) {
    return (
      <div className="p-6 sm:p-7">
        <div className="animate-pulse space-y-5">
          <div className="flex items-center justify-between">
            <div className="h-6 w-40 rounded-full bg-white/15" />
            <div className="h-11 w-40 rounded-xl bg-white/15" />
          </div>
          <div className="h-9 w-full rounded bg-white/10" />
          <div className="h-4 w-56 rounded bg-white/10" />
          <div className="h-28 w-full rounded-xl bg-white/5" />
        </div>
      </div>
    );
  }

  if (!caseDetail) {
    return (
      <div className="px-6 py-16 text-center">
        <h3 className="font-display text-2xl font-light text-white">
          Selecciona un caso del tablero
        </h3>
      </div>
    );
  }

  const nowMs = Date.now();
  const subtasks = Array.isArray(caseDetail.subtasks) ? caseDetail.subtasks : [];
  const completedCount = subtasks.filter((s) => s.done).length;
  const progressPct =
    subtasks.length > 0 ? Math.round((completedCount / subtasks.length) * 100) : 0;
  const hasTriage = Boolean(caseDetail.triageResult);
  const draftText = caseDetail.triageResult?.customerUpdateDraft || '';
  const isResolved = caseDetail.status === 'resolved';

  const handleCopyDraft = async () => {
    if (!draftText || typeof navigator === 'undefined' || !navigator.clipboard) {
      return;
    }
    try {
      await navigator.clipboard.writeText(draftText);
      setCopiedDraft(true);
      window.setTimeout(() => setCopiedDraft(false), 2000);
    } catch {
      // Portapapeles no disponible
    }
  };

  const blockMotion = (idx: number) =>
    prefersReducedMotion
      ? {
          initial: { opacity: 1, filter: 'blur(0px)', y: 0 },
          animate: { opacity: 1, filter: 'blur(0px)', y: 0 },
          transition: { duration: 0 },
        }
      : {
          initial: { opacity: 0, filter: 'blur(6px)', y: 6 },
          animate: { opacity: 1, filter: 'blur(0px)', y: 0 },
          transition: {
            duration: 0.28,
            delay: idx * 0.05,
            ease: [0.16, 1, 0.3, 1] as const,
          },
        };

  return (
    <section
      key={caseDetail.caseId}
      aria-label={`Detalle del caso ${caseDetail.caseId}`}
      className="divide-y divide-white/[0.1]"
    >
      {/* Bloque a) Cabecera: ID mono + píldora de estado + transición única a resolved */}
      <motion.div {...blockMotion(0)} className="px-6 py-5 sm:px-7">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="font-mono text-[12px] font-semibold text-slate-300 tabular-nums">
              {caseDetail.caseId}
            </span>
            <CaseStatusPill
              status={caseDetail.status}
              updatedAt={caseDetail.updatedAt}
              nowMs={nowMs}
            />
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {isResolved ? (
              <span className="inline-flex h-[40px] items-center gap-1.5 rounded-xl border border-sky-400/25 bg-sky-400/10 px-3.5 font-sans text-[13px] font-medium text-sky-200">
                <CheckCircle2 className="h-4 w-4 text-sky-300" aria-hidden="true" />
                <span>Caso resuelto</span>
              </span>
            ) : (
              <button
                type="button"
                disabled={isUpdatingStatus}
                onClick={() => onChangeStatus(caseDetail.caseId, 'resolved')}
                className="inline-flex h-[44px] items-center justify-center whitespace-nowrap rounded-xl bg-emerald-500 px-4 font-sans text-[14px] font-semibold text-slate-950 transition-colors duration-150 hover:bg-emerald-400 disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--lamp-color)]"
              >
                {isUpdatingStatus ? 'Guardando...' : 'Marcar como resuelto'}
              </button>
            )}

            {onCloseSheet && (
              <button
                type="button"
                onClick={onCloseSheet}
                aria-label="Cerrar detalle del caso"
                className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-white/15 bg-white/5 text-slate-300 transition-colors hover:bg-white/15 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--lamp-color)] lg:hidden"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </motion.div>

      {/* Bloque b) Título en Outfit 300 32px + 1 línea de metadatos con barritas */}
      <motion.div {...blockMotion(1)} className="px-6 py-5 sm:px-7">
        <h2 className="font-display text-[28px] font-light leading-[1.15] tracking-[-0.01em] text-white sm:text-[32px]">
          {caseDetail.note}
        </h2>

        <div className="mt-3 flex flex-wrap items-center gap-2 font-sans text-[13px] text-slate-300 tabular-nums">
          <PrioritySignalBars priority={caseDetail.priority} showLabel />
          <span aria-hidden="true" className="text-slate-500">
            ·
          </span>
          <span>Creado {formatShortDateLocal(caseDetail.createdAt)}</span>
          <span aria-hidden="true" className="text-slate-500">
            ·
          </span>
          <span>Activo {formatRelativeMinutes(caseDetail.updatedAt, nowMs)}</span>
        </div>

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-xl border border-red-400/30 bg-red-950/60 px-4 py-3 text-sm font-medium text-red-200"
          >
            {error}
          </div>
        )}
      </motion.div>

      {/* Bloque c) Fila Triaje: solo permite generar si aún no existe triageResult */}
      <motion.div {...blockMotion(2)} className="px-6 py-4 sm:px-7">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2 text-[14px] font-medium text-white">
            <Sparkles
              className="h-4 w-4 shrink-0 text-[color:var(--lamp-color)]"
              aria-hidden="true"
            />
            <span>{hasTriage ? 'Triaje listo' : 'Sin triaje aplicado'}</span>
          </div>

          {hasTriage ? (
            <span className="font-sans text-[12px] font-medium text-slate-400">
              Resultado guardado
            </span>
          ) : (
            <button
              type="button"
              disabled={isTriaging}
              onClick={() => onRunTriage(caseDetail.caseId)}
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-slate-100 px-4 py-2 text-[14px] font-semibold text-slate-950 transition-colors duration-150 hover:bg-white disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--lamp-color)]"
            >
              {isTriaging ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles className="h-4 w-4" aria-hidden="true" />
              )}
              <span>
                {isTriaging ? 'Generando triaje...' : 'Generar Triaje IA'}
              </span>
            </button>
          )}
        </div>
      </motion.div>

      {/* Bloque d) Borrador como papel adhesivo + botones Ver nota y Copiar apilados al lado */}
      {hasTriage && draftText && (
        <motion.div {...blockMotion(3)} className="px-6 py-5 sm:px-7">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:gap-5">
            <div
              style={{
                backgroundColor: '#F4EBC8',
                transform: 'rotate(-1.2deg)',
                backgroundImage:
                  'repeating-linear-gradient(0deg, rgba(110, 88, 52, 0.04) 0px, rgba(110, 88, 52, 0.04) 1px, transparent 1px, transparent 26px)',
                boxShadow:
                  '0 18px 34px -10px rgba(0, 0, 0, 0.58), 0 6px 14px -4px rgba(85, 58, 18, 0.25), inset 0 1px 0 rgba(255, 255, 255, 0.65)',
              }}
              className="relative min-w-0 flex-1 rounded-[4px] border border-[#D8C894] px-4 pb-4 pt-5 text-[#1B1B1B] sm:max-w-[420px]"
            >
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -top-2.5 left-1/2 h-4 w-16 -translate-x-1/2 rotate-[1.4deg] border border-white/50 bg-white/45 shadow-xs backdrop-blur-xs"
              />

              <span className="block font-hand text-[22px] font-semibold leading-none text-[#2A2115]">
                Borrador para el cliente
              </span>

              <p className="mt-2 line-clamp-2 font-sans text-[14px] leading-relaxed text-[#1B1B1B]/90">
                {draftText}
              </p>
            </div>

            <div className="flex shrink-0 flex-row gap-2.5 sm:w-[156px] sm:flex-col">
              <button
                ref={viewNoteBtnRef}
                type="button"
                onClick={() =>
                  onOpenStickyNote(
                    viewNoteBtnRef.current?.getBoundingClientRect() ?? null
                  )
                }
                className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[#F4EBC8] px-4 font-sans text-[13px] font-semibold text-[#1B1B1B] shadow-sm transition-colors hover:bg-[#FAF2D6] focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--lamp-color)] sm:w-full sm:flex-none"
              >
                <StickyNote className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Ver nota</span>
              </button>

              <button
                type="button"
                onClick={handleCopyDraft}
                className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-white/15 bg-white/[0.08] px-4 font-sans text-[13px] font-medium text-slate-100 backdrop-blur-md transition-colors hover:bg-white/[0.16] hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--lamp-color)] sm:w-full sm:flex-none"
              >
                {copiedDraft ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                    <span>Copiado</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Copiar</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </motion.div>
      )}

      {/* Bloque e) Subtareas: solo permite completar (done: true), no desmarcar */}
      <motion.div {...blockMotion(hasTriage && draftText ? 4 : 3)} className="px-6 py-5 sm:px-7">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-sans text-[14px] font-semibold text-white">
            Subtareas
          </h3>
          <AnimatedSubtaskCounter
            caseId={caseDetail.caseId}
            completed={completedCount}
            total={subtasks.length}
          />
        </div>

        {subtasks.length > 0 && (
          <div
            role="progressbar"
            aria-valuenow={progressPct}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Progreso de subtareas"
            className="mt-2.5 h-[4px] w-full overflow-hidden rounded-full bg-white/10"
          >
            <div
              className="h-full rounded-full transition-all duration-300 ease-out"
              style={{
                width: `${progressPct}%`,
                backgroundColor: 'var(--lamp-color)',
              }}
            />
          </div>
        )}

        {subtasks.length === 0 ? (
          <p className="mt-3 font-sans text-[14px] text-slate-400">
            Sin subtareas asignadas.
          </p>
        ) : (
          <ul className="mt-3.5 divide-y divide-white/[0.08]">
            {subtasks.map((st) => {
              const isBusy = updatingSubtaskId === st.id;
              const isDone = Boolean(st.done);
              return (
                <li key={st.id} className="py-1.5 first:pt-0 last:pb-0">
                  <label
                    className={`flex min-h-[44px] items-center gap-3 rounded-xl px-2 py-1.5 transition-colors ${
                      isDone
                        ? 'cursor-default opacity-90'
                        : 'cursor-pointer hover:bg-white/[0.05]'
                    }`}
                  >
                    <AnimatedCheckbox
                      checked={isDone}
                      disabled={isBusy || isDone}
                      onChange={() => onToggleSubtask(caseDetail.caseId, st.id, true)}
                    />
                    <span className="font-sans text-[14px] leading-snug">
                      <span
                        data-done={isDone ? 'true' : 'false'}
                        className={`subtask-strike ${
                          isDone ? 'text-slate-400' : 'text-slate-100'
                        }`}
                      >
                        {st.text}
                      </span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
      </motion.div>
    </section>
  );
}

interface CaseDetailPanelProps
  extends Omit<CaseDetailContentProps, 'onCloseSheet' | 'onOpenStickyNote'> {
  isMobileSheetOpen: boolean;
  onCloseMobileSheet: () => void;
}

function useIsDesktop() {
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(min-width: 1024px)').matches
      : true
  );

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const update = () => setIsDesktop(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  return isDesktop;
}

export function CaseDetailPanel({
  isMobileSheetOpen,
  onCloseMobileSheet,
  ...props
}: CaseDetailPanelProps) {
  const prefersReducedMotion = useReducedMotion();
  const isDesktop = useIsDesktop();
  const [isStickyOpen, setIsStickyOpen] = useState(false);
  const [noteOriginRect, setNoteOriginRect] = useState<DOMRect | null>(null);
  const desktopPanelRef = useRef<HTMLDivElement>(null);

  const activeCaseId = props.caseDetail?.caseId ?? null;
  React.useEffect(() => {
    setIsStickyOpen(false);
  }, [activeCaseId]);

  const handleOpenStickyNote = (rect: DOMRect | null) => {
    setNoteOriginRect(rect);
    setIsStickyOpen(true);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (prefersReducedMotion || !desktopPanelRef.current) return;
    const rect = desktopPanelRef.current.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    desktopPanelRef.current.style.setProperty('--mx', `${x}px`);
    desktopPanelRef.current.style.setProperty('--my', `${y}px`);
    desktopPanelRef.current.style.setProperty('--glow-opacity', '1');
  };

  const handlePointerLeave = () => {
    if (!desktopPanelRef.current) return;
    desktopPanelRef.current.style.setProperty('--glow-opacity', '0');
  };

  const draftText = props.caseDetail?.triageResult?.customerUpdateDraft || '';

  return (
    <>
      {isDesktop ? (
        <div
          ref={desktopPanelRef}
          onPointerMove={handlePointerMove}
          onPointerLeave={handlePointerLeave}
          style={{
            borderRadius: '28px',
            backdropFilter: 'blur(56px) saturate(165%)',
            WebkitBackdropFilter: 'blur(56px) saturate(165%)',
            background:
              'linear-gradient(145deg, rgba(22, 30, 50, 0.56) 0%, rgba(12, 17, 30, 0.64) 55%, rgba(8, 12, 22, 0.68) 100%)',
            border: '1px solid rgba(255, 255, 255, 0.18)',
            boxShadow:
              'inset 0 1px 0 color-mix(in srgb, var(--lamp-color) 62%, rgba(255, 255, 255, 0.24)), inset 0 0 36px rgba(255, 255, 255, 0.03), 0 32px 72px -16px rgba(0, 0, 0, 0.84)',
          }}
          className="relative overflow-hidden"
        >
          <div
            aria-hidden="true"
            className="frosted-grain pointer-events-none absolute inset-0 z-0 opacity-[0.14] mix-blend-overlay"
          />

          {!prefersReducedMotion && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 z-10 rounded-[28px] transition-opacity duration-200"
              style={{
                opacity: 'var(--glow-opacity, 0)',
                background:
                  'radial-gradient(420px circle at var(--mx, 50%) var(--my, 20%), rgba(255, 255, 255, 0.08), transparent 65%)',
              }}
            />
          )}

          <div className="relative z-0">
            <CaseDetailInner
              {...props}
              onOpenStickyNote={handleOpenStickyNote}
            />
          </div>
        </div>
      ) : (
        <AnimatePresence>
          {isMobileSheetOpen && props.caseDetail && (
            <div className="fixed inset-0 z-40">
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: prefersReducedMotion ? 0 : 0.2 }}
                onClick={onCloseMobileSheet}
                aria-hidden="true"
                className="fixed inset-0 bg-black/75 backdrop-blur-xs"
              />

              <motion.div
                role="dialog"
                aria-modal="true"
                aria-label={`Detalle de ${props.caseDetail.caseId}`}
                initial={
                  prefersReducedMotion
                    ? { opacity: 1, y: 0 }
                    : { opacity: 0.4, y: '100%' }
                }
                animate={{ opacity: 1, y: 0 }}
                exit={
                  prefersReducedMotion
                    ? { opacity: 0, y: 0 }
                    : { opacity: 0.4, y: '100%' }
                }
                transition={{
                  duration: prefersReducedMotion ? 0 : 0.28,
                  ease: [0.16, 1, 0.3, 1],
                }}
                style={{
                  backdropFilter: 'blur(48px) saturate(165%)',
                  WebkitBackdropFilter: 'blur(48px) saturate(165%)',
                  background:
                    'linear-gradient(145deg, rgba(22, 30, 50, 0.72) 0%, rgba(10, 14, 26, 0.84) 100%)',
                  borderTop: '1px solid rgba(255, 255, 255, 0.18)',
                  boxShadow:
                    'inset 0 1px 0 color-mix(in srgb, var(--lamp-color) 60%, transparent)',
                }}
                className="nocturne-scroll fixed inset-x-0 bottom-0 z-50 max-h-[85vh] overflow-y-auto rounded-t-[28px] pb-6"
              >
                <div
                  aria-hidden="true"
                  className="frosted-grain pointer-events-none absolute inset-0 z-0 opacity-[0.12] mix-blend-overlay"
                />
                <div className="sticky top-0 z-10 flex justify-center bg-[#080c16]/85 pb-2 pt-3 backdrop-blur-md">
                  <span
                    aria-hidden="true"
                    className="h-1 w-10 rounded-full bg-white/25"
                  />
                </div>
                <CaseDetailInner
                  {...props}
                  onCloseSheet={onCloseMobileSheet}
                  onOpenStickyNote={handleOpenStickyNote}
                />
              </motion.div>
            </div>
          )}
        </AnimatePresence>
      )}

      <StickyNoteModal
        isOpen={isStickyOpen && Boolean(draftText)}
        draftText={draftText}
        originRect={noteOriginRect}
        onClose={() => setIsStickyOpen(false)}
      />
    </>
  );
}
