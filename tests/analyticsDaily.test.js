// analyticsDaily.test.js — Etapa 2: zona horaria por usuario + limites diarios.
// Verifica que la ventana del dia se calcula en la zona del usuario, con intervalo
// semiabierto [inicio, fin), y que DST se maneja por dia calendario. Sin AWS.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMemoryStore } = require('../src/store/memoryStore');
const analyticsModule = require('../src/modules/analyticsModule');
const { getContext } = require('../src/config');
const { resolveUserTimeZone } = require('../src/user/resolveUserTimeZone');

const USER = 'demo-user-001';

function ctxWith(overrides = {}) {
  return { ...getContext(), ...overrides };
}

function evt(occurredAt, eventId, eventType = 'context_switch', caseId = 'A') {
  return { eventId, eventType, userId: USER, caseId, occurredAt };
}

async function hourly(store, ctx) {
  const res = await analyticsModule.compute(
    { requestContext: { http: { method: 'GET' } }, rawPath: '/analytics' },
    store,
    ctx
  );
  return JSON.parse(res.body).data;
}

// ---------- resolveUserTimeZone ----------
test('resolveUserTimeZone devuelve el default del sistema cuando no hay perfil', () => {
  assert.equal(resolveUserTimeZone(USER, { defaultTimeZone: 'America/Lima' }), 'America/Lima');
});

test('resolveUserTimeZone cae a America/Bogota si no hay default', () => {
  assert.equal(resolveUserTimeZone(USER, {}), 'America/Bogota');
});

// ---------- La respuesta reporta la zona efectiva ----------
test('compute reporta displayTimezone = zona efectiva del usuario', async () => {
  const store = createMemoryStore();
  const data = await hourly(store, ctxWith({ now: Date.parse('2026-12-13T20:00:00Z'), defaultTimeZone: 'America/Lima' }));
  assert.equal(data.displayTimezone, 'America/Lima');
});

// ---------- Ventana diaria en zona del usuario ----------
test('evento 23:30 hora local del usuario cuenta en SU dia (no en el dia UTC)', async () => {
  // now = 2026-12-13T20:00:00Z. Bogota (UTC-5): dia local 2026-12-13 => [05:00Z, +1d 05:00Z).
  // Evento 2026-12-14T04:30:00Z = 23:30 local del 2026-12-13 -> cuenta HOY (antes de 05:00Z del 14).
  const store = createMemoryStore({ events: [evt('2026-12-14T04:30:00Z', 'e1')] });
  const data = await hourly(store, ctxWith({ now: Date.parse('2026-12-13T20:00:00Z'), defaultTimeZone: 'America/Bogota' }));
  const total = data.hourlyChart.reduce((a, b) => a + b.count, 0);
  assert.equal(total, 1, 'el evento de las 23:30 local debe contar en el dia del usuario');
  assert.equal(data.hourlyChart[0].hourLocal, 23);
});

test('intervalo semiabierto: evento a 00:00:00 del dia siguiente local NO cuenta hoy', async () => {
  // now = 2026-12-13T20:00:00Z, Bogota. Fin del dia local = 2026-12-14T05:00:00Z (exclusivo).
  const store = createMemoryStore({ events: [evt('2026-12-14T05:00:00Z', 'e1')] });
  const data = await hourly(store, ctxWith({ now: Date.parse('2026-12-13T20:00:00Z'), defaultTimeZone: 'America/Bogota' }));
  const total = data.hourlyChart.reduce((a, b) => a + b.count, 0);
  assert.equal(total, 0, 'el evento exactamente al inicio del dia siguiente no debe contar hoy');
});

test('inicio del dia local SI cuenta (borde inferior inclusivo)', async () => {
  // Inicio del dia local Bogota = 2026-12-13T05:00:00Z (inclusivo).
  const store = createMemoryStore({ events: [evt('2026-12-13T05:00:00Z', 'e1')] });
  const data = await hourly(store, ctxWith({ now: Date.parse('2026-12-13T20:00:00Z'), defaultTimeZone: 'America/Bogota' }));
  const total = data.hourlyChart.reduce((a, b) => a + b.count, 0);
  assert.equal(total, 1);
  assert.equal(data.hourlyChart[0].hourLocal, 0, '05:00Z es 00:00 local Bogota');
});

// ---------- Cruce de medianoche entre zonas ----------
test('mismo now, zonas distintas => ventanas de dia distintas', async () => {
  // Evento 2026-12-14T05:30:00Z.
  // Bogota (UTC-5): fin del dia 13 = 05:00Z del 14 -> 05:30Z ya es dia 14 -> NO cuenta en el dia 13.
  // Mexico (UTC-6): fin del dia 13 = 06:00Z del 14 -> 05:30Z aun es dia 13 -> SI cuenta.
  const now = Date.parse('2026-12-13T20:00:00Z');
  const ev = evt('2026-12-14T05:30:00Z', 'e1');

  const bogota = await hourly(createMemoryStore({ events: [ev] }), ctxWith({ now, defaultTimeZone: 'America/Bogota' }));
  const mexico = await hourly(createMemoryStore({ events: [ev] }), ctxWith({ now, defaultTimeZone: 'America/Mexico_City' }));

  const totalBogota = bogota.hourlyChart.reduce((a, b) => a + b.count, 0);
  const totalMexico = mexico.hourlyChart.reduce((a, b) => a + b.count, 0);
  assert.equal(totalBogota, 0, 'en Bogota ese instante ya es del dia siguiente');
  assert.equal(totalMexico, 1, 'en Mexico ese instante aun pertenece al dia actual');
});

// ---------- Zonas del equipo sin DST (Lima, Caracas) ----------
test('America/Lima (UTC-5, sin DST): cruce de medianoche correcto', async () => {
  // Lima UTC-5 igual que Bogota: dia local 13 => [05:00Z, +1d 05:00Z).
  const store = createMemoryStore({ events: [evt('2026-12-13T04:59:00Z', 'e1')] }); // 23:59 local del 12 -> NO cuenta
  const data = await hourly(store, ctxWith({ now: Date.parse('2026-12-13T20:00:00Z'), defaultTimeZone: 'America/Lima' }));
  const total = data.hourlyChart.reduce((a, b) => a + b.count, 0);
  assert.equal(total, 0, '04:59Z es 23:59 del dia anterior en Lima');
});

test('America/Caracas (UTC-4, sin DST): limites desplazados una hora respecto a Bogota', async () => {
  // Caracas UTC-4: dia local 13 => [04:00Z, +1d 04:00Z). Evento 04:30Z del 13 -> cuenta (00:30 local).
  const store = createMemoryStore({ events: [evt('2026-12-13T04:30:00Z', 'e1')] });
  const data = await hourly(store, ctxWith({ now: Date.parse('2026-12-13T20:00:00Z'), defaultTimeZone: 'America/Caracas' }));
  const total = data.hourlyChart.reduce((a, b) => a + b.count, 0);
  assert.equal(total, 1);
  assert.equal(data.hourlyChart[0].hourLocal, 0, '04:30Z es 00:30 local en Caracas');
});

// ---------- DST con zona externa (validacion del algoritmo, no zona del equipo) ----------
test('DST (America/Santiago): el dia local se calcula por dia calendario, no 24h fijas', async () => {
  // America/Santiago aplica horario de verano austral. Validamos que un evento a las 23:00
  // hora local de Santiago cuenta en su dia, usando limites IANA (no offset fijo).
  // En verano austral Santiago es UTC-3. now dentro del dia local 2026-01-15.
  const now = Date.parse('2026-01-15T18:00:00Z'); // 15:00 local Santiago (UTC-3)
  // 23:00 local del 2026-01-15 en UTC-3 = 2026-01-16T02:00:00Z -> debe contar HOY.
  const store = createMemoryStore({ events: [evt('2026-01-16T02:00:00Z', 'e1')] });
  const data = await hourly(store, ctxWith({ now, defaultTimeZone: 'America/Santiago' }));
  const total = data.hourlyChart.reduce((a, b) => a + b.count, 0);
  assert.equal(total, 1, 'evento de las 23:00 local Santiago cuenta en su dia (via IANA, no offset fijo)');
  assert.equal(data.hourlyChart[0].hourLocal, 23);
});
