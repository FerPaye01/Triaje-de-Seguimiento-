import React, { useEffect, useId, useRef, useState } from 'react';
import { Check, Copy, Fingerprint } from 'lucide-react';
import type { CaseItem } from '../types/triaje';
import { formatDateTimeLocal } from '../utils/time';

// "Rastro" del caso: el ID técnico no se esconde (sirve para soporte, auditoría y para buscar el
// caso en DynamoDB o en los logs), pero deja de competir con el contenido. En pantalla se ve un
// código corto; al abrirlo aparecen el ID completo para copiar y la historia básica del caso.

/** Código corto legible a partir del caseId ("case-1797264912827-83q96g" -> "83q96g"). */
export function shortCaseCode(caseId: string): string {
  const id = String(caseId || '').trim();
  if (!id) return '—';
  const parts = id.split('-').filter(Boolean);
  const last = parts.length > 1 ? parts[parts.length - 1] : id;
  return last.length > 10 ? last.slice(-8) : last;
}

interface CaseTraceCodeProps {
  caseId: string;
  tone?: 'dark' | 'light';
}

/** Código corto, solo lectura, para la tarjeta de la lista. */
export function CaseTraceCode({ caseId, tone = 'dark' }: CaseTraceCodeProps) {
  return (
    <span
      title={`Rastro del caso: ${caseId}`}
      className={`truncate font-mono text-[11px] tabular-nums ${
        tone === 'light' ? 'text-slate-500' : 'text-slate-400'
      }`}
    >
      #{shortCaseCode(caseId)}
    </span>
  );
}

interface CaseTraceProps {
  caseDetail: CaseItem;
}

/** Chip con el código corto que abre el rastro completo del caso (panel de detalle). */
export function CaseTrace({ caseDetail }: CaseTraceProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  useEffect(() => {
    setIsOpen(false);
    setCopied(false);
  }, [caseDetail.caseId]);

  useEffect(() => {
    if (!isOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen]);

  const handleCopy = async () => {
    if (typeof navigator === 'undefined' || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(caseDetail.caseId);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Portapapeles no disponible: el ID sigue visible y seleccionable.
    }
  };

  const subtasks = Array.isArray(caseDetail.subtasks) ? caseDetail.subtasks : [];
  const doneCount = subtasks.filter((s) => s.done).length;

  const rows: Array<{ label: string; value: string }> = [
    { label: 'Creado', value: formatDateTimeLocal(caseDetail.createdAt) },
    { label: 'Última actividad', value: formatDateTimeLocal(caseDetail.updatedAt) },
    {
      label: 'Triaje',
      value: caseDetail.triageResult ? 'Generado por IA y guardado' : 'Pendiente',
    },
    {
      label: 'Tareas',
      value: subtasks.length > 0 ? `${doneCount} de ${subtasks.length} hechas` : 'Sin tareas',
    },
    { label: 'Estado', value: caseDetail.status === 'resolved' ? 'Resuelto' : 'Abierto' },
  ];

  return (
    <div ref={wrapperRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={isOpen}
        aria-controls={panelId}
        onClick={() => setIsOpen((prev) => !prev)}
        className="inline-flex items-center gap-1.5 rounded-md border border-white/10 bg-white/[0.04] px-2 py-1 font-mono text-[12px] text-slate-400 tabular-nums transition-colors hover:border-white/20 hover:text-slate-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--lamp-color)]"
      >
        <Fingerprint className="h-3.5 w-3.5" aria-hidden="true" />
        <span>#{shortCaseCode(caseDetail.caseId)}</span>
        <span className="sr-only">Ver rastro del caso</span>
      </button>

      {isOpen && (
        <div
          id={panelId}
          role="region"
          aria-label="Rastro del caso"
          className="absolute left-0 top-full z-50 mt-2 w-[min(320px,calc(100vw-48px))] rounded-xl border border-white/15 bg-[#0b1120] p-4 shadow-[0_24px_52px_-16px_rgba(0,0,0,0.8)] backdrop-blur-xl"
        >
          <p className="font-sans text-[13px] font-semibold text-white">Rastro del caso</p>
          <p className="mt-1 font-sans text-[12px] leading-relaxed text-slate-400">
            Usa este identificador para buscar el caso en soporte o en los registros.
          </p>

          <div className="mt-3 flex items-center gap-2 rounded-lg border border-white/10 bg-black/30 px-2.5 py-2">
            <code className="min-w-0 flex-1 select-all break-all font-mono text-[12px] text-slate-200">
              {caseDetail.caseId}
            </code>
            <button
              type="button"
              onClick={handleCopy}
              aria-label={copied ? 'Identificador copiado' : 'Copiar identificador'}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-300 transition-colors hover:bg-white/10 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--lamp-color)]"
            >
              {copied ? (
                <Check className="h-4 w-4 text-emerald-400" aria-hidden="true" />
              ) : (
                <Copy className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>

          <dl className="mt-3 space-y-1.5">
            {rows.map((row) => (
              <div key={row.label} className="flex items-baseline justify-between gap-3 text-[12px]">
                <dt className="text-slate-400">{row.label}</dt>
                <dd className="text-right text-slate-200 tabular-nums">{row.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </div>
  );
}
