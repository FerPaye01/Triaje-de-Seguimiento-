// Estados de carga, error y vacio. Intercepta la red en el navegador; el backend local no se modifica.
// Se ejecuta con `node e2e/run.mjs` (ver e2e/README.md).
'use strict';
const fs = require('node:fs');
const path = require('node:path');

async function run({ chromium, channel, appUrl, apiUrl, outDir }) {
const OUT = outDir;
const SHOTS = path.join(OUT, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });
const APP = appUrl;
const API = apiUrl;
const results = [];
const notFound = [];
const check = (name, cond, detail = '') => results.push(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const json = (status, body) => ({ status, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(body) });

{
  const browser = await chromium.launch({ channel, headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  page.on('response', (r) => { if (r.status() >= 400) notFound.push(`${r.status()} ${r.request().method()} ${r.url()}`); });
  const nav = (name) => page.getByRole('navigation', { name: 'Navegación principal' }).getByRole('button', { name });
  try {
    // A. API caida: lista y analitica muestran error
    await page.route(`${API}/**`, (route) => route.abort('connectionrefused'));
    await page.goto(APP, { waitUntil: 'networkidle' });
    await sleep(800);
    const alerts = await page.locator('[role="alert"]').allInnerTexts();
    check('A.1 API caida: la lista muestra error de conexion', alerts.some((a) => a.includes('No se pudo conectar con el servicio de API.')), JSON.stringify(alerts));
    check('A.2 API caida: no muestra el estado vacio engañoso', !(await page.getByText('Todavía no hay casos registrados').isVisible()));
    await page.screenshot({ path: path.join(SHOTS, 'A-api-caida.png') });
    await nav('Analítica').click();
    await sleep(800);
    const aAlerts = await page.locator('[role="alert"]').allInnerTexts();
    check('A.3 API caida: analitica muestra error', aAlerts.some((a) => a.includes('No se pudo conectar')), JSON.stringify(aAlerts));
    const disp = (await page.locator('article', { has: page.locator('h2', { hasText: /^DISPERSIÓN$/ }) }).first().innerText()).replace(/\s+/g, ' ');
    check('A.4 API caida: los indicadores no muestran ceros como si fueran datos', !/RESUELTOS 0/.test((await page.locator('article').first().innerText()).replace(/\s+/g, ' ')), disp);
    const hourTxt = (await page.locator('article', { has: page.locator('h2', { hasText: /^ACTIVIDAD POR HORA$/ }) }).first().innerText()).replace(/\s+/g, ' ');
    check('A.5 API caida: el grafico horario dice "no disponible" (no queda cargando ni dice "sin actividad")',
      hourTxt.includes('Actividad no disponible') && (await page.locator('[aria-label="Cargando actividad por hora"]').count()) === 0 && !hourTxt.includes('Sin actividad'), hourTxt);
    await page.screenshot({ path: path.join(SHOTS, 'A-analitica-caida.png') });
    await page.unroute(`${API}/**`);

    // B. Recuperacion: boton Actualizar casos
    await nav('Casos').click();
    await page.locator('button[aria-label="Actualizar casos"]').click();
    await sleep(1200);
    check('B.1 tras recuperar la API, "Actualizar casos" limpia el error', (await page.locator('[role="alert"]').count()) === 0);

    // C. Crear caso: error 400 del backend se muestra en el formulario
    await page.route(`${API}/cases`, (route) => route.request().method() === 'POST'
      ? route.fulfill(json(400, { error: { code: 'VALIDATION_ERROR', message: 'note is required', field: 'note' } }))
      : route.fallback());
    await page.locator('button[aria-label="Nuevo caso"]').first().click();
    const dlg = page.locator('[role="dialog"][aria-labelledby="new-case-title"]');
    await dlg.locator('textarea').fill('Caso para probar error');
    await dlg.getByRole('button', { name: 'Crear caso' }).click();
    await sleep(600);
    const dErr = await dlg.locator('[role="alert"]').innerText().catch(() => '');
    check('C.1 error 400 de POST /cases se muestra y el modal sigue abierto', dErr.includes('note is required') && await dlg.isVisible(), dErr);
    check('C.2 el texto escrito no se pierde', (await dlg.locator('textarea').inputValue()) === 'Caso para probar error');
    await page.unroute(`${API}/cases`);
    await dlg.getByRole('button', { name: 'Crear caso' }).click();
    await dlg.waitFor({ state: 'hidden', timeout: 5000 });
    check('C.3 reintento exitoso cierra el modal', true);

    // D. Triaje: estado de carga + error 502 AI_ERROR
    const detail = page.locator('section[aria-label^="Detalle del caso"]').first();
    await detail.waitFor();
    await page.route(`${API}/cases/*/triage`, async (route) => { await sleep(1500); await route.fulfill(json(502, { error: { code: 'AI_ERROR', message: 'Unexpected stopReason: max_tokens' } })); });
    await detail.getByRole('button', { name: 'Generar Triaje IA' }).click();
    await sleep(300);
    const busy = detail.getByRole('button', { name: /Generando triaje/ });
    check('D.1 triaje muestra "Generando triaje..." y deshabilita el boton', (await busy.count()) === 1 && await busy.isDisabled());
    await page.screenshot({ path: path.join(SHOTS, 'D-triaje-cargando.png') });
    await sleep(1800);
    const tErr = await detail.locator('[role="alert"]').innerText().catch(() => '');
    check('D.2 502 AI_ERROR se muestra en el detalle', tErr.includes('Unexpected stopReason: max_tokens'), tErr);
    check('D.3 tras el error se puede reintentar el triaje', await detail.getByRole('button', { name: 'Generar Triaje IA' }).isEnabled());
    check('D.4 tras el error el caso sigue sin triaje', (await detail.innerText()).includes('Sin triaje aplicado'));
    await page.screenshot({ path: path.join(SHOTS, 'D-triaje-error.png') });
    await page.unroute(`${API}/cases/*/triage`);

    // E. Subtarea: 404 en PATCH
    await detail.getByRole('button', { name: 'Generar Triaje IA' }).click();
    await detail.getByText('Triaje listo').waitFor({ timeout: 8000 });
    await page.route(`${API}/cases/*`, (route) => route.request().method() === 'PATCH'
      ? route.fulfill(json(404, { error: { code: 'NOT_FOUND', message: 'subtask not found' } }))
      : route.fallback());
    await detail.locator('li label').nth(0).click();
    await sleep(700);
    const sErr = await detail.locator('[role="alert"]').innerText().catch(() => '');
    check('E.1 error al completar subtarea se muestra', sErr.includes('subtask not found'), sErr);
    check('E.2 el checkbox NO queda marcado si el backend falla', !(await detail.locator('li label').nth(0).locator('input').isChecked()));
    await page.unroute(`${API}/cases/*`);

    // F. Recomendaciones: carga + 502 + respuesta con != 3 elementos
    await nav('Analítica').click();
    await sleep(800);
    await page.route(`${API}/recommendations`, async (route) => { await sleep(1200); await route.fulfill(json(502, { error: { code: 'AI_ERROR', message: 'Expected exactly 3 recommendations, got 2' } })); });
    await page.getByRole('button', { name: /Generar sugerencias/ }).click();
    await sleep(300);
    check('F.1 recomendaciones muestran estado de carga', (await page.getByText('Generando 3 recomendaciones...').count()) === 1);
    await sleep(1600);
    const rErr = await page.locator('[role="alert"]').allInnerTexts();
    check('F.2 502 de recomendaciones se muestra', rErr.some((a) => a.includes('Expected exactly 3 recommendations, got 2')), JSON.stringify(rErr));
    await page.unroute(`${API}/recommendations`);
    await page.route(`${API}/recommendations`, (route) => route.fulfill(json(200, { data: { recommendations: ['a', 'b'], disclaimer: 'x' } })));
    await page.getByRole('button', { name: /Generar sugerencias/ }).click();
    await sleep(1200);
    const rErr2 = await page.locator('[role="alert"]').allInnerTexts();
    check('F.3 200 con 2 recomendaciones se rechaza en el cliente', rErr2.some((a) => a.includes('3 elementos')), JSON.stringify(rErr2));
    await page.unroute(`${API}/recommendations`);
    await page.screenshot({ path: path.join(SHOTS, 'F-recs-error.png') });

    // F'. Recomendaciones largas (cerca del limite de 1000 tokens de salida) y una URL sin espacios
    const longRec = (n) => `Recomendación ${n}: ${'agrupa los casos similares y reserva bloques de trabajo sin interrupciones para avanzar subtareas '.repeat(9).trim()}.`;
    const longRecs = [longRec(1), longRec(2), `${longRec(3)} https://ejemplo.com/${'x'.repeat(220)}`];
    await page.route(`${API}/recommendations`, (route) => route.fulfill(json(200, { data: { recommendations: longRecs, disclaimer: 'Sugerencias generadas por IA' } })));
    await page.getByRole('button', { name: /Generar sugerencias/ }).click();
    const recSec = page.locator('section[aria-label="Sugerencias generadas por IA"]').first();
    await recSec.waitFor({ timeout: 8000 });
    await sleep(1200);
    const bodies = (await recSec.locator('article p').allInnerTexts()).map((s) => s.trim());
    check('F.4 recomendaciones largas: texto completo sin recorte', bodies.length === 3 && bodies.every((b, i) => b === longRecs[i]), bodies.map((b) => b.length).join(','));
    const overflow = await recSec.locator('article').evaluateAll((els) => els.map((el) => {
      const p = el.querySelector('p');
      return { article: el.scrollWidth - el.clientWidth, p: p ? p.scrollWidth - p.clientWidth : 0 };
    }));
    check('F.5 ninguna nota desborda horizontalmente (incluida la URL larga)', overflow.every((o) => o.article <= 1 && o.p <= 1), JSON.stringify(overflow));
    const docOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    check('F.6 la pagina no gana scroll horizontal', docOverflow <= 1, String(docOverflow));
    const lastArticle = recSec.locator('article').nth(2);
    await lastArticle.scrollIntoViewIfNeeded();
    check('F.7 la tercera nota es alcanzable y visible', await lastArticle.isVisible());
    await page.screenshot({ path: path.join(SHOTS, 'F-recs-largas.png'), fullPage: true });
    await page.unroute(`${API}/recommendations`);

    // G. Analitica sin datos (insufficientData en todo)
    await page.route(`${API}/analytics`, (route) => route.fulfill(json(200, { data: {
      contextSwitches: { value: 0, insufficientData: true },
      focusIndex: { focusBlocks: 0, subtasksInBlocks: 0, insufficientData: true },
      resolvedVsStalled: { resolved: 0, stalled: 0, thresholdMinutes: 45 },
      hourlyChart: [],
      bottlenecks: { status: 'insufficient_data', totalContextSwitches: 0, activeHours: 0, interruptionsByHour: [], peakHours: [], peakConcentrationPct: 0, stalledCaseCount: 0, pressureNote: 'nota' },
      displayTimezone: 'America/Lima',
    } })));
    await nav('Casos').click();
    await nav('Analítica').click();
    await sleep(1500);
    const dTxt = (await page.locator('article', { has: page.locator('h2', { hasText: /^DISPERSIÓN$/ }) }).first().innerText()).replace(/\s+/g, ' ');
    check('G.1 dispersion sin datos muestra "Datos insuficientes"', dTxt.includes('Datos insuficientes'), dTxt);
    check('G.2 la explicacion de datos insuficientes NO cita la regla eliminada (minimo 4)', !/Mínimo 4/.test(dTxt), dTxt);
    const eTxt = (await page.locator('article', { has: page.locator('h2', { hasText: /^ESTANCADOS$/ }) }).first().innerText()).replace(/\s+/g, ' ');
    check('G.3 umbral configurable reflejado (45 min)', eTxt.includes('Umbral: 45 min'), eTxt);
    const infoBtn = await page.locator('article', { has: page.locator('h2', { hasText: /^ESTANCADOS$/ }) }).first().locator('button[aria-label]').getAttribute('aria-label');
    check('G.4 la definicion de ESTANCADOS usa el umbral real', infoBtn.includes('45'), infoBtn);
    const bTxt = (await page.locator('section[aria-label="Presión operativa"]').first().innerText()).replace(/\s+/g, ' ');
    check('G.5 presion: "Sin datos suficientes"', bTxt.includes('Sin datos suficientes'), bTxt);
    check('G.6 zona horaria del backend mostrada', (await page.getByText('America/Lima').count()) > 0);
    await page.screenshot({ path: path.join(SHOTS, 'G-analitica-vacia.png') });
    await page.unroute(`${API}/analytics`);

    // H. Movil: el detalle abre como hoja
    await page.setViewportSize({ width: 390, height: 844 });
    await nav('Casos').click();
    await sleep(500);
    await page.locator('button[data-case-selected], ul button').filter({ hasText: 'Caso para probar error' }).first().click();
    await sleep(800);
    const sheet = page.locator('[role="dialog"][aria-label^="Detalle de"]');
    check('H.1 en movil el detalle abre como dialogo', await sheet.isVisible());
    await page.screenshot({ path: path.join(SHOTS, 'H-movil.png') });
    await sheet.locator('button[aria-label="Cerrar detalle del caso"]').click();
    await sleep(500);
    check('H.2 el dialogo movil se cierra', !(await sheet.isVisible()));
  } catch (e) {
    check('EXCEPCION', false, e.stack);
    await page.screenshot({ path: path.join(SHOTS, 'zz-states-error.png') }).catch(() => {});
  }
  fs.writeFileSync(path.join(OUT, 'states-report.txt'), [...results, '', `PASS ${results.filter((r) => r.startsWith('PASS')).length} / ${results.length}`, '', '== respuestas >= 400', ...notFound].join('\n'), 'utf8');
  await browser.close();
  return { name: 'states', passed: results.filter((r) => r.startsWith('PASS')).length, total: results.length };
}
}

module.exports = { run };
