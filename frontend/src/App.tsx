import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getLampPalette } from './config/config';
import { apiClient, generateIdempotencyKey, generateIdempotentEventId } from './services/api';
import type {
  ActiveView,
  AnalyticsIndicators,
  CaseItem,
  CaseSummary,
  LampFilter,
  RecommendationsResponse,
} from './types/triaje';
import { nowUtcIso } from './utils/time';
import { PhotographicStage } from './components/PhotographicStage';
import { TopBar } from './components/TopBar';
import { NewCaseModal } from './components/NewCaseModal';
import { CasesView } from './views/CasesView';
import { AnalyticsView } from './views/AnalyticsView';

export default function App() {
  const [activeView, setActiveView] = useState<ActiveView>('cases');
  const [lampFilter, setLampFilter] = useState<LampFilter>('all');

  const [rawCases, setRawCases] = useState<CaseSummary[]>([]);
  const [caseDetailsById, setCaseDetailsById] = useState<Record<string, CaseItem>>({});
  const caseDetailsRef = useRef<Record<string, CaseItem>>({});
  caseDetailsRef.current = caseDetailsById;

  const [isLoadingList, setIsLoadingList] = useState(true);
  const [listError, setListError] = useState('');

  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(null);
  const [selectedCaseDetail, setSelectedCaseDetail] = useState<CaseItem | null>(null);
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [isMobileSheetOpen, setIsMobileSheetOpen] = useState(false);

  const [isNewCaseOpen, setIsNewCaseOpen] = useState(false);
  const [isCreatingCase, setIsCreatingCase] = useState(false);
  const [isTriaging, setIsTriaging] = useState(false);
  const [updatingSubtaskId, setUpdatingSubtaskId] = useState<string | null>(null);
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false);

  const [analytics, setAnalytics] = useState<AnalyticsIndicators | null>(null);
  const [isLoadingAnalytics, setIsLoadingAnalytics] = useState(false);
  const [analyticsError, setAnalyticsError] = useState('');

  const [recommendationsData, setRecommendationsData] =
    useState<RecommendationsResponse | null>(null);
  const [isLoadingRecommendations, setIsLoadingRecommendations] = useState(false);
  const [recommendationsError, setRecommendationsError] = useState('');

  // Clave de idempotencia de la creación en curso: si POST /cases falla (p. ej. la respuesta se
  // pierde) y el usuario reintenta la MISMA nota, se reutiliza la clave y el backend devuelve el
  // caso ya creado en lugar de duplicarlo. Se descarta al crear con éxito o al cambiar la nota.
  const pendingCreateRef = useRef<{ note: string; key: string } | null>(null);

  // Conserva eventId y occurredAt si se reintenta la emisión de un mismo cambio de caso
  const pendingContextSwitchRef = useRef<{
    caseId: string;
    eventId: string;
    occurredAt: string;
  } | null>(null);

  const activeLamp = getLampPalette(lampFilter);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.style.setProperty('--lamp-color', activeLamp.color);
    }
  }, [activeLamp.color]);

  const cacheCaseDetail = useCallback((detail: CaseItem) => {
    setCaseDetailsById((prev) => ({
      ...prev,
      [detail.caseId]: detail,
    }));
  }, []);

  const hydrateMissingDetails = useCallback(async (list: CaseSummary[]) => {
    const missingIds = list
      .map((item) => item.caseId)
      .filter((id) => !caseDetailsRef.current[id]);

    if (missingIds.length === 0) return;

    const results = await Promise.allSettled(
      missingIds.map((id) => apiClient.getCase(id))
    );

    const fetched: Record<string, CaseItem> = {};
    for (const res of results) {
      if (res.status === 'fulfilled' && res.value) {
        fetched[res.value.caseId] = res.value;
      }
    }

    if (Object.keys(fetched).length > 0) {
      setCaseDetailsById((prev) => ({ ...prev, ...fetched }));
    }
  }, []);

  const loadCases = useCallback(async () => {
    setIsLoadingList(true);
    setListError('');
    try {
      const list = await apiClient.listCases();
      const safeList = Array.isArray(list) ? list : [];
      setRawCases(safeList);
      void hydrateMissingDetails(safeList);
    } catch (err) {
      setRawCases([]);
      setListError(
        err instanceof Error ? err.message : 'No se pudieron cargar los casos.'
      );
    } finally {
      setIsLoadingList(false);
    }
  }, [hydrateMissingDetails]);

  // Enriquece CaseSummary en el cliente con los conteos calculados desde GET /cases/{caseId}
  const cases = useMemo<CaseSummary[]>(() => {
    return rawCases.map((item) => {
      const detail = caseDetailsById[item.caseId];
      if (!detail) return item;
      const subtasks = Array.isArray(detail.subtasks) ? detail.subtasks : [];
      return {
        ...item,
        subtasksCount: subtasks.length,
        subtasksDoneCount: subtasks.filter((s) => s.done).length,
      };
    });
  }, [rawCases, caseDetailsById]);

  const loadAnalytics = useCallback(async () => {
    setIsLoadingAnalytics(true);
    setAnalyticsError('');
    try {
      const data = await apiClient.getAnalytics();
      setAnalytics(data);
    } catch (err) {
      setAnalytics(null);
      setAnalyticsError(
        err instanceof Error
          ? err.message
          : 'No se pudieron calcular los indicadores.'
      );
    } finally {
      setIsLoadingAnalytics(false);
    }
  }, []);

  useEffect(() => {
    loadCases();
    loadAnalytics();
  }, [loadCases, loadAnalytics]);

  const handleSelectCase = async (caseId: string) => {
    const isSwitchingCase = caseId !== selectedCaseId;
    setSelectedCaseId(caseId);
    setDetailError('');
    setIsLoadingDetail(true);
    setIsMobileSheetOpen(
      typeof window !== 'undefined' ? window.innerWidth < 1024 : false
    );

    try {
      const detail = await apiClient.getCase(caseId);
      setSelectedCaseDetail(detail);
      cacheCaseDetail(detail);

      if (isSwitchingCase) {
        const existingPending =
          pendingContextSwitchRef.current?.caseId === caseId
            ? pendingContextSwitchRef.current
            : {
                caseId,
                eventId: generateIdempotentEventId(),
                occurredAt: nowUtcIso(),
              };
        pendingContextSwitchRef.current = existingPending;

        try {
          await apiClient.emitContextSwitch(caseId, {
            eventId: existingPending.eventId,
            occurredAt: existingPending.occurredAt,
          });
          pendingContextSwitchRef.current = null;
          if (activeView === 'analytics') {
            loadAnalytics();
          }
        } catch {
          // Mantiene pendingContextSwitchRef para reintento idempotente
        }
      }
    } catch (err) {
      setSelectedCaseDetail(null);
      setDetailError(
        err instanceof Error ? err.message : 'No se pudo cargar el detalle del caso.'
      );
    } finally {
      setIsLoadingDetail(false);
    }
  };

  const handleCreateCase = async (note: string) => {
    setIsCreatingCase(true);
    try {
      if (!pendingCreateRef.current || pendingCreateRef.current.note !== note) {
        pendingCreateRef.current = { note, key: generateIdempotencyKey() };
      }
      const created = await apiClient.createCase(note, {
        idempotencyKey: pendingCreateRef.current.key,
      });
      pendingCreateRef.current = null;
      setSelectedCaseId(created.caseId);
      setSelectedCaseDetail(created);
      cacheCaseDetail(created);
      setDetailError('');
      setActiveView('cases');
      setLampFilter('all');
      setIsMobileSheetOpen(
        typeof window !== 'undefined' ? window.innerWidth < 1024 : false
      );
      await Promise.all([loadCases(), loadAnalytics()]);
    } finally {
      setIsCreatingCase(false);
    }
  };

  const handleRunTriage = async (caseId: string) => {
    setIsTriaging(true);
    setDetailError('');
    try {
      const triageResult = await apiClient.triageCase(caseId);
      setSelectedCaseDetail((prev) => {
        if (!prev || prev.caseId !== caseId) return prev;
        const nextDetail: CaseItem = {
          ...prev,
          priority: triageResult.priority,
          subtasks: triageResult.subtasks,
          triageResult,
        };
        cacheCaseDetail(nextDetail);
        return nextDetail;
      });

      const refreshed = await apiClient.getCase(caseId);
      setSelectedCaseDetail(refreshed);
      cacheCaseDetail(refreshed);
      await loadCases();
    } catch (err) {
      setDetailError(
        err instanceof Error ? err.message : 'Error al ejecutar el triaje.'
      );
    } finally {
      setIsTriaging(false);
    }
  };

  const handleToggleSubtask = async (
    caseId: string,
    subtaskId: string,
    done: true
  ) => {
    if (done !== true) return;
    setUpdatingSubtaskId(subtaskId);
    setDetailError('');
    try {
      const updated = await apiClient.updateCase(caseId, { subtaskId, done: true });
      setSelectedCaseDetail(updated);
      cacheCaseDetail(updated);
      await Promise.all([loadCases(), loadAnalytics()]);
    } catch (err) {
      setDetailError(
        err instanceof Error ? err.message : 'No se pudo actualizar la subtarea.'
      );
    } finally {
      setUpdatingSubtaskId(null);
    }
  };

  const handleChangeStatus = async (caseId: string, nextStatus: 'resolved') => {
    if (nextStatus !== 'resolved') return;
    setIsUpdatingStatus(true);
    setDetailError('');
    try {
      const updated = await apiClient.updateCase(caseId, { status: 'resolved' });
      setSelectedCaseDetail(updated);
      cacheCaseDetail(updated);
      await Promise.all([loadCases(), loadAnalytics()]);
    } catch (err) {
      setDetailError(
        err instanceof Error ? err.message : 'No se pudo actualizar el estado del caso.'
      );
    } finally {
      setIsUpdatingStatus(false);
    }
  };

  const handleGenerateRecommendations = async () => {
    setIsLoadingRecommendations(true);
    setRecommendationsError('');
    try {
      const [data] = await Promise.all([
        apiClient.generateRecommendations(),
        new Promise((resolve) => window.setTimeout(resolve, 750)),
      ]);
      setRecommendationsData(data);
    } catch (err) {
      setRecommendationsError(
        err instanceof Error
          ? err.message
          : 'No se pudieron generar sugerencias.'
      );
    } finally {
      setIsLoadingRecommendations(false);
    }
  };

  const handleNavigate = (view: ActiveView) => {
    setActiveView(view);
    setIsMobileSheetOpen(false);
    if (view === 'analytics') {
      loadCases();
      loadAnalytics();
    }
  };

  const handleOpenCaseFromAnalytics = (caseId: string) => {
    setActiveView('cases');
    handleSelectCase(caseId);
  };

  return (
    <div
      style={{ '--lamp-color': activeLamp.color } as React.CSSProperties}
      className="relative min-h-screen bg-[#04060c] text-slate-100"
    >
      <PhotographicStage activeView={activeView} lampFilter={lampFilter} />

      <div className="relative z-10 flex min-h-screen flex-col">
        <TopBar
          activeView={activeView}
          onNavigate={handleNavigate}
          onOpenNewCase={() => setIsNewCaseOpen(true)}
        />

        <main className="relative w-full flex-1">
          {activeView === 'cases' ? (
            <CasesView
              cases={cases}
              selectedCaseId={selectedCaseId}
              selectedCaseDetail={selectedCaseDetail}
              isLoadingList={isLoadingList}
              isLoadingDetail={isLoadingDetail}
              isTriaging={isTriaging}
              updatingSubtaskId={updatingSubtaskId}
              isUpdatingStatus={isUpdatingStatus}
              detailError={detailError}
              listError={listError}
              lampFilter={lampFilter}
              isMobileSheetOpen={isMobileSheetOpen}
              onCloseMobileSheet={() => setIsMobileSheetOpen(false)}
              onLampFilterChange={setLampFilter}
              onSelectCase={handleSelectCase}
              onRefreshCases={loadCases}
              onRunTriage={handleRunTriage}
              onToggleSubtask={handleToggleSubtask}
              onChangeStatus={handleChangeStatus}
              onOpenNewCase={() => setIsNewCaseOpen(true)}
            />
          ) : (
            <AnalyticsView
              analytics={analytics}
              cases={cases}
              isLoadingAnalytics={isLoadingAnalytics}
              analyticsError={analyticsError}
              recommendationsData={recommendationsData}
              isLoadingRecommendations={isLoadingRecommendations}
              recommendationsError={recommendationsError}
              onRefreshAnalytics={loadAnalytics}
              onGenerateRecommendations={handleGenerateRecommendations}
              onOpenCaseFromAnalytics={handleOpenCaseFromAnalytics}
            />
          )}
        </main>
      </div>

      <NewCaseModal
        isOpen={isNewCaseOpen}
        onClose={() => setIsNewCaseOpen(false)}
        onSubmit={handleCreateCase}
        isSubmitting={isCreatingCase}
      />
    </div>
  );
}
