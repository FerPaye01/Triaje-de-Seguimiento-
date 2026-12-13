import React from 'react';
import { AlertTriangle, CheckCircle2, Clock, Layers } from 'lucide-react';
import type { LampFilter } from '../types/triaje';

interface FloatingFilterBarProps {
  lampFilter: LampFilter;
  counts: {
    all: number;
    open: number;
    stalled: number;
    resolved: number;
  };
  onChangeFilter: (filter: LampFilter) => void;
}

const FILTER_ITEMS: Array<{
  id: LampFilter;
  label: string;
  Icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
}> = [
  { id: 'all', label: 'Todos', Icon: Layers },
  { id: 'open', label: 'Pendientes', Icon: Clock },
  { id: 'stalled', label: 'Estancados', Icon: AlertTriangle },
  { id: 'resolved', label: 'Resueltos', Icon: CheckCircle2 },
];

export function FloatingFilterBar({
  lampFilter,
  counts,
  onChangeFilter,
}: FloatingFilterBarProps) {
  return (
    <nav aria-label="Filtros de casos">
      <div
        role="tablist"
        aria-label="Filtrar casos por estado"
        className="grid grid-cols-2 gap-1.5 rounded-[20px] border border-white/[0.12] bg-[#070b15]/72 p-1.5 shadow-[0_20px_48px_-14px_rgba(0,0,0,0.75)] backdrop-blur-[20px] sm:grid-cols-4 lg:flex lg:flex-col"
      >
        {FILTER_ITEMS.map(({ id, label, Icon }) => {
          const isActive = lampFilter === id;
          const count = counts[id];

          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={isActive}
              aria-label={`${label} (${count})`}
              onClick={() => onChangeFilter(id)}
              style={
                isActive
                  ? {
                      backgroundColor: 'rgba(255, 255, 255, 0.11)',
                      borderColor:
                        'color-mix(in srgb, var(--lamp-color) 42%, rgba(255,255,255,0.18))',
                    }
                  : undefined
              }
              className={`flex items-center justify-between gap-2.5 rounded-[14px] border border-transparent px-3 py-2.5 text-left transition-all duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--lamp-color)] ${
                isActive
                  ? 'text-white'
                  : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
              }`}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <span
                  className="inline-flex shrink-0 items-center justify-center transition-all duration-300"
                  style={
                    isActive
                      ? {
                          color: 'var(--lamp-color)',
                          filter:
                            'drop-shadow(0 0 8px color-mix(in srgb, var(--lamp-color) 85%, transparent))',
                        }
                      : undefined
                  }
                >
                  <Icon className="h-4 w-4" aria-hidden />
                </span>
                <span className="truncate font-sans text-[14px] font-medium">
                  {label}
                </span>
              </span>

              <span
                aria-hidden="true"
                className={`shrink-0 font-mono text-[12px] font-medium tabular-nums ${
                  isActive ? 'text-white' : 'text-slate-400'
                }`}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
