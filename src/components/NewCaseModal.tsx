import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { X } from 'lucide-react';

interface NewCaseModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (note: string) => Promise<void>;
  isSubmitting: boolean;
}

export function NewCaseModal({
  isOpen,
  onClose,
  onSubmit,
  isSubmitting,
}: NewCaseModalProps) {
  const [note, setNote] = useState('');
  const [validationError, setValidationError] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const prefersReducedMotion = useReducedMotion();

  useEffect(() => {
    if (isOpen) {
      setNote('');
      setValidationError('');
      setTimeout(() => {
        textareaRef.current?.focus();
      }, 30);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isSubmitting, onClose]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = note.trim();
    if (!trimmed) {
      setValidationError(
        'La nota operativa es obligatoria y no puede contener solo espacios.'
      );
      return;
    }

    setValidationError('');
    try {
      await onSubmit(trimmed);
      setNote('');
      onClose();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'No se pudo registrar el caso.';
      setValidationError(message);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: prefersReducedMotion ? 0 : 0.18 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="new-case-title"
        >
          <motion.div
            initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="glass-panel w-full max-w-lg rounded-xl"
          >
            <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
              <h2 id="new-case-title" className="text-lg font-semibold text-white">
                Registrar nuevo caso
              </h2>
              <button
                type="button"
                onClick={onClose}
                disabled={isSubmitting}
                aria-label="Cerrar formulario de nuevo caso"
                className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-white/10 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--lamp-color)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleSubmit} noValidate className="space-y-4 px-6 py-5">
              <div>
                <label
                  htmlFor="case-note-input"
                  className="block text-sm font-medium text-slate-200"
                >
                  Nota operativa
                </label>
                <p className="mt-1 text-xs leading-relaxed text-slate-400">
                  Describe el incidente o solicitud del cliente para abrir el seguimiento inmediato.
                </p>
                <textarea
                  ref={textareaRef}
                  id="case-note-input"
                  rows={4}
                  value={note}
                  onChange={(e) => {
                    setNote(e.target.value);
                    if (validationError) setValidationError('');
                  }}
                  placeholder="Ej. Cliente reporta cobro duplicado en factura mensual #8842..."
                  aria-invalid={Boolean(validationError)}
                  aria-describedby={validationError ? 'case-note-error' : undefined}
                  className={`mt-2 w-full rounded-lg border bg-slate-950/85 px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 ${
                    validationError
                      ? 'border-red-500/80 focus:border-red-400 focus:ring-red-500/25'
                      : 'border-white/15 focus:border-[color:var(--lamp-color)] focus:ring-white/15'
                  }`}
                />
                {validationError && (
                  <p
                    id="case-note-error"
                    role="alert"
                    className="mt-2 text-xs font-medium text-rose-300"
                  >
                    {validationError}
                  </p>
                )}
              </div>

              <div className="flex items-center justify-end gap-3 border-t border-white/10 pt-4">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={isSubmitting}
                  className="whitespace-nowrap rounded-lg border border-white/15 bg-white/5 px-4 py-2 text-sm font-medium text-slate-200 transition-colors hover:bg-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--lamp-color)]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="whitespace-nowrap rounded-lg bg-slate-100 px-4 py-2 text-sm font-semibold text-slate-950 transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--lamp-color)]"
                >
                  {isSubmitting ? 'Registrando...' : 'Crear caso'}
                </button>
              </div>
            </form>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
