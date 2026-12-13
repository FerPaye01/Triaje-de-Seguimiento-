import React from 'react';
import { STALLED_THRESHOLD_MINUTES } from '../config/config';
import type { CasePriority, CaseStatus, LampFilter } from '../types/triaje';
import { getCaseLampBucket } from '../utils/analytics';

interface CaseStatusPillProps {
  status: CaseStatus;
  updatedAt: string;
  nowMs?: number;
  tone?: 'dark' | 'light';
}

const PILL_META: Record<
  Exclude<LampFilter, 'all'>,
  {
    label: string;
    dotColor: string;
    darkBg: string;
    darkText: string;
    lightBg: string;
    lightText: string;
  }
> = {
  open: {
    label: 'Pendiente',
    dotColor: '#FFD36B',
    darkBg: 'rgba(255, 211, 107, 0.14)',
    darkText: '#FFD36B',
    lightBg: 'rgba(255, 211, 107, 0.28)',
    lightText: '#784D00',
  },
  stalled: {
    label: 'Estancado',
    dotColor: '#FF8A3D',
    darkBg: 'rgba(255, 138, 61, 0.14)',
    darkText: '#FF8A3D',
    lightBg: 'rgba(255, 138, 61, 0.24)',
    lightText: '#8C3300',
  },
  resolved: {
    label: 'Resuelto',
    dotColor: '#7CC8FF',
    darkBg: 'rgba(124, 200, 255, 0.14)',
    darkText: '#7CC8FF',
    lightBg: 'rgba(124, 200, 255, 0.28)',
    lightText: '#034B7A',
  },
};

export function CaseStatusPill({
  status,
  updatedAt,
  nowMs = Date.now(),
  tone = 'dark',
}: CaseStatusPillProps) {
  const bucket = getCaseLampBucket({ status, updatedAt }, nowMs, STALLED_THRESHOLD_MINUTES);
  const meta = PILL_META[bucket];
  const isLight = tone === 'light';

  return (
    <span
      style={{
        backgroundColor: isLight ? meta.lightBg : meta.darkBg,
        color: isLight ? meta.lightText : meta.darkText,
      }}
      className="inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 font-sans text-[12px] font-medium leading-none"
    >
      <span
        aria-hidden="true"
        className="h-1.5 w-1.5 shrink-0 rounded-full"
        style={{ backgroundColor: meta.dotColor }}
      />
      <span>{meta.label}</span>
    </span>
  );
}

interface PrioritySignalBarsProps {
  priority: CasePriority | null;
  tone?: 'dark' | 'light';
  showLabel?: boolean;
}

export function PrioritySignalBars({
  priority,
  tone = 'dark',
  showLabel = false,
}: PrioritySignalBarsProps) {
  const isLight = tone === 'light';
  const inactiveColor = isLight ? 'rgba(14, 17, 22, 0.16)' : 'rgba(255, 255, 255, 0.16)';

  let activeCount = 0;
  let activeColor = inactiveColor;
  let ariaLabel = 'Sin triaje';
  let textLabel = 'Prioridad sin triaje';

  if (priority === 'High') {
    activeCount = 3;
    activeColor = '#FF6B6B';
    ariaLabel = 'Prioridad alta';
    textLabel = 'Prioridad alta';
  } else if (priority === 'Medium') {
    activeCount = 2;
    activeColor = isLight ? 'rgba(14, 17, 22, 0.72)' : 'rgba(255, 255, 255, 0.70)';
    ariaLabel = 'Prioridad media';
    textLabel = 'Prioridad media';
  } else if (priority === 'Low') {
    activeCount = 1;
    activeColor = isLight ? '#64748B' : '#94A3B8';
    ariaLabel = 'Prioridad baja';
    textLabel = 'Prioridad baja';
  }

  const heights = [6, 9, 12];

  return (
    <span
      role={showLabel ? undefined : 'img'}
      aria-label={showLabel ? undefined : ariaLabel}
      title={ariaLabel}
      className="inline-flex shrink-0 items-center gap-1.5"
    >
      <span
        aria-hidden="true"
        className="inline-flex items-end gap-[2px]"
      >
        {heights.map((h, idx) => (
          <span
            key={h}
            className="w-[3px] rounded-[1.5px] transition-colors"
            style={{
              height: `${h}px`,
              backgroundColor: idx < activeCount ? activeColor : inactiveColor,
            }}
          />
        ))}
      </span>
      {showLabel && (
        <span className="font-sans text-[13px] text-slate-300">{textLabel}</span>
      )}
    </span>
  );
}
