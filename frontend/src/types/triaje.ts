export type CaseStatus = 'open' | 'resolved';

export type CasePriority = 'High' | 'Medium' | 'Low';

export type LampFilter = 'all' | 'open' | 'stalled' | 'resolved';

export type ActiveView = 'cases' | 'analytics';

export interface Subtask {
  id: string;
  text: string;
  done: boolean;
}

export interface TriageResult {
  priority: CasePriority;
  subtasks: Subtask[];
  customerUpdateDraft: string;
}

export interface CaseItem {
  caseId: string;
  userId: string;
  note: string;
  status: CaseStatus;
  priority: CasePriority | null;
  subtasks: Subtask[];
  triageResult?: TriageResult;
  createdAt: string;
  updatedAt: string;
}

export interface CaseSummary {
  caseId: string;
  status: CaseStatus;
  priority: CasePriority | null;
  note: string;
  updatedAt: string;
  /** Propiedades calculadas en el cliente a partir de GET /cases/{caseId} */
  subtasksCount?: number;
  subtasksDoneCount?: number;
}

export type ActivityEventType = 'case_created' | 'context_switch' | 'subtask_completed';

export interface ActivityEvent {
  eventId: string;
  eventType: ActivityEventType;
  userId: string;
  caseId: string;
  sessionId?: string;
  occurredAt: string;
}

/**
 * Respuesta de POST /cases/{caseId}/focus. El backend registra context_switch solo cuando el caso
 * enfocado es distinto del caso activo (`switched: true`); el cliente nunca escribe eventos.
 */
export interface FocusResult {
  activeCaseId: string;
  activeSince: string;
  switched: boolean;
}

export type ApiMode = 'mock' | 'real';

export interface HourlyChartBucket {
  hourLocal: number;
  count: number;
}

export interface ContextSwitchesIndicator {
  value: number;
  insufficientData: boolean;
}

export interface FocusIndexIndicator {
  focusBlocks: number;
  subtasksInBlocks: number;
  insufficientData: boolean;
}

export interface ResolvedVsStalledIndicator {
  resolved: number;
  stalled: number;
  thresholdMinutes: number;
}

export type BottlenecksStatus =
  | 'insufficient_data'
  | 'no_pressure_observed'
  | 'inconclusive'
  | 'pressure_observed';

/**
 * Patron de presion operativa observado (aporte de P3). Cruza la distribucion horaria de
 * cambios de contexto con los casos estancados. Es un patron OBSERVADO, no causalidad.
 * El backend lo devuelve de forma aditiva en AnalyticsIndicators.
 */
export interface Bottlenecks {
  status: BottlenecksStatus;
  totalContextSwitches: number;
  activeHours: number;
  interruptionsByHour: HourlyChartBucket[];
  peakHours: HourlyChartBucket[];
  peakConcentrationPct: number;
  stalledCaseCount: number;
  pressureNote: string;
}

export interface AnalyticsIndicators {
  contextSwitches: ContextSwitchesIndicator;
  focusIndex: FocusIndexIndicator;
  resolvedVsStalled: ResolvedVsStalledIndicator;
  hourlyChart: HourlyChartBucket[];
  /** Aditivo; puede faltar si el backend/mock aun no lo provee. */
  bottlenecks?: Bottlenecks;
  displayTimezone: string;
}

export interface NumericSummary {
  contextSwitches: number;
  focusBlocks: number;
  subtasksInBlocks: number;
  resolved: number;
  stalled: number;
  openCases: number;
  thresholdMinutes: number;
}

export interface RecommendationsResponse {
  recommendations: string[];
  disclaimer: string;
}

export interface LampPaletteEntry {
  key: LampFilter;
  label: string;
  color: string;
  imageSrc: string;
  imageAlt: string;
}
