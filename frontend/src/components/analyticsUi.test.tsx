// Pruebas de render (react-dom/server, sin navegador ni dependencias nuevas) de los estados de la
// pantalla de analítica y de las recomendaciones. El comportamiento interactivo y el layout real se
// prueban con el recorrido en navegador.
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { HourlyActivityChart } from './HourlyActivityChart';
import { LaptopAnalyticsScreen } from './LaptopAnalyticsScreen';
import { SuggestionsStickyColumn } from './AnalyticsSidePanels';
import type { AnalyticsIndicators } from '../types/triaje';

const noop = () => {};

const analytics: AnalyticsIndicators = {
  contextSwitches: { value: 1, insufficientData: false },
  focusIndex: { focusBlocks: 1, subtasksInBlocks: 2, insufficientData: false },
  resolvedVsStalled: { resolved: 3, stalled: 1, thresholdMinutes: 20 },
  hourlyChart: [{ hourLocal: 9, count: 4 }],
  displayTimezone: 'America/Bogota',
} as AnalyticsIndicators;

function screen(props: Partial<React.ComponentProps<typeof LaptopAnalyticsScreen>>) {
  return renderToStaticMarkup(
    <LaptopAnalyticsScreen
      analytics={null}
      cases={[]}
      isLoadingAnalytics={false}
      analyticsError=""
      isLoadingRecommendations={false}
      hasRecommendations={false}
      onGenerateRecommendations={noop}
      {...props}
    />
  );
}

test('HourlyActivityChart: cargando, no disponible, sin actividad y con datos son estados distintos', () => {
  const loading = renderToStaticMarkup(<HourlyActivityChart hourlyChart={[]} isLoading />);
  assert.match(loading, /aria-label="Cargando actividad por hora"/);

  const unavailable = renderToStaticMarkup(<HourlyActivityChart hourlyChart={[]} isLoading={false} isUnavailable />);
  assert.match(unavailable, /Actividad no disponible/);
  assert.doesNotMatch(unavailable, /animate-pulse/);

  const empty = renderToStaticMarkup(<HourlyActivityChart hourlyChart={[]} isLoading={false} />);
  assert.match(empty, /Sin actividad registrada hoy/);
  assert.doesNotMatch(empty, /24 h/, 'el grafico cubre el dia local, no las ultimas 24 h');

  const data = renderToStaticMarkup(<HourlyActivityChart hourlyChart={[{ hourLocal: 9, count: 4 }]} isLoading={false} />);
  assert.match(data, /con 4 acciones/);
});

test('Analítica con error de API: muestra el error y no queda "cargando" ni muestra ceros', () => {
  const html = screen({ analytics: null, isLoadingAnalytics: false, analyticsError: 'No se pudo conectar con el servicio de API.' });
  assert.match(html, /role="alert"[^>]*>No se pudo conectar con el servicio de API\./);
  assert.match(html, /Actividad no disponible/);
  assert.doesNotMatch(html, /Cargando actividad por hora/);
  assert.doesNotMatch(html, /Sin actividad registrada hoy/, 'sin datos no es lo mismo que sin actividad');
  assert.doesNotMatch(html, /Índice de enfoque: \d/, 'no se inventan bloques');
});

test('Analítica cargando: indicadores con "—" y gráfico en estado de carga', () => {
  const html = screen({ analytics: null, isLoadingAnalytics: true });
  assert.match(html, /Cargando actividad por hora/);
  assert.doesNotMatch(html, /Actividad no disponible/);
  assert.ok((html.match(/—/g) || []).length >= 3);
});

test('Analítica: las definiciones coinciden con lo que calcula cada indicador', () => {
  const html = screen({ analytics });
  // RESUELTOS cuenta todo el historial (Req 7.1); no "la jornada".
  assert.match(html, /aria-label="Total de casos marcados como resueltos \(todo el historial, no solo hoy\)\."/);
  assert.doesNotMatch(html, /resueltos dentro de la jornada/);
  // DISPERSIÓN: más de 3 casos DISTINTOS en 20 min, no "más de 3 cambios".
  assert.match(html, /más de 3 casos distintos/);
  assert.doesNotMatch(html, /más de 3 cambios/);
  assert.match(html, /Casos pendientes sin actividad registrada por más de 20 minutos/);
  assert.match(html, /sin cambiar de caso entre ellas/);
  assert.match(html, /Acciones registradas hoy por hora local/);
});

test('Recomendaciones largas: se muestran completas, sin recorte y con ajuste de palabras largas', () => {
  const long = (n: number) => `Recomendación ${n}: ${'agrupa los casos similares y reserva bloques sin interrupciones '.repeat(20).trim()}.`;
  const unbroken = `https://ejemplo.com/${'x'.repeat(300)}`;
  const recs = [long(1), long(2), `${long(3)} ${unbroken}`];
  const html = renderToStaticMarkup(
    <SuggestionsStickyColumn
      recommendationsData={{ recommendations: recs, disclaimer: 'Sugerencias generadas por IA' }}
      isLoading={false}
      error=""
    />
  );
  for (const r of recs) {
    assert.ok(html.includes(r), 'el texto completo del backend está en el DOM');
  }
  assert.equal((html.match(/<article/g) || []).length, 3);
  assert.equal((html.match(/overflow-wrap:anywhere/g) || []).length, 3);
  assert.doesNotMatch(html, /line-clamp|truncate/);
  assert.match(html, /Sugerencias generadas por IA/);
});

test('Recomendaciones: estados de error, carga y vacío', () => {
  const error = renderToStaticMarkup(
    <SuggestionsStickyColumn recommendationsData={null} isLoading={false} error="Expected exactly 3 recommendations, got 2" />
  );
  assert.match(error, /role="alert"[^>]*>Expected exactly 3 recommendations, got 2/);
  assert.doesNotMatch(error, /<article/);

  // Un error tiene prioridad sobre datos previos: no se muestran recomendaciones viejas como vigentes.
  const errorWithOld = renderToStaticMarkup(
    <SuggestionsStickyColumn
      recommendationsData={{ recommendations: ['a', 'b', 'c'], disclaimer: 'd' }}
      isLoading={false}
      error="AI error"
    />
  );
  assert.doesNotMatch(errorWithOld, /<article/);

  const loading = renderToStaticMarkup(<SuggestionsStickyColumn recommendationsData={null} isLoading error="" />);
  assert.match(loading, /role="status"/);
  assert.match(loading, /Generando 3 recomendaciones/);

  const empty = renderToStaticMarkup(<SuggestionsStickyColumn recommendationsData={null} isLoading={false} error="" />);
  assert.match(empty, /Aquí aparecerán tus sugerencias/);
});
