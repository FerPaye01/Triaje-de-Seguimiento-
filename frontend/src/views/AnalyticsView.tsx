import React from 'react';
import { STALLED_THRESHOLD_MINUTES } from '../config/config';
import type {
  AnalyticsIndicators,
  CaseSummary,
  RecommendationsResponse,
} from '../types/triaje';
import { isCaseStalled } from '../utils/analytics';
import { LaptopStage } from '../components/LaptopStage';
import { LaptopAnalyticsScreen } from '../components/LaptopAnalyticsScreen';
import {
  BottlenecksPanel,
  StalledCasesFloatingPanel,
  SuggestionsStickyColumn,
} from '../components/AnalyticsSidePanels';

interface AnalyticsViewProps {
  analytics: AnalyticsIndicators | null;
  cases: CaseSummary[];
  isLoadingAnalytics: boolean;
  analyticsError: string;
  recommendationsData: RecommendationsResponse | null;
  isLoadingRecommendations: boolean;
  recommendationsError: string;
  onRefreshAnalytics: () => void;
  onGenerateRecommendations: () => void;
  onOpenCaseFromAnalytics: (caseId: string) => void;
}

export function AnalyticsView({
  analytics,
  cases,
  isLoadingAnalytics,
  analyticsError,
  recommendationsData,
  isLoadingRecommendations,
  recommendationsError,
  onGenerateRecommendations,
  onOpenCaseFromAnalytics,
}: AnalyticsViewProps) {
  const nowMs = Date.now();
  const threshold =
    analytics?.resolvedVsStalled?.thresholdMinutes || STALLED_THRESHOLD_MINUTES;
  const stalledCases = cases.filter((c) => isCaseStalled(c, nowMs, threshold));

  const topBackdrop = (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 top-0 z-0 flex select-none justify-center overflow-hidden"
      style={{ opacity: 0.6 }}
    >
      <div
        className="relative whitespace-nowrap font-display font-extralight tracking-[-0.04em]"
        style={{
          fontSize: 'clamp(124px, 14vw, 256px)',
          lineHeight: 0.86,
        }}
      >
        <span className="analitica-backdrop-sharp block">Analítica</span>
        <span className="analitica-backdrop-blur pointer-events-none absolute inset-0 block">
          Analítica
        </span>
      </div>
    </div>
  );

  return (
    <LaptopStage
      topBackdrop={topBackdrop}
      leftPanel={
        <div className="space-y-4">
          <BottlenecksPanel bottlenecks={analytics?.bottlenecks} />
          <SuggestionsStickyColumn
            recommendationsData={recommendationsData}
            isLoading={isLoadingRecommendations}
            error={recommendationsError}
          />
        </div>
      }
      rightPanel={
        <StalledCasesFloatingPanel
          stalledCases={stalledCases}
          nowMs={nowMs}
          onOpenCase={onOpenCaseFromAnalytics}
        />
      }
      footer={
        <footer
          aria-label="Contexto de Analítica"
          className="border-t border-white/[0.08] pt-3.5 text-center"
        >
          <p className="font-sans text-[13px] leading-relaxed text-slate-400">
            Esta pantalla compara el total de casos resueltos con los casos abiertos estancados tras {threshold} minutos sin avance y, para la jornada de hoy ({analytics?.displayTimezone || 'America/Bogota'}), mide episodios de dispersión, cuenta bloques continuos de subtareas y muestra la actividad por hora. Con esos números se generan 3 recomendaciones.
          </p>
        </footer>
      }
    >
      <LaptopAnalyticsScreen
        analytics={analytics}
        cases={cases}
        isLoadingAnalytics={isLoadingAnalytics}
        analyticsError={analyticsError}
        isLoadingRecommendations={isLoadingRecommendations}
        hasRecommendations={Boolean(
          recommendationsData?.recommendations?.length
        )}
        onGenerateRecommendations={onGenerateRecommendations}
      />
    </LaptopStage>
  );
}
