import React, { useEffect, useRef } from 'react';
import { useReducedMotion } from 'motion/react';
import type { LampFilter } from '../types/triaje';

interface LightParticlesCanvasProps {
  lampFilter: LampFilter;
  selectedCaseId: string | null;
}

interface AmbientParticle {
  x: number;
  y: number;
  r: number;
  alpha: number;
  vy: number;
  amp: number;
  freq: number;
  phase: number;
  nearSelected: boolean;
}

interface BurstParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  life: number;
  maxLife: number;
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return { r, g, b };
  }
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
      return { r, g, b };
    }
  }
  return { r: 244, g: 246, b: 250 };
}

function getConeBoundsAtY(y: number, width: number, height: number) {
  const apexY = height * 0.2;
  const clamped = Math.max(0, Math.min(1, (y - apexY) / Math.max(1, height - apexY)));
  const left = width * (0.27 - clamped * 0.13);
  const right = width * (0.39 + clamped * 0.25);
  return { left, right };
}

function querySelectedRowRect(): DOMRect | null {
  if (typeof document === 'undefined') return null;
  const el = document.querySelector('[data-case-selected="true"]');
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 ? rect : null;
}

function drawSoftParticle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  rgb: { r: number; g: number; b: number },
  alpha: number
) {
  ctx.beginPath();
  ctx.arc(x, y, r * 2.1, 0, Math.PI * 2);
  ctx.fillStyle = `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${(alpha * 0.24).toFixed(3)})`;
  ctx.fill();

  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${(alpha * 0.85).toFixed(3)})`;
  ctx.fill();
}

export function LightParticlesCanvas({
  lampFilter,
  selectedCaseId,
}: LightParticlesCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const prefersReducedMotion = useReducedMotion();
  const prevSelectedRef = useRef<string | null>(null);
  const burstQueueRef = useRef<BurstParticle[]>([]);
  const lampRgbRef = useRef(hexToRgb('#F4F6FA'));
  const selectedRectRef = useRef<DOMRect | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const raw = getComputedStyle(document.documentElement)
      .getPropertyValue('--lamp-color')
      .trim();
    lampRgbRef.current = hexToRgb(raw || '#F4F6FA');
  }, [lampFilter]);

  useEffect(() => {
    const syncRect = () => {
      selectedRectRef.current = querySelectedRowRect();
    };
    const frame = requestAnimationFrame(() => {
      syncRect();
      const rect = selectedRectRef.current;
      if (
        !prefersReducedMotion &&
        rect &&
        selectedCaseId &&
        selectedCaseId !== prevSelectedRef.current
      ) {
        const burst: BurstParticle[] = Array.from({ length: 12 }, (_, idx) => {
          const progress = idx / 12;
          return {
            x: rect.left + Math.random() * 6,
            y: rect.top + progress * rect.height + (Math.random() - 0.5) * 8,
            vx: 0.35 + Math.random() * 1.15,
            vy: -0.55 - Math.random() * 0.9,
            r: 1.2 + Math.random() * 1.8,
            life: 0,
            maxLife: 42 + Math.random() * 20,
          };
        });
        burstQueueRef.current.push(...burst);
      }
      prevSelectedRef.current = selectedCaseId;
    });

    window.addEventListener('scroll', syncRect, { passive: true });
    window.addEventListener('resize', syncRect, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', syncRect);
      window.removeEventListener('resize', syncRect);
    };
  }, [selectedCaseId, prefersReducedMotion]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = window.innerWidth;
    let height = window.innerHeight;

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = width;
      canvas.height = height;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      selectedRectRef.current = querySelectedRowRect();
    };
    resize();

    const totalParticles = 50;
    const spawnAmbient = (nearSelected: boolean, randomY = true): AmbientParticle => {
      const selRect = nearSelected ? selectedRectRef.current : null;
      if (selRect) {
        const padX = 28;
        const padY = 26;
        const x = selRect.left - padX * 0.4 + Math.random() * (selRect.width + padX);
        const y = selRect.top - padY + Math.random() * (selRect.height + padY * 2);
        return {
          x,
          y,
          r: 1 + Math.random() * 2,
          alpha: 0.16 + Math.random() * 0.24,
          vy: -(0.14 + Math.random() * 0.24),
          amp: 0.12 + Math.random() * 0.22,
          freq: 0.012 + Math.random() * 0.018,
          phase: Math.random() * Math.PI * 2,
          nearSelected: true,
        };
      }

      const y = randomY
        ? height * 0.22 + Math.random() * (height * 0.74)
        : height * (0.72 + Math.random() * 0.25);
      const bounds = getConeBoundsAtY(y, width, height);
      const x = bounds.left + Math.random() * Math.max(20, bounds.right - bounds.left);

      return {
        x,
        y,
        r: 1 + Math.random() * 2,
        alpha: 0.1 + Math.random() * 0.28,
        vy: -(0.16 + Math.random() * 0.28),
        amp: 0.1 + Math.random() * 0.22,
        freq: 0.01 + Math.random() * 0.016,
        phase: Math.random() * Math.PI * 2,
        nearSelected: false,
      };
    };

    const particles: AmbientParticle[] = Array.from({ length: totalParticles }, (_, i) =>
      spawnAmbient(i >= 34, true)
    );

    const drawFrame = (tick: number) => {
      ctx.clearRect(0, 0, width, height);
      const rgb = lampRgbRef.current;
      const selRect = selectedRectRef.current;

      for (let i = 0; i < particles.length; i += 1) {
        const p = particles[i];
        if (!prefersReducedMotion) {
          p.y += p.vy;
          p.x += Math.sin(tick * p.freq + p.phase) * p.amp;

          if (p.nearSelected && selRect) {
            const outOfBox =
              p.y < selRect.top - 42 ||
              p.y > selRect.bottom + 42 ||
              p.x < selRect.left - 36 ||
              p.x > selRect.right + 36;
            if (outOfBox) {
              particles[i] = spawnAmbient(true, false);
            }
          } else {
            const bounds = getConeBoundsAtY(p.y, width, height);
            if (p.y < height * 0.2 || p.x < bounds.left - 18 || p.x > bounds.right + 18) {
              particles[i] = spawnAmbient(p.nearSelected, false);
            }
          }
        }

        drawSoftParticle(ctx, p.x, p.y, p.r, rgb, p.alpha);
      }

      if (!prefersReducedMotion && burstQueueRef.current.length > 0) {
        const nextBurst: BurstParticle[] = [];
        for (const bp of burstQueueRef.current) {
          bp.x += bp.vx;
          bp.y += bp.vy;
          bp.vx *= 0.97;
          bp.vy *= 0.98;
          bp.life += 1;

          if (bp.life < bp.maxLife) {
            const progress = bp.life / bp.maxLife;
            const alpha = (1 - progress) * 0.45;
            drawSoftParticle(ctx, bp.x, bp.y, bp.r, rgb, alpha);
            nextBurst.push(bp);
          }
        }
        burstQueueRef.current = nextBurst;
      }
    };

    if (prefersReducedMotion) {
      drawFrame(0);
      window.addEventListener('resize', resize);
      return () => window.removeEventListener('resize', resize);
    }

    let rafId = 0;
    let tick = 0;
    let lastDraw = 0;
    const loop = (now: number) => {
      if (now - lastDraw >= 32) {
        lastDraw = now;
        tick += 1;
        drawFrame(tick);
      }
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);

    window.addEventListener('resize', resize);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, [prefersReducedMotion, lampFilter, selectedCaseId]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-[5]"
      style={{
        mixBlendMode: 'screen',
      }}
    />
  );
}
