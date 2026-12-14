import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { RefreshCw, Search } from 'lucide-react';
import { STALLED_THRESHOLD_MINUTES } from '../config/config';
import type { CaseItem, CaseSummary, LampFilter } from '../types/triaje';
import { countCasesByExclusiveBucket, getCaseLampBucket } from '../utils/analytics';
import { CasesList } from '../components/CasesList';
import { CaseDetailPanel } from '../components/CaseDetailPanel';
import { FloatingFilterBar } from '../components/FloatingFilterBar';
import { LightParticlesCanvas } from '../components/LightParticlesCanvas';

const ROTATING_PHRASES = [
  'Optimiza tu tiempo',
  'Visualiza tus patrones',
  'Enfócate',
];

function RotatingCasosTagline() {
  const prefersReducedMotion = useReducedMotion();
  const [phraseIndex, setPhraseIndex] = useState(0);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setPhraseIndex((prev) => (prev + 1) % ROTATING_PHRASES.length);
    }, 5000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div
      className="flex min-h-[42px] items-center overflow-hidden"
      aria-live="polite"
      aria-atomic="true"
    >
      <AnimatePresence mode="wait">
        <motion.p
          key={ROTATING_PHRASES[phraseIndex]}
          initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 5 }}
          animate={{ opacity: 1, y: 0 }}
          exit={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: -5 }}
          transition={{
            duration: prefersReducedMotion ? 0 : 0.45,
            ease: [0.16, 1, 0.3, 1],
          }}
          className="font-editorial text-[26px] font-medium italic leading-[1.15] tracking-[-0.01em] text-slate-100/95 xl:text-[30px]"
        >
          {ROTATING_PHRASES[phraseIndex]}
        </motion.p>
      </AnimatePresence>
    </div>
  );
}

interface CasesViewProps {
  cases: CaseSummary[];
  selectedCaseId: string | null;
  selectedCaseDetail: CaseItem | null;
  isLoadingList: boolean;
  isLoadingDetail: boolean;
  isTriaging: boolean;
  updatingSubtaskId: string | null;
  isUpdatingStatus: boolean;
  detailError: string;
  listError: string;
  lampFilter: LampFilter;
  isMobileSheetOpen: boolean;
  onCloseMobileSheet: () => void;
  onLampFilterChange: (filter: LampFilter) => void;
  onSelectCase: (caseId: string) => void;
  onRefreshCases: () => void;
  onRunTriage: (caseId: string) => void;
  onToggleSubtask: (caseId: string, subtaskId: string, done: true) => void;
  onChangeStatus: (caseId: string, nextStatus: 'resolved') => void;
  onOpenNewCase: () => void;
}

export function CasesView({
  cases,
  selectedCaseId,
  selectedCaseDetail,
  isLoadingList,
  isLoadingDetail,
  isTriaging,
  updatingSubtaskId,
  isUpdatingStatus,
  detailError,
  listError,
  lampFilter,
  isMobileSheetOpen,
  onCloseMobileSheet,
  onLampFilterChange,
  onSelectCase,
  onRefreshCases,
  onRunTriage,
  onToggleSubtask,
  onChangeStatus,
  onOpenNewCase,
}: CasesViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const nowMs = Date.now();

  const counts = useMemo(
    () => countCasesByExclusiveBucket(cases, nowMs, STALLED_THRESHOLD_MINUTES),
    [cases, nowMs]
  );

  const filteredCases = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return cases.filter((c) => {
      if (lampFilter !== 'all') {
        const bucket = getCaseLampBucket(c, nowMs, STALLED_THRESHOLD_MINUTES);
        if (bucket !== lampFilter) return false;
      }

      if (query) {
        const matchesNote = String(c.note || '').toLowerCase().includes(query);
        const matchesId = String(c.caseId || '').toLowerCase().includes(query);
        const spanishPriority =
          c.priority === 'High'
            ? 'alta'
            : c.priority === 'Medium'
            ? 'media'
            : c.priority === 'Low'
            ? 'baja'
            : 'sin triaje';
        const matchesPriority = spanishPriority.includes(query);
        return matchesNote || matchesId || matchesPriority;
      }
      return true;
    });
  }, [cases, lampFilter, searchQuery, nowMs]);

  const hasActiveFilters = lampFilter !== 'all' || searchQuery.trim() !== '';
  const kickerText = `${counts.all} ${counts.all === 1 ? 'CASO' : 'CASOS'} · ${counts.needsAttention} ${
    counts.needsAttention === 1 ? 'REQUIERE' : 'REQUIEREN'
  } ATENCIÓN`;

  return (
    <div className="relative min-h-[calc(100vh-65px)] overflow-x-clip lg:h-[calc(100vh-65px)] lg:overflow-hidden">
      <LightParticlesCanvas
        lampFilter={lampFilter}
        selectedCaseId={selectedCaseId}
      />

      {/* Diseño de 3 columnas: Izquierda (Filtros + frase cursiva abajo-izquierda) | Centro (Scroll propio entre lista y detalle) | Derecha (Detalle + "Casos" fijo en Y) */}
      <div className="relative z-10 mx-auto max-w-[1600px] px-4 py-6 pb-16 sm:px-6 lg:h-full lg:px-8 lg:py-6 xl:px-12">
        <h1 className="sr-only">Casos</h1>

        <div className="grid grid-cols-1 items-start gap-8 lg:h-full lg:grid-cols-[240px_minmax(320px,420px)_minmax(0,1fr)] lg:gap-x-[32px] xl:grid-cols-[260px_clamp(360px,27vw,450px)_minmax(0,1fr)]">
          {/* Columna izquierda: filtros arriba y frase cursiva rotativa cerca de la esquina inferior izquierda */}
          <aside className="min-w-0 space-y-5 lg:flex lg:h-full lg:flex-col lg:justify-between lg:space-y-0">
            <FloatingFilterBar
              lampFilter={lampFilter}
              counts={counts}
              onChangeFilter={onLampFilterChange}
            />

            <div className="rounded-2xl border border-white/[0.08] bg-[#04060c]/45 px-4 py-3 backdrop-blur-md lg:border-transparent lg:bg-transparent lg:px-0 lg:py-1 lg:backdrop-blur-none">
              <RotatingCasosTagline />
            </div>
          </aside>

          {/* Columna central: buscador fijo arriba + lista con barra de scroll propia entre lista y detalle */}
          <div className="min-w-0 lg:flex lg:h-full lg:min-h-0 lg:flex-col">
            <div className="relative flex h-[44px] shrink-0 items-center rounded-xl border border-white/14 bg-slate-950/75 backdrop-blur-md transition-colors focus-within:border-[color:var(--lamp-color)] focus-within:ring-2 focus-within:ring-white/15">
              <Search
                className="pointer-events-none ml-3.5 h-4 w-4 shrink-0 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                aria-label="Buscar casos"
                placeholder="Buscar casos"
                className="h-full min-w-0 flex-1 bg-transparent pl-2.5 pr-12 font-sans text-[14px] text-slate-100 placeholder:text-slate-400 focus:outline-none"
              />
              <button
                type="button"
                onClick={onRefreshCases}
                disabled={isLoadingList}
                aria-label="Actualizar casos"
                title="Actualizar"
                className="absolute right-1.5 inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-300 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--lamp-color)]"
              >
                <RefreshCw
                  className={`h-4 w-4 ${isLoadingList ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
              </button>
            </div>

            <p className="mt-3 shrink-0 font-sans text-[12px] font-medium uppercase tracking-[0.12em] text-slate-400 tabular-nums">
              {kickerText}
            </p>

            {listError && (
              <div
                role="alert"
                className="mt-3 shrink-0 rounded-xl border border-red-400/30 bg-red-950/75 px-4 py-3 text-sm text-red-200 backdrop-blur-md"
              >
                {listError}
              </div>
            )}

            <div
              data-cases-scroll-region="true"
              data-tour="case-list"
              className="nocturne-scroll mt-3.5 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:pr-2"
            >
              {/* Con error de carga no se muestra el estado vacio: no sabemos si hay casos. */}
              {!listError && (
              <CasesList
                cases={filteredCases}
                selectedCaseId={selectedCaseId}
                onSelectCase={onSelectCase}
                isLoading={isLoadingList}
                onOpenNewCase={onOpenNewCase}
                hasActiveFilters={hasActiveFilters}
                onResetFilters={() => {
                  onLampFilterChange('all');
                  setSearchQuery('');
                }}
              />
              )}
            </div>
          </div>

          {/* Columna derecha: panel de detalle + "Casos" gigante fijo en su posición X e Y al fondo */}
          <div className="relative min-w-0 lg:h-full lg:min-h-0">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 z-0 hidden select-none justify-center overflow-visible lg:flex"
              style={{ opacity: 0.5 }}
            >
              <div
                className="relative whitespace-nowrap font-display font-extralight tracking-[-0.04em]"
                style={{
                  fontSize: 'clamp(130px, 14vw, 250px)',
                  lineHeight: 0.85,
                }}
              >
                <span className="casos-backdrop-sharp block">Casos</span>
                <span className="casos-backdrop-blur pointer-events-none absolute inset-0 block">
                  Casos
                </span>
              </div>
            </div>

            <div data-tour="case-detail" className="nocturne-scroll relative z-10 lg:max-h-full lg:overflow-y-auto">
              <CaseDetailPanel
                caseDetail={selectedCaseDetail}
                isLoading={isLoadingDetail}
                isTriaging={isTriaging}
                updatingSubtaskId={updatingSubtaskId}
                isUpdatingStatus={isUpdatingStatus}
                error={detailError}
                onRunTriage={onRunTriage}
                onToggleSubtask={onToggleSubtask}
                onChangeStatus={onChangeStatus}
                isMobileSheetOpen={isMobileSheetOpen}
                onCloseMobileSheet={onCloseMobileSheet}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
