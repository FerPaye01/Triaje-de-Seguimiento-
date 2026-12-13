import React from 'react';
import { LAMP_PALETTES } from '../config/config';
import type { ActiveView, LampFilter } from '../types/triaje';

interface PhotographicStageProps {
  activeView: ActiveView;
  lampFilter: LampFilter;
}

const FILTER_ORDER: LampFilter[] = ['all', 'open', 'stalled', 'resolved'];

/**
 * Escenario fotográfico de fondo:
 * - En Casos: apila las 4 fotografías reales de lámpara (`object-fit: cover`) y realiza
 *   un crossfade suave de 400ms al cambiar de filtro.
 * - En Analítica: atenúa suavemente el fondo para ceder el protagonismo a la escena de laptop.
 */
export function PhotographicStage({ activeView, lampFilter }: PhotographicStageProps) {
  const isCases = activeView === 'cases';

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[#04060c]"
    >
      {/* Capas fotográficas con crossfade de 400ms (respetando prefers-reduced-motion) */}
      <div
        className={`absolute inset-0 transition-opacity duration-[400ms] ease-out motion-reduce:transition-none ${
          isCases ? 'opacity-100' : 'opacity-0'
        }`}
      >
        {FILTER_ORDER.map((key) => {
          const palette = LAMP_PALETTES[key];
          const isActive = lampFilter === key;
          return (
            <img
              key={key}
              src={palette.imageSrc}
              alt=""
              referrerPolicy="no-referrer"
              className={`absolute inset-0 h-full w-full object-cover object-left-bottom transition-opacity duration-[400ms] ease-out motion-reduce:transition-none ${
                isActive ? 'opacity-100' : 'opacity-0'
              }`}
            />
          );
        })}

        {/* Velo sutil de contraste: preserva la lámpara izquierda y su haz central, oscurece la zona derecha para lectura AA sobre vidrio */}
        <div
          className="absolute inset-0"
          style={{
            background:
              'linear-gradient(90deg, rgba(4, 6, 12, 0.10) 0%, rgba(4, 6, 12, 0.28) 32%, rgba(4, 6, 12, 0.56) 62%, rgba(4, 6, 12, 0.78) 100%)',
          }}
        />
        <div
          className="absolute inset-0"
          style={{
            background:
              'linear-gradient(180deg, rgba(4, 6, 12, 0.64) 0%, rgba(4, 6, 12, 0.10) 24%, rgba(4, 6, 12, 0.16) 72%, rgba(4, 6, 12, 0.68) 100%)',
          }}
        />
      </div>
    </div>
  );
}
