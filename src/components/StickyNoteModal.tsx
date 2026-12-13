import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Check, Copy, X } from 'lucide-react';

interface StickyNoteModalProps {
  isOpen: boolean;
  draftText: string;
  originRect: DOMRect | null;
  onClose: () => void;
}

function getFocusableElements(container: HTMLElement | null): HTMLElement[] {
  if (!container) return [];
  const selectors = [
    'button:not([disabled])',
    '[href]',
    'input:not([disabled])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '[tabindex]:not([tabindex="-1"])',
  ].join(', ');
  return Array.from(container.querySelectorAll<HTMLElement>(selectors)).filter(
    (el) => el.offsetParent !== null || el === document.activeElement
  );
}

export function StickyNoteModal({
  isOpen,
  draftText,
  originRect,
  onClose,
}: StickyNoteModalProps) {
  const prefersReducedMotion = useReducedMotion();
  const [copied, setCopied] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setCopied(false);
      return;
    }

    previousFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    const rafId = window.requestAnimationFrame(() => {
      if (closeButtonRef.current) {
        closeButtonRef.current.focus();
      } else {
        dialogRef.current?.focus();
      }
    });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }

      if (event.key === 'Tab') {
        const focusables = getFocusableElements(dialogRef.current);
        if (focusables.length === 0) {
          event.preventDefault();
          return;
        }

        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;

        if (event.shiftKey) {
          if (active === first || !dialogRef.current?.contains(active)) {
            event.preventDefault();
            last.focus();
          }
        } else if (active === last || !dialogRef.current?.contains(active)) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      window.cancelAnimationFrame(rafId);
      document.removeEventListener('keydown', handleKeyDown);
      if (
        previousFocusRef.current &&
        typeof previousFocusRef.current.focus === 'function'
      ) {
        previousFocusRef.current.focus();
      }
    };
  }, [isOpen, onClose]);

  const handleCopy = async () => {
    if (!draftText || typeof navigator === 'undefined' || !navigator.clipboard) {
      return;
    }
    try {
      await navigator.clipboard.writeText(draftText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Portapapeles no disponible
    }
  };

  const originOffset = React.useMemo(() => {
    if (!originRect || typeof window === 'undefined') {
      return { x: 0, y: 28 };
    }
    const centerX = window.innerWidth / 2;
    const centerY = window.innerHeight / 2;
    const btnX = originRect.left + originRect.width / 2;
    const btnY = originRect.top + originRect.height / 2;
    return {
      x: Math.round(btnX - centerX),
      y: Math.round(btnY - centerY),
    };
  }, [originRect]);

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ perspective: '1100px' }}
        >
          {/* Fondo con blur oscuro */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.25 }}
            onClick={onClose}
            aria-hidden="true"
            className="fixed inset-0 bg-black/65 backdrop-blur-md"
          />

          {/* Nota de papel adhesiva */}
          <motion.div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="sticky-note-heading"
            tabIndex={-1}
            initial={
              prefersReducedMotion
                ? { opacity: 0, rotate: -2 }
                : {
                    opacity: 0,
                    x: originOffset.x,
                    y: originOffset.y,
                    scale: 0.6,
                    rotateX: 40,
                    rotate: -6,
                    transformOrigin: '50% 0%',
                  }
            }
            animate={
              prefersReducedMotion
                ? { opacity: 1, rotate: -2 }
                : {
                    opacity: 1,
                    x: 0,
                    y: 0,
                    scale: 1,
                    rotateX: 0,
                    rotate: -2,
                    transformOrigin: '50% 0%',
                    transition: {
                      type: 'spring',
                      stiffness: 310,
                      damping: 20,
                      mass: 0.9,
                    },
                  }
            }
            exit={
              prefersReducedMotion
                ? { opacity: 0, transition: { duration: 0.05 } }
                : {
                    opacity: 0,
                    y: -44,
                    scale: 0.92,
                    rotateX: -32,
                    rotate: 5,
                    transformOrigin: '100% 100%',
                    transition: {
                      duration: 0.35,
                      ease: [0.4, 0, 0.2, 1],
                    },
                  }
            }
            style={{
              backgroundColor: '#F4EBC8',
              backgroundImage:
                'radial-gradient(circle at 20% 12%, color-mix(in srgb, var(--lamp-color) 16%, transparent) 0%, transparent 62%), repeating-linear-gradient(0deg, rgba(110, 88, 52, 0.04) 0px, rgba(110, 88, 52, 0.04) 1px, transparent 1px, transparent 28px)',
              boxShadow:
                '0 34px 68px -12px rgba(0, 0, 0, 0.76), 0 18px 36px -14px rgba(120, 82, 30, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.65)',
            }}
            className="relative z-10 w-full max-w-[440px] rounded-[4px] border border-[#D8C894] px-6 pb-6 pt-7 text-[#1B1B1B] focus:outline-none"
          >
            {/* Cinta adhesiva translúcida arriba */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-3.5 left-1/2 h-6 w-24 -translate-x-1/2 rotate-[1.5deg] border border-white/45 bg-white/35 shadow-sm backdrop-blur-xs"
            />

            <div className="flex items-start justify-between gap-3">
              <h2
                id="sticky-note-heading"
                className="font-hand text-[26px] font-semibold leading-none text-[#2A2115]"
              >
                Borrador para el cliente
              </h2>

              <button
                ref={closeButtonRef}
                type="button"
                onClick={onClose}
                aria-label="Cerrar nota"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[#4A3D28] transition-colors hover:bg-black/10 hover:text-[#1B1B1B] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4A3D28]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="mt-4 max-h-[48vh] overflow-y-auto pr-1">
              <p className="whitespace-pre-line font-sans text-[15px] leading-relaxed text-[#1B1B1B]">
                {draftText}
              </p>
            </div>

            <div className="mt-6 flex items-center justify-end gap-2.5 border-t border-[#9A8556]/25 pt-4">
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#1B1B1B] px-4 py-2 font-sans text-sm font-medium text-[#F4EBC8] transition-colors hover:bg-[#312D26] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1B1B1B] focus-visible:ring-offset-2 focus-visible:ring-offset-[#F4EBC8]"
              >
                {copied ? (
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
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
