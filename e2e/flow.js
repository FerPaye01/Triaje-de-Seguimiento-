// Recorrido E2E real por la UI: navegador headless -> Vite (VITE_API_MODE=real) -> dev-server.js
// (memoryStore + Bedrock SIMULADO). No toca AWS. Se ejecuta con `node e2e/run.mjs` (ver e2e/README.md),
// que arranca un backend vacio: el recorrido asume que no hay casos al empezar.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

async function run({ chromium, channel, appUrl, apiUrl, outDir }) {
const OUT = outDir;
const SHOTS = path.join(OUT, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });
const APP = appUrl;
const API = apiUrl;

const log = [];
const results = [];
const api = []; // { method, path, status, body }
const consoleErrors = [];
const say = (s) => { log.push(s); };
const check = (name, cond, detail = '') => { results.push({ name, ok: Boolean(cond), detail }); say(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`); };
const lastApi = (method, re) => [...api].reverse().find((r) => r.method === method && re.test(r.path));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function shot(page, name) { await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: false }); }
async function waitApi(page, method, re, action) {
  const p = page.waitForResponse((r) => r.url().startsWith(API) && r.request().method() === method && re.test(new URL(r.url()).pathname), { timeout: 15000 });
  await action();
  const res = await p;
  let body = null; try { body = await res.json(); } catch {}
  return { status: res.status(), body };
}
async function widgetText(page, label) {
  const art = page.locator('article', { has: page.locator('h2', { hasText: new RegExp(`^${label}$`) }) }).first();
  return (await art.innerText()).replace(/\s+/g, ' ').trim();
}
const lastNumber = (s) => { const m = s.match(/(\d+)(?!.*\d)/); return m ? Number(m[1]) : null; };

{
  const browser = await chromium.launch({ channel, headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', locale: 'es-CO', timezoneId: 'America/Bogota' });
  const page = await context.newPage();
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') consoleErrors.push(`[${m.type()}] ${m.text()}`); });
  page.on('pageerror', (e) => consoleErrors.push(`[pageerror] ${e.message}`));
  page.on('requestfailed', (r) => consoleErrors.push(`[requestfailed] ${r.method()} ${r.url()} ${r.failure()?.errorText}`));
  page.on('response', async (r) => {
    if (!r.url().startsWith(API)) return;
    let body = null; try { body = await r.json(); } catch {}
    api.push({ method: r.request().method(), path: new URL(r.url()).pathname, status: r.status(), body });
  });

  try {
    // ---------- 0. Carga inicial en modo real ----------
    say('== 0. Carga inicial');
    await page.goto(APP, { waitUntil: 'networkidle' });
    await page.getByText('Todavía no hay casos registrados').waitFor({ timeout: 15000 });
    check('0.1 la app llama al backend real (GET /cases y GET /analytics a :4000)',
      lastApi('GET', /^\/cases$/)?.status === 200 && lastApi('GET', /^\/analytics$/)?.status === 200);
    check('0.2 estado vacio visible', await page.getByText('Todavía no hay casos registrados').isVisible());
    await shot(page, '00-vacio');

    // ---------- 1. Validacion del formulario ----------
    say('== 1. Validacion del formulario');
    await page.locator('button[aria-label="Nuevo caso"]').first().click();
    const dialog = page.locator('[role="dialog"][aria-labelledby="new-case-title"]');
    await dialog.waitFor();
    const postsBefore = api.filter((r) => r.method === 'POST' && r.path === '/cases').length;
    await dialog.locator('textarea').fill('    ');
    await dialog.getByRole('button', { name: 'Crear caso' }).click();
    const alert = dialog.locator('[role="alert"]');
    await alert.waitFor({ timeout: 5000 });
    check('1.1 nota solo-espacios muestra error de validacion', /obligatoria/.test(await alert.innerText()), await alert.innerText());
    check('1.2 nota vacia NO envia POST /cases', api.filter((r) => r.method === 'POST' && r.path === '/cases').length === postsBefore);
    check('1.3 textarea marcado aria-invalid', (await dialog.locator('textarea').getAttribute('aria-invalid')) === 'true');
    await shot(page, '01-validacion');

    // ---------- 2. Crear caso A ----------
    say('== 2. Crear caso A');
    const noteA = 'Cliente reporta cobro duplicado en factura mensual #8842';
    await dialog.locator('textarea').fill(noteA);
    const createA = await waitApi(page, 'POST', /^\/cases$/, () => dialog.getByRole('button', { name: 'Crear caso' }).click());
    const caseA = createA.body?.data;
    check('2.1 POST /cases => 201 con caso open sin prioridad', createA.status === 201 && caseA?.status === 'open' && caseA?.priority === null, JSON.stringify(caseA));
    await dialog.waitFor({ state: 'hidden', timeout: 5000 });
    const detailA = page.locator(`section[aria-label="Detalle del caso ${caseA.caseId}"]`).first();
    await detailA.waitFor();
    check('2.2 detalle muestra la nota creada', (await detailA.locator('h2').innerText()).trim() === noteA);
    check('2.3 detalle indica "Sin triaje aplicado" y "Prioridad sin triaje"', (await detailA.innerText()).includes('Sin triaje aplicado') && (await detailA.innerText()).includes('Prioridad sin triaje'));
    check('2.4 la lista muestra el caso', await page.locator('button', { hasText: noteA }).first().isVisible());
    await shot(page, '02-caso-creado');

    // ---------- 3. Triaje ----------
    say('== 3. Triaje');
    const triageBtn = detailA.getByRole('button', { name: 'Generar Triaje IA' });
    const tri = await waitApi(page, 'POST', /\/triage$/, () => triageBtn.click());
    const t = tri.body?.data;
    check('3.1 POST /cases/{id}/triage => 200', tri.status === 200, JSON.stringify(t));
    await detailA.getByText('Triaje listo').waitFor({ timeout: 10000 });
    await page.waitForResponse((r) => r.url() === `${API}/cases/${caseA.caseId}` && r.request().method() === 'GET').catch(() => {});
    await sleep(500);
    const prioLabel = { High: 'Prioridad alta', Medium: 'Prioridad media', Low: 'Prioridad baja' }[t.priority];
    const detailTxt = await detailA.innerText();
    check('3.2 prioridad de la UI = prioridad del backend', detailTxt.includes(prioLabel), `backend=${t.priority} ui contiene "${prioLabel}"`);
    const uiSubtasks = (await detailA.locator('li label span.subtask-strike').allInnerTexts()).map((s) => s.trim());
    check('3.3 subtareas de la UI = subtareas del backend', JSON.stringify(uiSubtasks) === JSON.stringify(t.subtasks.map((s) => s.text)), JSON.stringify(uiSubtasks));
    check('3.4 contador de subtareas 0/N', /0\s*\/\s*3/.test(detailTxt.replace(/\n/g, ' ')));
    const draftUi = (await detailA.locator('p.line-clamp-2').innerText()).trim();
    check('3.5 borrador de la UI = customerUpdateDraft del backend', draftUi === t.customerUpdateDraft, draftUi);
    check('3.6 ya no se ofrece "Generar Triaje IA" (reutilizacion)', (await detailA.getByRole('button', { name: 'Generar Triaje IA' }).count()) === 0);
    await detailA.getByRole('button', { name: 'Ver nota' }).click();
    const sticky = page.locator('[role="dialog"][aria-labelledby="sticky-note-heading"]');
    await sticky.waitFor({ timeout: 5000 });
    check('3.7 "Ver nota" muestra el borrador completo', (await sticky.innerText()).includes(t.customerUpdateDraft));
    await shot(page, '03-triaje');
    await sticky.getByRole('button', { name: 'Cerrar nota' }).click();
    await sticky.waitFor({ state: 'hidden' });
    const listA = page.locator('button', { hasText: noteA }).first();
    check('3.8 la lista refleja la prioridad tras el triaje', (await listA.innerHTML()).includes(prioLabel), 'aria-label/title en la tarjeta');

    // ---------- 4. Completar subtareas ----------
    say('== 4. Completar subtareas');
    const labels = detailA.locator('li label');
    const p1 = await waitApi(page, 'PATCH', new RegExp(`^/cases/${caseA.caseId}$`), () => labels.nth(0).click());
    check('4.1 PATCH subtarea 1 => 200 y done=true', p1.status === 200 && p1.body?.data?.subtasks?.[0]?.done === true);
    await sleep(600);
    check('4.2 checkbox 1 marcado y deshabilitado', (await labels.nth(0).locator('input').isChecked()) && (await labels.nth(0).locator('input').isDisabled()));
    check('4.3 progreso 33%', (await detailA.locator('[role="progressbar"]').getAttribute('aria-valuenow')) === '33');
    const p2 = await waitApi(page, 'PATCH', new RegExp(`^/cases/${caseA.caseId}$`), () => labels.nth(1).click());
    check('4.4 PATCH subtarea 2 => 200', p2.status === 200 && p2.body?.data?.subtasks?.[1]?.done === true);
    await sleep(600);
    check('4.5 contador 2/3', /2\s*\/\s*3/.test((await detailA.innerText()).replace(/\n/g, ' ')));
    const listAHtml = await page.locator('button', { hasText: noteA }).first().innerHTML();
    check('4.6 la lista refleja 2 de 3 subtareas', listAHtml.includes('2 de 3 subtareas completadas'));
    await shot(page, '04-subtareas');

    // ---------- 5. Cambio de contexto ----------
    say('== 5. Cambio de contexto (crear caso B y alternar)');
    const noteB = 'Consulta sobre cambio de plan de suscripción';
    await page.locator('button[aria-label="Nuevo caso"]').first().click();
    await dialog.waitFor();
    await dialog.locator('textarea').fill(noteB);
    const createB = await waitApi(page, 'POST', /^\/cases$/, () => dialog.getByRole('button', { name: 'Crear caso' }).click());
    const caseB = createB.body.data;
    await dialog.waitFor({ state: 'hidden' });
    // Arquitectura B: la UI solo informa el foco (POST /cases/{id}/focus); el backend decide.
    const focusRe = (id) => new RegExp(`^/cases/${id}/focus$`);
    const evA = await waitApi(page, 'POST', focusRe(caseA.caseId), () => page.locator('button', { hasText: noteA }).first().click());
    check('5.1 volver al caso A (B recien creado era el activo) => switched true', evA.status === 200 && evA.body?.data?.switched === true && evA.body?.data?.activeCaseId === caseA.caseId, JSON.stringify(evA.body));
    await page.locator(`section[aria-label="Detalle del caso ${caseA.caseId}"]`).first().waitFor();
    const evB = await waitApi(page, 'POST', focusRe(caseB.caseId), () => page.locator('button', { hasText: noteB }).first().click());
    check('5.2 seleccionar caso B => otro cambio real', evB.status === 200 && evB.body?.data?.switched === true, JSON.stringify(evB.body));
    await page.locator(`section[aria-label="Detalle del caso ${caseB.caseId}"]`).first().waitFor();
    const evB2 = await waitApi(page, 'POST', focusRe(caseB.caseId), () => page.locator('button', { hasText: noteB }).first().click());
    check('5.3 re-seleccionar el mismo caso => switched false (sin evento)', evB2.status === 200 && evB2.body?.data?.switched === false, JSON.stringify(evB2.body));
    check('5.4 el cliente nunca llama POST /events', api.every((r) => r.path !== '/events'));
    // Segunda pestana: abrir el caso que ya es el activo no duplica el cambio.
    const tab2 = await page.context().newPage();
    const tab2Focus = [];
    tab2.on('response', async (r) => {
      const u = new URL(r.url());
      if (r.request().method() === 'POST' && /\/focus$/.test(u.pathname)) {
        try { tab2Focus.push(await r.json()); } catch { /* ignore */ }
      }
    });
    await tab2.goto(APP, { waitUntil: 'networkidle' });
    await tab2.locator('button', { hasText: noteB }).first().click();
    await tab2.locator(`section[aria-label="Detalle del caso ${caseB.caseId}"]`).first().waitFor();
    await sleep(800);
    check('5.5 segunda pestana abre el caso activo => switched false', tab2Focus.length === 1 && tab2Focus[0]?.data?.switched === false, JSON.stringify(tab2Focus));
    await tab2.close();
    await shot(page, '05-cambio-contexto');

    // ---------- 6/7. Analitica y bottlenecks ----------
    say('== 6. Analitica');
    const an = await waitApi(page, 'GET', /^\/analytics$/, () => page.getByRole('navigation', { name: 'Navegación principal' }).getByRole('button', { name: 'Analítica' }).click());
    const A = an.body?.data;
    say('analytics backend: ' + JSON.stringify(A));
    await sleep(2500);
    const tRes = await widgetText(page, 'RESUELTOS');
    const tSta = await widgetText(page, 'ESTANCADOS');
    const tDis = await widgetText(page, 'DISPERSIÓN');
    check('6.1 RESUELTOS = backend', lastNumber(tRes) === A.resolvedVsStalled.resolved, `ui="${tRes}" api=${A.resolvedVsStalled.resolved}`);
    check('6.2 ESTANCADOS = backend y umbral', lastNumber(tSta) === A.resolvedVsStalled.stalled && tSta.includes(`Umbral: ${A.resolvedVsStalled.thresholdMinutes} min`), `ui="${tSta}"`);
    if (A.contextSwitches.insufficientData) check('6.3 DISPERSION muestra datos insuficientes', tDis.includes('Datos insuficientes'), tDis);
    else check('6.3 DISPERSION = backend', lastNumber(tDis) === A.contextSwitches.value && !tDis.includes('Datos insuficientes'), `ui="${tDis}" api=${JSON.stringify(A.contextSwitches)}`);
    const focusLbl = await page.locator('[aria-label^="Índice de enfoque"]').first().getAttribute('aria-label').catch(() => null);
    const focusTxt = await widgetText(page, 'ÍNDICE DE ENFOQUE');
    if (A.focusIndex.insufficientData) check('6.4 ENFOQUE muestra datos insuficientes', focusTxt.includes('Datos insuficientes'), focusTxt);
    else check('6.4 ENFOQUE = backend', focusLbl === `Índice de enfoque: ${A.focusIndex.focusBlocks} ${A.focusIndex.focusBlocks === 1 ? 'bloque' : 'bloques'} y ${A.focusIndex.subtasksInBlocks} subtareas en bloques`, `ui="${focusLbl}" api=${JSON.stringify(A.focusIndex)}`);
    const total = A.hourlyChart.reduce((s, b) => s + b.count, 0);
    const chartLbl = await page.locator('[aria-label^="Gráfico de área de actividad"]').first().getAttribute('aria-label').catch(() => null);
    check('6.5 grafico horario suma = backend', chartLbl === `Gráfico de área de actividad por hora con ${total} acciones`, `ui="${chartLbl}" api=${JSON.stringify(A.hourlyChart)}`);
    check('6.6 zona horaria mostrada = displayTimezone', (await widgetText(page, 'ACTIVIDAD POR HORA')).includes(A.displayTimezone));
    const prioTxt = await widgetText(page, 'POR PRIORIDAD');
    check('6.7 POR PRIORIDAD refleja los casos (Alta/Media)', /Alta\s*1/.test(prioTxt) || /Media\s*1/.test(prioTxt), prioTxt);
    await shot(page, '06-analitica');

    say('== 7. Bottlenecks');
    const B = A.bottlenecks;
    const bp = page.locator('section[aria-label="Presión operativa"]').first();
    const bTxt = (await bp.innerText()).replace(/\s+/g, ' ');
    const bLabel = { pressure_observed: 'Presión operativa observada', inconclusive: 'No concluyente', no_pressure_observed: 'Sin presión observada', insufficient_data: 'Sin datos suficientes' }[B.status];
    check('7.1 panel de presion muestra el status del backend', bTxt.includes(bLabel), `status=${B.status} ui="${bTxt}"`);
    check('7.2 cambios de contexto y estancados = backend', bTxt.includes(`Cambios de contexto ${B.totalContextSwitches}`) && bTxt.includes(`Casos estancados ${B.stalledCaseCount}`), bTxt);
    check('7.3 nota metodologica = pressureNote', bTxt.includes(B.pressureNote.replace(/\s+/g, ' ')));
    if (B.peakHours.length) check('7.4 franjas pico mostradas', bTxt.includes(`${B.peakConcentrationPct}% de los cambios`), bTxt);

    // ---------- 8. Recomendaciones ----------
    say('== 8. Recomendaciones');
    const rec = await waitApi(page, 'POST', /^\/recommendations$/, () => page.getByRole('button', { name: /Generar sugerencias/ }).click());
    const R = rec.body?.data;
    check('8.1 POST /recommendations => 200 con 3', rec.status === 200 && R?.recommendations?.length === 3, JSON.stringify(R));
    const recSec = page.locator('section[aria-label="Sugerencias generadas por IA"]').first();
    await recSec.waitFor({ timeout: 10000 });
    const notes = recSec.locator('article');
    check('8.2 la UI muestra 3 notas', (await notes.count()) === 3);
    const recTxt = (await recSec.innerText()).replace(/\s+/g, ' ');
    check('8.3 disclaimer del backend visible', recTxt.includes(R.disclaimer));
    check('8.4 en modo real NO dice "IA simulada (Demo)"', !recTxt.includes('IA simulada (Demo)') && recTxt.includes('Recomendaciones IA'));
    const bodies = (await notes.locator('p').allInnerTexts()).map((s) => s.trim());
    for (let i = 0; i < 3; i++) {
      const src = R.recommendations[i];
      const firstWords = src.split(/\s+/).slice(0, 5).join(' ');
      check(`8.5.${i + 1} nota ${i + 1} muestra el texto exacto del backend`, bodies[i] === src, `api="${src}" ui="${bodies[i]}" (${firstWords})`);
    }
    const titles = (await notes.locator('h3').allInnerTexts()).map((s) => s.trim());
    check('8.6 titulos neutros que no contradicen el contenido', JSON.stringify(titles) === JSON.stringify(['Recomendación 1', 'Recomendación 2', 'Recomendación 3']), JSON.stringify(titles));
    await shot(page, '08-recomendaciones');

    // ---------- 9. Operaciones posteriores actualizan los datos ----------
    say('== 9. Resolver caso A y verificar actualizacion');
    await page.getByRole('navigation', { name: 'Navegación principal' }).getByRole('button', { name: 'Casos' }).click();
    await waitApi(page, 'POST', new RegExp(`^/cases/${caseA.caseId}/focus$`), () => page.locator('button', { hasText: noteA }).first().click());
    const dA = page.locator(`section[aria-label="Detalle del caso ${caseA.caseId}"]`).first();
    await dA.waitFor();
    const res = await waitApi(page, 'PATCH', new RegExp(`^/cases/${caseA.caseId}$`), () => dA.getByRole('button', { name: 'Marcar como resuelto' }).click());
    check('9.1 PATCH status resolved => 200', res.status === 200 && res.body?.data?.status === 'resolved');
    await dA.getByText('Caso resuelto').waitFor({ timeout: 5000 });
    check('9.2 detalle muestra "Caso resuelto"', true);
    const an2 = await waitApi(page, 'GET', /^\/analytics$/, () => page.getByRole('navigation', { name: 'Navegación principal' }).getByRole('button', { name: 'Analítica' }).click());
    const A2 = an2.body.data;
    await sleep(2500);
    check('9.3 backend cuenta 1 resuelto', A2.resolvedVsStalled.resolved === A.resolvedVsStalled.resolved + 1, JSON.stringify(A2.resolvedVsStalled));
    check('9.4 RESUELTOS en la UI se actualiza', lastNumber(await widgetText(page, 'RESUELTOS')) === A2.resolvedVsStalled.resolved);
    check('9.5 cambios de contexto del backend crecieron', A2.bottlenecks.totalContextSwitches === A.bottlenecks.totalContextSwitches + 1, `${A.bottlenecks.totalContextSwitches} -> ${A2.bottlenecks.totalContextSwitches}`);
    const bTxt2 = (await page.locator('section[aria-label="Presión operativa"]').first().innerText()).replace(/\s+/g, ' ');
    check('9.6 panel de presion refleja el nuevo total', bTxt2.includes(`Cambios de contexto ${A2.bottlenecks.totalContextSwitches}`), bTxt2);
    await shot(page, '09-tras-resolver');

    // ---------- 10. Persistencia en el backend tras recargar ----------
    say('== 10. Recarga');
    await page.goto(APP, { waitUntil: 'networkidle' });
    await page.locator('button', { hasText: noteA }).first().waitFor();
    check('10.1 tras recargar se listan los 2 casos desde el backend', (await page.locator('button', { hasText: noteA }).count()) === 1 && (await page.locator('button', { hasText: noteB }).count()) === 1);
  } catch (e) {
    check('EXCEPCION en el recorrido', false, e.stack);
    await shot(page, 'zz-error').catch(() => {});
  }

  fs.writeFileSync(path.join(OUT, 'flow-report.txt'), [
    ...log, '', '== resumen', `PASS ${results.filter((r) => r.ok).length} / ${results.length}`,
    ...results.filter((r) => !r.ok).map((r) => `FAIL ${r.name} :: ${r.detail}`),
    '', '== consola/red', ...consoleErrors,
    '', '== llamadas API', ...api.map((r) => `${r.method} ${r.path} -> ${r.status}`),
  ].join('\n'), 'utf8');
  await browser.close();
  return { name: 'flow', passed: results.filter((r) => r.ok).length, total: results.length };
}
}

module.exports = { run };
